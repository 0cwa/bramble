//! HEIC, HEIF, AVIF and QuickTime/MP4 movies, edited in place: nothing moves, so every offset in
//! the file stays valid. A removed box keeps its size, becomes `free` and is zeroed.

use super::{be16, be32, be64, exif, Edit, EditList, KeptReason, Planned};

const XMP_UUID: [u8; 16] = [
    0xBE, 0x7A, 0xCF, 0xCB, 0x97, 0xA9, 0x42, 0xE8, 0x9C, 0x71, 0x99, 0x94, 0x91, 0xE3, 0xAF, 0xAC,
];
const C2PA_UUID: [u8; 16] = [
    0xD8, 0xFE, 0xC3, 0xD6, 0x1B, 0x0E, 0x48, 0x3C, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7E, 0xC4, 0x81,
];
const HEIF_BRANDS: [&[u8; 4]; 6] = [b"mif1", b"msf1", b"heic", b"heix", b"avif", b"avis"];
const EMPTY_XMP: &[u8] = b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"/>";
const EMPTY_TIFF: &[u8] = b"MM\0*\0\0\0\x08\0\0\0\0\0\0";

const BAD: KeptReason = KeptReason::Unreadable;

#[derive(Debug, Clone, Copy)]
struct Bx {
    start: usize,
    /// Where the payload starts: past the size, type, any 64-bit size and any uuid.
    body: usize,
    end: usize,
    kind: [u8; 4],
    uuid: Option<[u8; 16]>,
}

/// The boxes laid end to end in `src[from..to]`. Only the top level may run to the file's end.
fn children(src: &[u8], from: usize, to: usize, top: bool) -> Result<Vec<Bx>, KeptReason> {
    let mut boxes = Vec::new();
    let mut pos = from;
    while pos < to {
        let size32 = be32(src, pos).ok_or(BAD)?;
        let kind: [u8; 4] = src
            .get(pos + 4..pos + 8)
            .ok_or(BAD)?
            .try_into()
            .map_err(|_| BAD)?;
        let (size, mut header) = match size32 {
            1 => (
                usize::try_from(be64(src, pos + 8).ok_or(BAD)?).map_err(|_| BAD)?,
                16,
            ),
            0 if top => (to - pos, 8),
            0 => return Err(BAD),
            n => (n as usize, 8),
        };
        let end = pos.checked_add(size).filter(|&e| e <= to).ok_or(BAD)?;
        let mut uuid = None;
        if &kind == b"uuid" {
            uuid = Some(
                src.get(pos + header..pos + header + 16)
                    .ok_or(BAD)?
                    .try_into()
                    .map_err(|_| BAD)?,
            );
            header += 16;
        }
        if size < header {
            return Err(BAD);
        }
        boxes.push(Bx {
            start: pos,
            body: pos + header,
            end,
            kind,
            uuid,
        });
        pos = end;
    }
    Ok(boxes)
}

fn inside(src: &[u8], parent: &Bx, skip: usize) -> Result<Vec<Bx>, KeptReason> {
    children(
        src,
        parent.body.checked_add(skip).ok_or(BAD)?,
        parent.end,
        false,
    )
}

fn is_metadata_uuid(b: &Bx) -> bool {
    b.uuid == Some(XMP_UUID) || b.uuid == Some(C2PA_UUID)
}

/// One same-length replacement: these bytes, or this many zeros.
enum Patch {
    Bytes(Vec<u8>),
    Zeros(usize),
}

impl Patch {
    fn len(&self) -> usize {
        match self {
            Patch::Bytes(b) => b.len(),
            Patch::Zeros(n) => *n,
        }
    }
}

/// Same-length replacements, applied as one edit list. Zeros are kept as lengths until they're
/// known not to overlap, so a table that names the same bytes many times costs nothing.
#[derive(Default)]
struct Patches(Vec<(usize, Patch)>);

impl Patches {
    fn add(&mut self, at: usize, bytes: Vec<u8>) {
        if !bytes.is_empty() {
            self.0.push((at, Patch::Bytes(bytes)));
        }
    }

    fn zeros(&mut self, at: usize, len: usize) {
        if len > 0 {
            self.0.push((at, Patch::Zeros(len)));
        }
    }

    /// Rename a box to `free` and zero everything after its size, uuid included.
    fn free(&mut self, src: &[u8], b: &Bx) -> Result<(), KeptReason> {
        let size_len = if be32(src, b.start) == Some(1) { 16 } else { 8 };
        let mut header = src.get(b.start..b.start + size_len).ok_or(BAD)?.to_vec();
        header.splice(4..8, *b"free");
        self.add(b.start, header);
        self.zeros(b.start + size_len, b.end - b.start - size_len);
        Ok(())
    }

    /// Zero a `free` or `skip` box's payload: unused space can still hold what an editor left.
    fn blank(&mut self, b: &Bx) {
        self.zeros(b.body, b.end - b.body);
    }

