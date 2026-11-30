//! WebP: keep the picture's chunks, drop the rest, and fix the header to match.

use super::{exif, le32, Edit, EditList, KeptReason, Planned};

const KEEP: [&[u8; 4]; 7] = [
    b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ANIM", b"ANMF", b"ICCP",
];
const EXIF_FLAG: u8 = 0x08;
const XMP_FLAG: u8 = 0x04;

fn exif_chunk(orientation: u16) -> Vec<u8> {
    let tiff = exif::orientation_only(orientation);
    let mut c = b"EXIF".to_vec();
    c.extend_from_slice(&(tiff.len() as u32).to_le_bytes());
    c.extend_from_slice(&tiff);
    c
}

fn edits_len(edits: &[Edit]) -> u64 {
    edits
        .iter()
        .map(|e| match e {
            Edit::Keep { len, .. } => *len,
            Edit::Insert(bytes) => bytes.len() as u64,
        })
        .sum()
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let riff_len = le32(src, 4).ok_or(KeptReason::Unreadable)?;
    let end = (riff_len as usize)
        .checked_add(8)
        .filter(|&e| e <= src.len())
        .ok_or(KeptReason::Unreadable)?;
    // Chunks first, so the header can say how long the result is.
    let mut body = EditList::default();
    body.skip_to(12);
    let mut pos: usize = 12;
    let mut flags_at = None;
    let mut orientation = None;
    while pos < end {
        let fourcc = src.get(pos..pos + 4).ok_or(KeptReason::Unreadable)?;
        let len = le32(src, pos + 4).ok_or(KeptReason::Unreadable)? as usize;
        let padded = len.checked_add(len % 2).ok_or(KeptReason::Unreadable)?;
        let next = (pos + 8)
            .checked_add(padded)
            .filter(|&n| n <= end)
            .ok_or(KeptReason::Unreadable)?;
        let data = src
            .get(pos + 8..pos + 8 + len)
            .ok_or(KeptReason::Unreadable)?;
        if KEEP.iter().any(|k| k.as_slice() == fourcc) {
            if fourcc == b"VP8X" && flags_at.is_none() {
                flags_at = Some(pos + 8);
            }
            body.keep_to(next as u64);
        } else {
            body.skip_to(next as u64);
            if fourcc == b"EXIF" && orientation.is_none() {
                let tiff = data.strip_prefix(b"Exif\0\0").unwrap_or(data);
                orientation = Some(exif::orientation(tiff).filter(|&o| o != 1));
                if let Some(Some(o)) = orientation {
                    body.insert(exif_chunk(o));
                }
            }
        }
        pos = next;
    }
    let mut body = body.finish(end as u64);
    if let Some(at) = flags_at {
        let flags = *src.get(at).ok_or(KeptReason::Unreadable)?;
        let mut new = flags & !(EXIF_FLAG | XMP_FLAG);
        if matches!(orientation, Some(Some(_))) {
            new |= EXIF_FLAG;
        }
        body = replace_byte(body, at as u64, new);
    }
    let size = u32::try_from(edits_len(&body) + 4).map_err(|_| KeptReason::Unreadable)?;
    let mut edits = vec![
        Edit::Keep { start: 0, len: 4 },
        Edit::Insert(size.to_le_bytes().to_vec()),
    ];
    edits.push(Edit::Keep { start: 8, len: 4 });
    edits.extend(body);
    Ok(Planned::Edits(edits))
}

/// `edits` with the kept source byte at `at` swapped for `value`.
fn replace_byte(edits: Vec<Edit>, at: u64, value: u8) -> Vec<Edit> {
    let mut out = Vec::with_capacity(edits.len() + 2);
    for edit in edits {
        match edit {
            Edit::Keep { start, len } if start <= at && at < start + len => {
                if at > start {
                    out.push(Edit::Keep {
                        start,
                        len: at - start,
                    });
                }
                out.push(Edit::Insert(vec![value]));
                if at + 1 < start + len {
                    out.push(Edit::Keep {
                        start: at + 1,
                        len: start + len - at - 1,
                    });
                }
            }
            other => out.push(other),
        }
    }
    out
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
    use super::super::{plan as plan_file, Outcome};

    fn chunk(fourcc: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut c = fourcc.to_vec();
        c.extend_from_slice(&(data.len() as u32).to_le_bytes());
        c.extend_from_slice(data);
        if data.len() % 2 == 1 {
            c.push(0);
        }
        c
    }

    fn riff(chunks: &[Vec<u8>]) -> Vec<u8> {
        let body: Vec<u8> = chunks.concat();
        let mut f = b"RIFF".to_vec();
        f.extend_from_slice(&((body.len() + 4) as u32).to_le_bytes());
        f.extend_from_slice(b"WEBP");
        f.extend(body);
        f
    }

    fn chunks(webp: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
        let mut out = Vec::new();
        let mut i = 12;
        while i + 8 <= webp.len() {
            let len = u32::from_le_bytes(webp[i + 4..i + 8].try_into().unwrap()) as usize;
            out.push((
                webp[i..i + 4].try_into().unwrap(),
                webp[i + 8..i + 8 + len].to_vec(),
            ));
            i += 8 + len + len % 2;
        }
        out
    }

    fn vp8x(flags: u8) -> Vec<u8> {
        chunk(b"VP8X", &[flags, 0, 0, 0, 31, 0, 0, 23, 0, 0])
    }

    fn scrub(src: &[u8]) -> Vec<u8> {
        let p = plan_file(src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        materialize(src, &p.edits)
    }

    #[test]
    fn webp_keeps_only_the_keep_list() {
        let iccp = chunk(b"ICCP", b"profile");
        let image = chunk(b"VP8L", b"odd");
        let src = riff(&[
            vp8x(0x20 | 0x08 | 0x04),
            iccp.clone(),
            image.clone(),
            chunk(b"EXIF", &exif::orientation_only(1)),
            chunk(b"XMP ", b"<x:xmpmeta>Fixture Author</x:xmpmeta>"),
            chunk(b"C2PA", b"manifest"),
            chunk(b"ABCD", b"vendor"),
        ]);
        let out = scrub(&src);
        assert_eq!(out, riff(&[vp8x(0x20), iccp, image]));
        assert_eq!(
            u32::from_le_bytes(out[4..8].try_into().unwrap()) as usize,
            out.len() - 8
        );
    }

    #[test]
    fn webp_keeps_orientation() {
        let src = riff(&[
            vp8x(0x08),
            chunk(b"VP8L", b"img"),
            chunk(
                b"EXIF",
                &[b"Exif\0\0".as_slice(), &exif::orientation_only(6)].concat(),
            ),
        ]);
        let out = scrub(&src);
        assert_eq!(
            chunks(&out),
            chunks(&riff(&[
                vp8x(0x08),
                chunk(b"VP8L", b"img"),
                chunk(b"EXIF", &exif::orientation_only(6)),
            ]))
        );
    }

    #[test]
    fn webp_fixture_is_erased() {
        let out = scrub(&fixture("image.webp"));
        assert_erased(&out);
        assert!(chunks(&out)
            .iter()
            .all(|(k, _)| k != b"EXIF" && k != b"XMP "));
        assert_eq!(chunks(&out)[0].1[0] & 0x0C, 0);
    }

    #[test]
    fn webp_drops_bytes_past_the_riff() {
        let clean = riff(&[chunk(b"VP8L", b"img")]);
        assert_eq!(scrub(&[clean.clone(), b"junk".to_vec()].concat()), clean);
    }
}
