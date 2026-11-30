//! PNG: keep the critical chunks and the ones that decide how the picture looks.

use super::{be32, exif, EditList, KeptReason, Planned};

/// Ancillary chunks that change how the picture looks. Everything else ancillary goes.
const KEEP: [&[u8; 4]; 14] = [
    b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"sBIT", b"bKGD", b"pHYs", b"cICP", b"mDCv",
    b"cLLi", b"acTL", b"fcTL", b"fdAT",
];

/// A chunk whose type starts with a capital letter is critical: the picture needs it.
fn is_critical(kind: &[u8]) -> bool {
    kind.first().is_some_and(u8::is_ascii_uppercase)
}

fn exif_orientation(data: &[u8]) -> Option<u16> {
    exif::orientation(data.strip_prefix(b"Exif\0\0").unwrap_or(data))
}

fn orientation_chunk(orientation: u16) -> Vec<u8> {
    let tiff = exif::orientation_only(orientation);
    let mut c = (tiff.len() as u32).to_be_bytes().to_vec();
    c.extend_from_slice(b"eXIf");
    c.extend_from_slice(&tiff);
    let mut crc = crc32fast::Hasher::new();
    crc.update(b"eXIf");
    crc.update(&tiff);
    c.extend_from_slice(&crc.finalize().to_be_bytes());
    c
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let mut edits = EditList::default();
    edits.keep_to(8);
    let mut pos: usize = 8;
    let mut seen_exif = false;
    while pos < src.len() {
        let len = be32(src, pos).ok_or(KeptReason::Unreadable)?;
        if len > 0x7FFF_FFFF {
            return Err(KeptReason::Unreadable);
        }
        let kind = src.get(pos + 4..pos + 8).ok_or(KeptReason::Unreadable)?;
        let data_end = (pos + 8)
            .checked_add(len as usize)
            .ok_or(KeptReason::Unreadable)?;
        let data = src.get(pos + 8..data_end).ok_or(KeptReason::Unreadable)?;
        let end = data_end
            .checked_add(4)
            .filter(|&e| e <= src.len())
            .ok_or(KeptReason::Unreadable)?;
        if is_critical(kind) || KEEP.iter().any(|k| k.as_slice() == kind) {
            edits.keep_to(end as u64);
        } else {
            edits.skip_to(end as u64);
            if kind == b"eXIf" && !seen_exif {
                seen_exif = true;
                match exif_orientation(data) {
                    Some(o) if o != 1 => edits.insert(orientation_chunk(o)),
                    _ => {}
                }
            }
        }
        pos = end;
        if kind == b"IEND" {
            return Ok(Planned::Edits(edits.finish(pos as u64)));
        }
    }
    Ok(Planned::Edits(edits.finish(src.len() as u64)))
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

    const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut c = (data.len() as u32).to_be_bytes().to_vec();
        c.extend_from_slice(kind);
        c.extend_from_slice(data);
        c.extend_from_slice(&crc32fast::hash(&[kind.as_slice(), data].concat()).to_be_bytes());
        c
    }

    /// (type, data) of every chunk, checking each CRC on the way.
    fn chunks(png: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
        assert!(png.starts_with(SIG));
        let mut out = Vec::new();
        let mut i = 8;
        while i < png.len() {
            let len = u32::from_be_bytes(png[i..i + 4].try_into().unwrap()) as usize;
            let kind: [u8; 4] = png[i + 4..i + 8].try_into().unwrap();
            let data = png[i + 8..i + 8 + len].to_vec();
            let crc = u32::from_be_bytes(png[i + 8 + len..i + 12 + len].try_into().unwrap());
            assert_eq!(crc, crc32fast::hash(&png[i + 4..i + 8 + len]), "{kind:?}");
            out.push((kind, data));
            i += 12 + len;
        }
        out
    }

    fn scrub(src: &[u8]) -> Vec<u8> {
        let p = plan_file(src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        materialize(src, &p.edits)
    }

    fn synthetic(extra: &[Vec<u8>]) -> Vec<u8> {
        let mut png = SIG.to_vec();
        png.extend(chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
        png.extend(chunk(b"iCCP", b"icc\0\0profile"));
        png.extend(chunk(b"pHYs", &[0, 0, 0x0B, 0x13, 0, 0, 0x0B, 0x13, 1]));
        for e in extra {
            png.extend_from_slice(e);
        }
        png.extend(chunk(b"IDAT", &[1, 2, 3]));
        png.extend(chunk(b"IDAT", &[4, 5]));
        png.extend(chunk(b"IEND", &[]));
        png
    }

    #[test]
    fn png_drops_text_exif_time_and_private() {
        let src = synthetic(&[
            chunk(b"tEXt", b"Author\0Fixture Author"),
            chunk(b"zTXt", b"Comment\0\0x"),
            chunk(b"iTXt", b"XML:com.adobe.xmp\0\0\0\0\0<x/>"),
            chunk(b"eXIf", &exif::orientation_only(1)),
            chunk(b"tIME", &[7, 0xEA, 1, 2, 3, 4, 5]),
            chunk(b"caBX", b"c2pa"),
            chunk(b"prVt", b"vendor"),
        ]);
        let out = scrub(&src);
        let kinds: Vec<[u8; 4]> = chunks(&out).into_iter().map(|(k, _)| k).collect();
        assert_eq!(
            kinds,
            [*b"IHDR", *b"iCCP", *b"pHYs", *b"IDAT", *b"IDAT", *b"IEND"]
        );
        assert_eq!(chunks(&out), chunks(&synthetic(&[])));
        assert_erased(&out);
    }

    #[test]
    fn png_fixture_is_erased() {
        let src = fixture("image-text.png");
        let out = scrub(&src);
        assert_erased(&out);
        let idat = |png: &[u8]| -> Vec<Vec<u8>> {
            chunks(png)
                .into_iter()
                .filter(|(k, _)| k == b"IDAT")
                .map(|(_, d)| d)
                .collect()
        };
        assert_eq!(idat(&out), idat(&src));
    }

    #[test]
    fn png_keeps_orientation() {
        let mut tiff = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x08\0\0\0\0\0\0\0".to_vec();
        tiff.extend_from_slice(b"padding");
        let out = scrub(&synthetic(&[chunk(b"eXIf", &tiff)]));
        let exifs: Vec<_> = chunks(&out)
            .into_iter()
            .filter(|(k, _)| k == b"eXIf")
            .collect();
        assert_eq!(exifs.len(), 1);
        assert_eq!(exifs[0].1, exif::orientation_only(8));
    }

    #[test]
    fn png_drops_trailing_bytes() {
        let src = [synthetic(&[]), b"trailing".to_vec()].concat();
        assert_eq!(scrub(&src), synthetic(&[]));
    }

    #[test]
    fn png_clean_is_clean() {
        assert_eq!(plan_file(&synthetic(&[])).outcome, Outcome::Clean);
    }

    #[test]
    fn apng_keeps_every_frame() {
        let mut src = SIG.to_vec();
        src.extend(chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
        src.extend(chunk(b"acTL", &[0, 0, 0, 2, 0, 0, 0, 0]));
        src.extend(chunk(b"fcTL", &[0; 26]));
        src.extend(chunk(b"IDAT", &[1, 2, 3]));
        src.extend(chunk(b"tEXt", b"Author\0Fixture Author"));
        src.extend(chunk(b"fcTL", &[1; 26]));
        src.extend(chunk(b"fdAT", &[0, 0, 0, 2, 4, 5, 6]));
        src.extend(chunk(b"IEND", &[]));
        let out = scrub(&src);
        let kinds: Vec<[u8; 4]> = chunks(&out).into_iter().map(|(k, _)| k).collect();
        assert_eq!(
            kinds,
            [*b"IHDR", *b"acTL", *b"fcTL", *b"IDAT", *b"fcTL", *b"fdAT", *b"IEND"]
        );
    }
}