    /// Zero a full box's creation and modification times (mvhd, tkhd, mdhd).
    fn zero_times(&mut self, src: &[u8], b: &Bx) -> Result<(), KeptReason> {
        let width = if *src.get(b.body).ok_or(BAD)? == 1 {
            16
        } else {
            8
        };
        if b.body + 4 + width > b.end {
            return Err(BAD);
        }
        self.zeros(b.body + 4, width);
        Ok(())
    }

    fn into_edits(mut self, total: usize) -> Result<Vec<Edit>, KeptReason> {
        self.0.sort_by_key(|(at, _)| *at);
        let mut last_end = 0;
        for (at, patch) in &self.0 {
            let end = at
                .checked_add(patch.len())
                .filter(|&e| e <= total)
                .ok_or(BAD)?;
            if *at < last_end {
                return Err(BAD);
            }
            last_end = end;
        }
        let mut edits = EditList::default();
        for (at, patch) in self.0 {
            let len = patch.len();
            edits.keep_to(at as u64);
            edits.skip_to((at + len) as u64);
            edits.insert(match patch {
                Patch::Bytes(bytes) => bytes,
                Patch::Zeros(n) => vec![0; n],
            });
        }
        Ok(edits.finish(total as u64))
    }
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let top = children(src, 0, src.len(), true)?;
    let heif = top.iter().any(|b| {
        &b.kind == b"ftyp"
            && src.get(b.body..b.end).is_some_and(|p| {
                p.chunks(4)
                    .enumerate()
                    .any(|(i, brand)| i != 1 && HEIF_BRANDS.iter().any(|h| h.as_slice() == brand))
            })
    });
    let mut patches = Patches::default();
    let mut timed_metadata = false;
    for b in &top {
        match &b.kind {
            b"moov" => timed_metadata |= movie(src, b, &mut patches)?,
            b"meta" if heif => items(src, b, &mut patches)?,
            b"meta" => patches.free(src, b)?,
            b"uuid" if is_metadata_uuid(b) => patches.free(src, b)?,
            b"free" | b"skip" => patches.blank(b),
            _ => {}
        }
    }
    // A fragmented movie keeps later samples in fragments this doesn't follow, so a metadata
    // track's location there would stay.
    if timed_metadata && top.iter().any(|b| &b.kind == b"moof") {
        return Err(KeptReason::Unsupported);
    }
    Ok(Planned::Edits(patches.into_edits(src.len())?))
}

/// The movie's metadata, freed and zeroed. True when it had a timed-metadata track.
fn movie(src: &[u8], moov: &Bx, patches: &mut Patches) -> Result<bool, KeptReason> {
    let mut timed_metadata = false;
    for b in inside(src, moov, 0)? {
        match &b.kind {
            b"cmov" => return Err(KeptReason::Unsupported),
            b"mvhd" => patches.zero_times(src, &b)?,
            b"udta" | b"meta" => patches.free(src, &b)?,
            b"uuid" if is_metadata_uuid(&b) => patches.free(src, &b)?,
            b"free" | b"skip" => patches.blank(&b),
            b"trak" => timed_metadata |= track(src, &b, patches)?,
            _ => {}
        }
    }
    Ok(timed_metadata)
}

fn find<'a>(boxes: &'a [Bx], kind: &[u8; 4]) -> Option<&'a Bx> {
    boxes.iter().find(|b| &b.kind == kind)
}

/// One track's metadata, freed and zeroed. True when the track itself is timed metadata.
fn track(src: &[u8], trak: &Bx, patches: &mut Patches) -> Result<bool, KeptReason> {
    let kids = inside(src, trak, 0)?;
    let mdia = match find(&kids, b"mdia") {
        Some(m) => inside(src, m, 0)?,
        None => Vec::new(),
    };
    let handler = find(&mdia, b"hdlr").and_then(|h| src.get(h.body + 8..h.body + 12));
    if handler == Some(b"meta".as_slice()) {
        // Timed metadata, like a phone video's location for every frame: its samples go too.
        zero_samples(src, &mdia, patches)?;
        patches.free(src, trak)?;
        return Ok(true);
    }
    for b in kids {
        match &b.kind {
            b"tkhd" => patches.zero_times(src, &b)?,
            b"udta" | b"meta" => patches.free(src, &b)?,
            b"uuid" if is_metadata_uuid(&b) => patches.free(src, &b)?,
            b"free" | b"skip" => patches.blank(&b),
            _ => {}
        }
    }
    for b in &mdia {
        match &b.kind {
            b"mdhd" => patches.zero_times(src, b)?,
            b"udta" | b"meta" => patches.free(src, b)?,
            _ => {}
        }
    }
    Ok(false)
}

/// The `count` big-endian integers of `width` bytes at `at`, refused if they run past `end`.
fn table(
    src: &[u8],
    at: usize,
    count: u32,
    width: usize,
    end: usize,
) -> Result<Vec<u64>, KeptReason> {
    let count = count as usize;
    let table_end = count
        .checked_mul(width)
        .and_then(|n| n.checked_add(at))
        .ok_or(BAD)?;
    if table_end > end {
        return Err(BAD);
    }
    (0..count)
        .map(|i| {
            let p = at + i * width;
            match width {
                1 => src.get(p).map(|&b| u64::from(b)),
                2 => be16(src, p).map(u64::from),
                4 => be32(src, p).map(u64::from),
                _ => be64(src, p),
            }
            .ok_or(BAD)
        })
        .collect()
}

fn zero_samples(src: &[u8], mdia: &[Bx], patches: &mut Patches) -> Result<(), KeptReason> {
    let Some(minf) = find(mdia, b"minf") else {
        return Ok(());
    };
    let minf = inside(src, minf, 0)?;
    let Some(stbl) = find(&minf, b"stbl") else {
        return Ok(());
    };
    let stbl = inside(src, stbl, 0)?;
    let count_at = |b: &Bx, at: usize| be32(src, b.body + at).ok_or(BAD);

    let sizes = if let Some(stsz) = find(&stbl, b"stsz") {
        let fixed = count_at(stsz, 4)?;
        let count = count_at(stsz, 8)?;
        if fixed != 0 {
            if count as usize > src.len() {
                return Err(BAD);
            }
            vec![u64::from(fixed); count as usize]
        } else {
            table(src, stsz.body + 12, count, 4, stsz.end)?
        }
    } else if let Some(stz2) = find(&stbl, b"stz2") {
        let field = *src.get(stz2.body + 7).ok_or(BAD)?;
        let count = count_at(stz2, 8)?;
        match field {
            8 => table(src, stz2.body + 12, count, 1, stz2.end)?,
            16 => table(src, stz2.body + 12, count, 2, stz2.end)?,
            // 4-bit sizes: two to a byte, high nibble first.
            4 => {
                let bytes = table(src, stz2.body + 12, count.div_ceil(2), 1, stz2.end)?;
                (0..count as usize)
                    .map(|i| {
                        bytes
                            .get(i / 2)
                            .map(|b| if i % 2 == 0 { b >> 4 } else { b & 0xF })
                            .ok_or(BAD)
                    })
                    .collect::<Result<_, _>>()?
            }
            _ => return Err(BAD),
        }
    } else {
        return Ok(());
    };
    let chunks = if let Some(stco) = find(&stbl, b"stco") {
        table(src, stco.body + 8, count_at(stco, 4)?, 4, stco.end)?
    } else if let Some(co64) = find(&stbl, b"co64") {
        table(src, co64.body + 8, count_at(co64, 4)?, 8, co64.end)?
    } else {
        return Ok(());
    };
    let runs = match find(&stbl, b"stsc") {
        Some(stsc) => table(
            src,
            stsc.body + 8,
            count_at(stsc, 4)?.checked_mul(3).ok_or(BAD)?,
            4,
            stsc.end,
        )?,
        None => return Ok(()),
    };

    // Runs are in chunk order, so one index walks them alongside the chunks.
    let runs: Vec<(u64, u64)> = runs
        .chunks(3)
        .filter_map(|r| Some((*r.first()?, *r.get(1)?)))
        .collect();
    let mut run = 0;
    let mut sample = 0;
    for (i, &offset) in chunks.iter().enumerate() {
        let chunk_no = i as u64 + 1;
        while runs
            .get(run + 1)
            .is_some_and(|&(first, _)| first <= chunk_no)
        {
            run += 1;
        }
        let per_chunk = runs
            .get(run)
            .filter(|&&(first, _)| first <= chunk_no)
            .map_or(0, |&(_, n)| n);
        let mut at = offset;
        for _ in 0..per_chunk {
            let Some(&size) = sizes.get(sample) else {
                return Ok(());
            };
            let start = usize::try_from(at).map_err(|_| BAD)?;
            let len = usize::try_from(size).map_err(|_| BAD)?;
            if start.checked_add(len).is_none_or(|e| e > src.len()) {
                return Err(BAD);
            }
            patches.zeros(start, len);
            at += size;
            sample += 1;
        }
    }
    Ok(())
}

struct Location {
    method: u16,
    base: u64,
    extents: Vec<(u64, u64)>,
}

/// A HEIF's items: its Exif keeps only Orientation and its XMP is emptied, in place.
fn items(src: &[u8], meta: &Bx, patches: &mut Patches) -> Result<(), KeptReason> {
    let kids = inside(src, meta, 4)?;
    let mut exif_ids = Vec::new();
    let mut xmp_ids = Vec::new();
    if let Some(iinf) = find(&kids, b"iinf") {
        let skip = if *src.get(iinf.body).ok_or(BAD)? == 0 {
            6
        } else {
            8
        };
        for infe in inside(src, iinf, skip)?
            .iter()
            .filter(|b| &b.kind == b"infe")
        {
            let version = *src.get(infe.body).ok_or(BAD)?;
            let (id, rest) = match version {
                2 => (
                    u32::from(be16(src, infe.body + 4).ok_or(BAD)?),
                    infe.body + 6,
                ),
                3 => (be32(src, infe.body + 4).ok_or(BAD)?, infe.body + 8),
                _ => continue,
            };
            let kind = src.get(rest + 2..rest + 6).ok_or(BAD)?;
            if kind == b"Exif" {
                exif_ids.push(id);
            } else if kind == b"mime" {
                let strings = src.get(rest + 6..infe.end).ok_or(BAD)?;
                let mut parts = strings.split(|&b| b == 0);
                let _name = parts.next();
                if parts.next() == Some(b"application/rdf+xml".as_slice()) {
                    xmp_ids.push(id);
                }
            }
        }
    }
    if exif_ids.is_empty() && xmp_ids.is_empty() {
        return Ok(());
    }
    let iloc = find(&kids, b"iloc").ok_or(BAD)?;
    let idat = find(&kids, b"idat").map(|b| (b.body, b.end));
    let locations = iloc_entries(src, iloc)?;
    let ranges = |id: u32| -> Result<Vec<(usize, usize)>, KeptReason> {
        let loc = locations
            .iter()
            .find(|(i, _)| *i == id)
            .map(|(_, l)| l)
            .ok_or(BAD)?;
        let (origin, limit) = match loc.method {
            0 => (0, src.len()),
            1 => idat.ok_or(BAD)?,
            _ => return Err(BAD),
        };
        loc.extents
            .iter()
            .map(|&(offset, len)| {
                let start =
                    usize::try_from(loc.base.checked_add(offset).ok_or(BAD)?).map_err(|_| BAD)?;
                let start = origin.checked_add(start).ok_or(BAD)?;
                let len = usize::try_from(len).map_err(|_| BAD)?;
                let end = start
                    .checked_add(len)
                    .filter(|&e| len > 0 && e <= limit)
                    .ok_or(BAD)?;
                Ok((start, end))
            })
            .collect()
    };
    for id in exif_ids {
        let spans = ranges(id)?;
        let data: Vec<u8> = spans
            .iter()
            .flat_map(|&(s, e)| src.get(s..e).unwrap_or_default().iter().copied())
            .collect();
        let tiff_at = be32(&data, 0).and_then(|o| (o as usize).checked_add(4));
        let orientation = tiff_at
            .and_then(|at| data.get(at..))
            .and_then(exif::orientation)
            .filter(|&o| o != 1);
        let tiff = match orientation {
            Some(o) => exif::orientation_only(o),
            None => EMPTY_TIFF.to_vec(),
        };
        let mut bytes = [&[0, 0, 0, 0][..], &tiff].concat();
        if bytes.len() > data.len() {
            bytes.clear();
        }
        bytes.resize(data.len(), 0);
        write_across(patches, &spans, bytes);
    }
    for id in xmp_ids {
        let spans = ranges(id)?;
        let len: usize = spans.iter().map(|(s, e)| e - s).sum();
        let mut bytes = if EMPTY_XMP.len() <= len {
            EMPTY_XMP.to_vec()
        } else {
            Vec::new()
        };
        bytes.resize(len, b' ');
        write_across(patches, &spans, bytes);
    }
    Ok(())
}

fn write_across(patches: &mut Patches, spans: &[(usize, usize)], bytes: Vec<u8>) {
    let mut rest = bytes.as_slice();
    for &(start, end) in spans {
        let (head, tail) = rest.split_at((end - start).min(rest.len()));
        patches.add(start, head.to_vec());
        rest = tail;
    }
}

fn iloc_entries(src: &[u8], iloc: &Bx) -> Result<Vec<(u32, Location)>, KeptReason> {
    let version = *src.get(iloc.body).ok_or(BAD)?;
    let sizes = *src.get(iloc.body + 4).ok_or(BAD)?;
    let more = *src.get(iloc.body + 5).ok_or(BAD)?;
    let (offset_size, length_size) = (usize::from(sizes >> 4), usize::from(sizes & 0xF));
    let base_size = usize::from(more >> 4);
    let index_size = if version == 1 || version == 2 {
        usize::from(more & 0xF)
    } else {
        0
    };
    let mut at = iloc.body + 6;
    let read = |at: &mut usize, width: usize| -> Result<u64, KeptReason> {
        let v = match width {
            0 => Some(0),
            2 => be16(src, *at).map(u64::from),
            4 => be32(src, *at).map(u64::from),
            8 => be64(src, *at),
            _ => None,
        }
        .ok_or(BAD)?;
        *at += width;
        if *at > iloc.end {
            return Err(BAD);
        }
        Ok(v)
    };
    let id_width = if version < 2 { 2 } else { 4 };
    let count = read(&mut at, id_width)?;
    let mut out = Vec::new();
    for _ in 0..count {
        let id = u32::try_from(read(&mut at, id_width)?).map_err(|_| BAD)?;
        let method = if version == 1 || version == 2 {
            (read(&mut at, 2)? & 0xF) as u16
        } else {
            0
        };
        let _data_reference = read(&mut at, 2)?;
        let base = read(&mut at, base_size)?;
        let extent_count = read(&mut at, 2)?;
        let mut extents = Vec::new();
        for _ in 0..extent_count {
            let _index = read(&mut at, index_size)?;
            let offset = read(&mut at, offset_size)?;
            let len = read(&mut at, length_size)?;
            extents.push((offset, len));
        }
        out.push((
            id,
            Location {
                method,
                base,
                extents,
            },
        ));
    }
    Ok(out)
}

#[cfg(test)]
#[allow(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]
mod tests {
    use super::super::exif;
    use super::super::tests::{assert_erased, fixture, materialize};
    use super::super::{plan as plan_file, KeptReason, Outcome};

    const C2PA: [u8; 16] = [
        0xD8, 0xFE, 0xC3, 0xD6, 0x1B, 0x0E, 0x48, 0x3C, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7E, 0xC4,
        0x81,
    ];
    const XMP: [u8; 16] = [
        0xBE, 0x7A, 0xCF, 0xCB, 0x97, 0xA9, 0x42, 0xE8, 0x9C, 0x71, 0x99, 0x94, 0x91, 0xE3, 0xAF,
        0xAC,
    ];
    const EMPTY_XMP: &[u8] = b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"/>";

    fn bx(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut b = ((payload.len() + 8) as u32).to_be_bytes().to_vec();
        b.extend_from_slice(kind);
        b.extend_from_slice(payload);
        b
    }

    fn full(kind: &[u8; 4], version: u8, payload: &[u8]) -> Vec<u8> {
        bx(kind, &[&[version, 0, 0, 0][..], payload].concat())
    }

    fn uuid(id: [u8; 16], payload: &[u8]) -> Vec<u8> {
        bx(b"uuid", &[&id[..], payload].concat())
    }

    fn hdlr(handler: &[u8; 4]) -> Vec<u8> {
        full(b"hdlr", 0, &[&[0; 4][..], handler, &[0; 13]].concat())
    }

    fn exif_payload(orientation: u16) -> Vec<u8> {
        let mut tiff = exif::orientation_only(orientation);
        tiff.extend_from_slice(b"Fixture Phone GPS 48.8584");
        [&[0, 0, 0, 6][..], b"Exif\0\0", &tiff].concat()
    }

    struct Heif {
        file: Vec<u8>,
        exif: std::ops::Range<usize>,
        xmp: std::ops::Range<usize>,
    }

    /// A HEIF with an image, an Exif item and an XMP item, all in `mdat`.
    fn heif(exif: &[u8], extra_top: &[Vec<u8>], method: u16) -> Heif {
        let xmp = b"<x:xmpmeta><dc:creator>Fixture Author</dc:creator></x:xmpmeta>".to_vec();
        let image = vec![0xAB; 16];
        let ftyp = bx(b"ftyp", b"heic\0\0\0\0mif1heic");
        let infe = |id: u16, kind: &[u8; 4], extra: &[u8]| {
            full(
                b"infe",
                2,
                &[&id.to_be_bytes()[..], &[0, 0], kind, b"\0", extra].concat(),
            )
        };
        let iinf = full(
            b"iinf",
            0,
            &[
                &3u16.to_be_bytes()[..],
                &infe(1, b"hvc1", b""),
                &infe(2, b"Exif", b""),
                &infe(3, b"mime", b"application/rdf+xml\0"),
            ]
            .concat(),
        );
        let iloc = |offsets: [u32; 3]| {
            let lens = [image.len(), exif.len(), xmp.len()];
            let version = if method == 0 { 0 } else { 1 };
            let mut p = vec![0x44, 0x00];
            p.extend_from_slice(&3u16.to_be_bytes());
            for i in 0..3 {
                p.extend_from_slice(&(i as u16 + 1).to_be_bytes());
                if version == 1 {
                    p.extend_from_slice(&(if i == 1 { method } else { 0 }).to_be_bytes());
                }
                p.extend_from_slice(&[0, 0, 0, 1]);
                p.extend_from_slice(&offsets[i].to_be_bytes());
                p.extend_from_slice(&(lens[i] as u32).to_be_bytes());
            }
            full(b"iloc", version, &p)
        };
        let meta = |offsets| {
            full(
                b"meta",
                0,
                &[
                    hdlr(b"pict"),
                    full(b"pitm", 0, &1u16.to_be_bytes()),
                    iinf.clone(),
                    iloc(offsets),
                ]
                .concat(),
            )
        };
        let extra: Vec<u8> = extra_top.concat();
        let mdat_data = ftyp.len() + meta([0; 3]).len() + extra.len() + 8;
        let offsets = [
            mdat_data as u32,
            (mdat_data + image.len()) as u32,
            (mdat_data + image.len() + exif.len()) as u32,
        ];
        let file = [
            ftyp,
            meta(offsets),
            extra,
            bx(b"mdat", &[image.as_slice(), exif, &xmp].concat()),
        ]
        .concat();
        let e = offsets[1] as usize;
        let x = offsets[2] as usize;
        Heif {
            file,
            exif: e..e + exif.len(),
            xmp: x..x + xmp.len(),
        }
    }

    fn scrub(src: &[u8]) -> Vec<u8> {
        let p = plan_file(src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        let out = materialize(src, &p.edits);
        assert_eq!(out.len(), src.len());
        out
    }

    #[test]
    fn heic_exif_item_keeps_orientation() {
        let h = heif(&exif_payload(6), &[], 0);
        let out = scrub(&h.file);
        let item = &out[h.exif.clone()];
        let tiff = exif::orientation_only(6);
        assert_eq!(&item[..4], [0, 0, 0, 0]);
        assert_eq!(&item[4..4 + tiff.len()], tiff.as_slice());
        assert!(item[4 + tiff.len()..].iter().all(|&b| b == 0));
        assert_eq!(exif::orientation(&item[4..]), Some(6));
    }

    #[test]
    fn heic_exif_without_orientation_gets_an_empty_ifd() {
        let h = heif(&exif_payload(1), &[], 0);
        let out = scrub(&h.file);
        let item = &out[h.exif.clone()];
        assert_eq!(&item[..18], b"\0\0\0\0MM\0*\0\0\0\x08\0\0\0\0\0\0");
        assert!(item[18..].iter().all(|&b| b == 0));
    }

    #[test]
    fn heic_xmp_item_emptied() {
        let h = heif(&exif_payload(1), &[], 0);
        let out = scrub(&h.file);
        let item = &out[h.xmp.clone()];
        assert_eq!(&item[..EMPTY_XMP.len()], EMPTY_XMP);
        assert!(item[EMPTY_XMP.len()..].iter().all(|&b| b == b' '));
    }

    #[test]
    fn heic_everything_else_identical() {
        let h = heif(&exif_payload(6), &[], 0);
        let out = scrub(&h.file);
        for (i, (a, b)) in h.file.iter().zip(&out).enumerate() {
            if !h.exif.contains(&i) && !h.xmp.contains(&i) {
                assert_eq!(a, b, "byte {i}");
            }
        }
        assert_erased(&out);
    }

    #[test]
    fn heic_fixture_is_erased() {
        let src = fixture("photo-gps.heic");
        let out = scrub(&src);
        assert_erased(&out);
    }

    #[test]
    fn heif_top_level_meta_is_not_freed() {
        let out = scrub(&heif(&exif_payload(1), &[], 0).file);
        let ftyp_len = u32::from_be_bytes(out[..4].try_into().unwrap()) as usize;
        assert_eq!(&out[ftyp_len + 4..ftyp_len + 8], b"meta");
    }

    #[test]
    fn heic_c2pa_box_erased() {
        let c2pa = uuid(C2PA, b"jumb manifest Fixture Phone");
        let h = heif(&exif_payload(1), std::slice::from_ref(&c2pa), 0);
        let out = scrub(&h.file);
        let at = h.file.windows(16).position(|w| w == C2PA).unwrap() - 8;
        assert_eq!(&out[at..at + 4], &h.file[at..at + 4]);
        assert_eq!(&out[at + 4..at + 8], b"free");
        assert!(out[at + 8..at + c2pa.len()].iter().all(|&b| b == 0));
        assert_erased(&out);
    }

    #[test]
    fn exif_item_with_construction_method_2_is_unreadable() {
        let h = heif(&exif_payload(1), &[], 2);
        assert_eq!(
            plan_file(&h.file).outcome,
            Outcome::Kept(KeptReason::Unreadable)
        );
    }

    struct Movie {
        file: Vec<u8>,
        video: std::ops::Range<usize>,
        samples: Vec<std::ops::Range<usize>>,
    }

    fn movie() -> Movie {
        let ftyp = bx(b"ftyp", b"isom\0\0\x02\0isommp42");
        let times32 = [
            &0x1111_1111u32.to_be_bytes()[..],
            &0x2222_2222u32.to_be_bytes(),
        ]
        .concat();
        let times64 = [
            &0x3333_3333_3333_3333u64.to_be_bytes()[..],
            &0x4444_4444_4444_4444u64.to_be_bytes(),
        ]
        .concat();
        let mvhd = full(b"mvhd", 0, &[times32.as_slice(), &[0; 88]].concat());
        let location = b"+48.8584+002.2945/";
        let samples = [location.as_slice(), b"+48.8584+002.2946/", b"Fixture Phone"];
        let video = vec![0xAB; 40];
        // Sample tables for the metadata track: chunk 1 holds two samples, chunk 2 one.
        let meta_track = |offsets: [u32; 2]| {
            let stsc = full(
                b"stsc",
                0,
                &[
                    &2u32.to_be_bytes()[..],
                    &[0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1],
                    &[0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 1],
                ]
                .concat(),
            );
            let mut stsz_p = [0u32.to_be_bytes(), 3u32.to_be_bytes()].concat();
            for s in samples {
                stsz_p.extend_from_slice(&(s.len() as u32).to_be_bytes());
            }
            let stsz = full(b"stsz", 0, &stsz_p);
            let stco = full(
                b"stco",
                0,
                &[
                    &2u32.to_be_bytes()[..],
                    &offsets[0].to_be_bytes(),
                    &offsets[1].to_be_bytes(),
                ]
                .concat(),
            );
            let stbl = bx(b"stbl", &[stsc, stsz, stco].concat());
            let mdia = bx(
                b"mdia",
                &[
                    full(b"mdhd", 0, &[times32.as_slice(), &[0; 12]].concat()),
                    hdlr(b"meta"),
                    bx(b"minf", &stbl),
                ]
                .concat(),
            );
            bx(
                b"trak",
                &[
                    full(b"tkhd", 0, &[times32.as_slice(), &[0; 72]].concat()),
                    mdia,
                ]
                .concat(),
            )
        };
        let video_track = bx(
            b"trak",
            &[
                full(b"tkhd", 1, &[times64.as_slice(), &[0; 72]].concat()),
                bx(
                    b"mdia",
                    &[
                        full(b"mdhd", 0, &[times32.as_slice(), &[0; 12]].concat()),
                        hdlr(b"vide"),
                    ]
                    .concat(),
                ),
                bx(b"udta", &bx(b"\xA9xyz", location)),
            ]
            .concat(),
        );
        let moov = |offsets| {
            bx(
                b"moov",
                &[
                    mvhd.clone(),
                    video_track.clone(),
                    meta_track(offsets),
                    bx(b"udta", &bx(b"\xA9xyz", location)),
                    full(
                        b"meta",
                        0,
                        &[hdlr(b"mdta"), bx(b"keys", b"Fixture Phone")].concat(),
                    ),
                    uuid(XMP, b"<x:xmpmeta>Fixture Author</x:xmpmeta>"),
                ]
                .concat(),
            )
        };
        let data = ftyp.len() + moov([0, 0]).len() + 8;
        let chunk1 = data + video.len();
        let chunk2 = chunk1 + samples[0].len() + samples[1].len();
        let file = [
            ftyp,
            moov([chunk1 as u32, chunk2 as u32]),
            bx(b"mdat", &[video.clone(), samples.concat()].concat()),
        ]
        .concat();
        Movie {
            file,
            video: data..data + video.len(),
            samples: vec![
                chunk1..chunk1 + samples[0].len(),
                chunk1 + samples[0].len()..chunk2,
                chunk2..chunk2 + samples[2].len(),
            ],
        }
    }

    /// Every box at `path` (types from the top), as (start, end).
    fn find(file: &[u8], path: &[&[u8; 4]]) -> Vec<(usize, usize)> {
        let mut spans = vec![(0, file.len())];
        for (depth, kind) in path.iter().enumerate() {
            let mut next = Vec::new();
            for (start, end) in spans {
                let mut i = if depth == 0 {
                    start
                } else {
                    start
                        + 8
                        + if [b"meta"].contains(&path[depth - 1]) {
                            4
                        } else {
                            0
                        }
                };
                while i + 8 <= end {
                    let size = u32::from_be_bytes(file[i..i + 4].try_into().unwrap()) as usize;
                    if &file[i + 4..i + 8] == *kind {
                        next.push((i, i + size));
                    }
                    i += size;
                }
            }
            spans = next;
        }
        spans
    }

    #[test]
    fn movie_metadata_boxes_become_free() {
        let m = movie();
        let out = scrub(&m.file);
        for path in [
            &[b"moov", b"udta"][..],
            &[b"moov", b"meta"],
            &[b"moov", b"trak", b"udta"],
            &[b"moov", b"uuid"],
        ] {
            assert!(find(&out, path).is_empty(), "{path:?} survived");
            for (start, end) in find(&m.file, path) {
                assert_eq!(&out[start + 4..start + 8], b"free");
                assert!(out[start + 8..end].iter().all(|&b| b == 0));
            }
        }
        assert_eq!(
            find(&out, &[b"moov", b"trak"]).len(),
            1,
            "the metadata track is gone"
        );
    }

    #[test]
    fn timed_metadata_samples_zeroed() {
        let m = movie();
        let out = scrub(&m.file);
        for s in &m.samples {
            assert!(out[s.clone()].iter().all(|&b| b == 0), "{s:?}");
        }
        assert_eq!(out[m.video.clone()], m.file[m.video.clone()]);
        assert_erased(&out);
    }

    #[test]
    fn movie_times_zeroed() {
        let out = scrub(&movie().file);
        let (mvhd, _) = find(&out, &[b"moov", b"mvhd"])[0];
        assert_eq!(&out[mvhd + 12..mvhd + 20], [0; 8]);
        let (tkhd, _) = find(&out, &[b"moov", b"trak", b"tkhd"])[0];
        assert_eq!(out[tkhd + 8], 1);
        assert_eq!(&out[tkhd + 12..tkhd + 28], [0; 16]);
        let (mdhd, _) = find(&out, &[b"moov", b"trak", b"mdia", b"mdhd"])[0];
        assert_eq!(&out[mdhd + 12..mdhd + 20], [0; 8]);
    }

    #[test]
    fn movie_location_bytes_erased() {
        for name in ["video-gps.mov", "video-gps.mp4", "audio.m4a"] {
            let out = scrub(&fixture(name));
            assert_erased(&out);
        }
    }

    #[test]
    fn cmov_is_unsupported() {
        let file = [
            bx(b"ftyp", b"qt  \0\0\0\0qt  "),
            bx(b"moov", &bx(b"cmov", b"zlib")),
        ]
        .concat();
        assert_eq!(
            plan_file(&file).outcome,
            Outcome::Kept(KeptReason::Unsupported)
        );
    }

    #[test]
    fn clean_movie_is_clean() {
        let out = scrub(&movie().file);
        assert_eq!(plan_file(&out).outcome, Outcome::Clean);
    }

    #[test]
    fn free_box_payloads_are_zeroed() {
        let free = bx(b"free", b"left behind: Fixture Phone");
        let skip = bx(b"skip", b"Fixture Author");
        let h = heif(&exif_payload(1), &[free.clone(), skip], 0);
        let out = scrub(&h.file);
        let at = h.file.windows(4).position(|w| w == b"free").unwrap() - 4;
        assert_eq!(&out[at + 4..at + 8], b"free");
        assert!(out[at + 8..at + free.len()].iter().all(|&b| b == 0));
        assert_erased(&out);
    }

    #[test]
    fn fragmented_movie_with_a_metadata_track_is_unsupported() {
        let m = movie();
        let file = [m.file, bx(b"moof", &bx(b"mfhd", &[0; 8]))].concat();
        assert_eq!(
            plan_file(&file).outcome,
            Outcome::Kept(KeptReason::Unsupported)
        );
    }

    // Thousands of samples all pointing at the same bytes: refused, without a zero buffer each.
    #[test]
    fn overlapping_samples_are_unreadable() {
        let count = 50_000u32;
        let stsc = full(
            b"stsc",
            0,
            &[
                &1u32.to_be_bytes()[..],
                &[0, 0, 0, 1],
                &count.to_be_bytes(),
                &[0, 0, 0, 1],
            ]
            .concat(),
        );
        let stsz = full(
            b"stsz",
            0,
            &[
                &0u32.to_be_bytes()[..],
                &count.to_be_bytes(),
                &[0u8; 4].repeat(count as usize),
            ]
            .concat(),
        );
        let stco_for = |off: u32| {
            full(
                b"stco",
                0,
                &[
                    &count.to_be_bytes()[..],
                    &off.to_be_bytes().repeat(count as usize),
                ]
                .concat(),
            )
        };
        let track = |off: u32| {
            let stbl = bx(
                b"stbl",
                &[stsc.clone(), stsz.clone(), stco_for(off)].concat(),
            );
            bx(
                b"trak",
                &bx(b"mdia", &[hdlr(b"meta"), bx(b"minf", &stbl)].concat()),
            )
        };
        let ftyp = bx(b"ftyp", b"isom\0\0\x02\0isom");
        let data = ftyp.len() + bx(b"moov", &track(0)).len() + 8;
        // Each chunk holds one sample of the whole mdat payload, so every sample overlaps.
        let stsz_full = full(
            b"stsz",
            0,
            &[
                &0u32.to_be_bytes()[..],
                &count.to_be_bytes(),
                &64u32.to_be_bytes().repeat(count as usize),
            ]
            .concat(),
        );
        let stbl = bx(
            b"stbl",
            &[stsc.clone(), stsz_full, stco_for(data as u32)].concat(),
        );
        let trak = bx(
            b"trak",
            &bx(b"mdia", &[hdlr(b"meta"), bx(b"minf", &stbl)].concat()),
        );
        let file = [ftyp, bx(b"moov", &trak), bx(b"mdat", &[7; 64])].concat();
        assert_eq!(
            plan_file(&file).outcome,
            Outcome::Kept(KeptReason::Unreadable)
        );
    }
}
