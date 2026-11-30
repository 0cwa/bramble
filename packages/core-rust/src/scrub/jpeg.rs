//! JPEG: keep the picture, its color and its orientation; drop every other APPn, comments and
//! anything after the end-of-image marker.

use super::{apply, be16, exif, EditList, KeptReason, Outcome, Planned};

const SOS: u8 = 0xDA;
const EOI: u8 = 0xD9;
const COM: u8 = 0xFE;

/// Whether an APPn segment is needed to show the picture as it was taken.
fn keep_app(marker: u8, payload: &[u8]) -> bool {
    match marker {
        0xE0 => payload.starts_with(b"JFIF\0"),
        0xE2 => payload.starts_with(b"ICC_PROFILE\0"),
        // Adobe's transform flag decides how CMYK and YCCK decode.
        0xEE => payload.starts_with(b"Adobe"),
        _ => false,
    }
}

fn is_exif(payload: &[u8]) -> bool {
    payload.starts_with(b"Exif\0")
}

/// An APP1 segment carrying only `orientation`.
fn orientation_app1(orientation: u16) -> Vec<u8> {
    let tiff = exif::orientation_only(orientation);
    let len = (tiff.len() + 8) as u16;
    let mut seg = vec![0xFF, 0xE1];
    seg.extend_from_slice(&len.to_be_bytes());
    seg.extend_from_slice(b"Exif\0\0");
    seg.extend_from_slice(&tiff);
    seg
}

/// The end of entropy-coded data starting at `from`: the first byte of the next marker,
/// stuffed zeros, restart markers and fill bytes aside. The file's end if none follows.
fn scan_end(src: &[u8], from: usize) -> usize {
    let mut i = from;
    while let (Some(&byte), Some(&next)) = (src.get(i), src.get(i + 1)) {
        if byte == 0xFF && next != 0x00 && next != 0xFF && !(0xD0..=0xD7).contains(&next) {
            return i;
        }
        i += 1;
    }
    src.len()
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let end = src.len() as u64;
    let mut edits = EditList::default();
    let mut seen_exif = false;
    edits.keep_to(2);
    let mut pos = 2;
    while pos < src.len() {
        if src.get(pos) != Some(&0xFF) {
            return Err(KeptReason::Unreadable);
        }
        // Fill bytes: any run of 0xFF before the marker code.
        let mut at = pos;
        while src.get(at + 1) == Some(&0xFF) {
            at += 1;
        }
        let marker = *src.get(at + 1).ok_or(KeptReason::Unreadable)?;
        match marker {
            EOI => {
                // Everything after: motion-photo video, HDR gain maps, vendor trailers.
                edits.keep_to(at as u64 + 2);
                return Ok(Planned::Edits(edits.finish(at as u64 + 2)));
            }
            0xD0..=0xD7 | 0x01 => {
                edits.keep_to(at as u64 + 2);
                pos = at + 2;
                continue;
            }
            0x00 | 0xD8 => return Err(KeptReason::Unreadable),
            _ => {}
        }
        let len = usize::from(be16(src, at + 2).ok_or(KeptReason::Unreadable)?);
        let seg_end = (at + 2).checked_add(len).ok_or(KeptReason::Unreadable)?;
        let payload = src.get(at + 4..seg_end).ok_or(KeptReason::Unreadable)?;
        if len < 2 {
            return Err(KeptReason::Unreadable);
        }
        if (0xE0..=0xEF).contains(&marker) || marker == COM {
            if marker != COM && keep_app(marker, payload) {
                edits.keep_to(seg_end as u64);
            } else {
                edits.skip_to(seg_end as u64);
                if marker == 0xE1 && is_exif(payload) && !seen_exif {
                    seen_exif = true;
                    let tiff = payload.get(6..).unwrap_or_default();
                    match exif::orientation(tiff) {
                        Some(o) if o != 1 => edits.insert(orientation_app1(o)),
                        _ => {}
                    }
                }
            }
            pos = seg_end;
        } else if marker == SOS {
            let data_end = scan_end(src, seg_end);
            edits.keep_to(data_end as u64);
            pos = data_end;
        } else {
            edits.keep_to(seg_end as u64);
            pos = seg_end;
        }
    }
    // No end-of-image marker: a truncated file, kept as far as it goes.
    Ok(Planned::Edits(edits.finish(end)))
}

/// A JPEG embedded elsewhere (a PDF image, an Office file's media), scrubbed and verified.
/// `None` when there was nothing to remove or it couldn't be read.
pub(crate) fn scrub_embedded(src: &[u8]) -> Option<Vec<u8>> {
    // Whatever the container says, only a JPEG is planned: never a PDF or archive inside a PDF.
    if super::sniff(src) != super::Format::Jpeg {
        return None;
    }
    let plan = super::plan(src);
    if plan.outcome != Outcome::Scrubbed {
        return None;
    }
    let mut out = Vec::with_capacity(src.len());
    apply(&plan.edits, src, &mut out).ok()?;
    Some(out)
}

#[cfg(test)]
#[allow(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]
mod tests {
    use super::super::tests::{assert_erased, fixture, materialize};
    use super::super::{exif, plan as plan_file, Outcome};
    use super::*;

    fn seg(marker: u8, payload: &[u8]) -> Vec<u8> {
        let mut s = vec![0xFF, marker];
        s.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        s.extend_from_slice(payload);
        s
    }

    fn exif_app1(tiff: &[u8]) -> Vec<u8> {
        seg(0xE1, &[b"Exif\0\0".as_slice(), tiff].concat())
    }

    /// From the first SOS to the end of the image, which a scrub must leave byte for byte.
    fn scans(jpeg: &[u8]) -> &[u8] {
        let mut sos = 2;
        loop {
            while jpeg[sos + 1] == 0xFF {
                sos += 1;
            }
            if jpeg[sos + 1] == 0xDA {
                break;
            }
            sos += 2 + u16::from_be_bytes([jpeg[sos + 2], jpeg[sos + 3]]) as usize;
        }
        let eoi = jpeg.windows(2).rposition(|w| w == [0xFF, 0xD9]).unwrap();
        &jpeg[sos..eoi + 2]
    }

    fn segments(jpeg: &[u8]) -> Vec<(u8, Vec<u8>)> {
        let mut out = Vec::new();
        let mut i = 2;
        while i + 4 <= jpeg.len() && jpeg[i] == 0xFF && jpeg[i + 1] != 0xDA {
            let len = u16::from_be_bytes([jpeg[i + 2], jpeg[i + 3]]) as usize;
            out.push((jpeg[i + 1], jpeg[i + 4..i + 2 + len].to_vec()));
            i += 2 + len;
        }
        out
    }

    fn scrub(src: &[u8]) -> Vec<u8> {
        let p = plan_file(src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        materialize(src, &p.edits)
    }

    fn minimal_scan() -> Vec<u8> {
        [
            seg(0xDB, &[0; 65]),
            seg(0xC0, &[8, 0, 8, 0, 8, 1, 1, 0x11, 0]),
            seg(0xC4, &[0; 20]),
            seg(0xDA, &[1, 1, 0, 0, 0x3F, 0]),
            vec![0x12, 0x34, 0xFF, 0x00, 0x56, 0xFF, 0xD9],
        ]
        .concat()
    }

    #[test]
    fn strips_exif_xmp_iptc_comment() {
        let src = fixture("photo-gps.jpg");
        let out = scrub(&src);
        let segs = segments(&out);
        assert!(
            segs.iter()
                .all(|(m, _)| *m != 0xE1 && *m != 0xED && *m != 0xFE),
            "{segs:?}"
        );
        assert_eq!(scans(&out), scans(&src));
        assert_erased(&out);
        assert!(!out.windows(4).any(|w| w == b"Exif"));
    }

    #[test]
    fn keeps_jfif_icc_adobe() {
        let jfif = seg(0xE0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
        let icc = seg(0xE2, b"ICC_PROFILE\0\x01\x01profile-bytes");
        let adobe = seg(0xEE, b"Adobe\0\x64\0\0\0\0\x01");
        let src = [
            vec![0xFF, 0xD8],
            jfif.clone(),
            exif_app1(&exif::orientation_only(1)),
            icc.clone(),
            adobe.clone(),
            minimal_scan(),
        ]
        .concat();
        let out = scrub(&src);
        let kept: Vec<u8> = [jfif, icc, adobe].concat();
        assert_eq!(&out[2..2 + kept.len()], kept.as_slice());
        assert_eq!(scans(&out), scans(&src));
    }

    #[test]
    fn keeps_orientation_6() {
        let out = scrub(&fixture("photo-portrait.jpg"));
        let exifs: Vec<_> = segments(&out)
            .into_iter()
            .filter(|(m, _)| *m == 0xE1)
            .collect();
        assert_eq!(exifs.len(), 1);
        assert_eq!(exif::orientation(&exifs[0].1[6..]), Some(6));
        assert_erased(&out);
    }

    #[test]
    fn drops_exif_with_orientation_1() {
        let src = [
            vec![0xFF, 0xD8],
            exif_app1(&exif::orientation_only(1)),
            minimal_scan(),
        ]
        .concat();
        let out = scrub(&src);
        assert!(segments(&out).iter().all(|(m, _)| *m != 0xE1));
    }

    #[test]
    fn drops_mpf_and_trailer() {
        let body = [
            vec![0xFF, 0xD8],
            seg(0xE2, b"MPF\0MM\0*\0\0\0\x08"),
            minimal_scan(),
        ]
        .concat();
        for tail in [
            [vec![0xFF, 0xD8, 0xFF, 0xE1], vec![7; 4996]].concat(),
            [b"\0\0\0\x18ftypmp42".to_vec(), vec![9; 4988]].concat(),
        ] {
            let out = scrub(&[body.clone(), tail].concat());
            assert_eq!(&out[out.len() - 2..], [0xFF, 0xD9]);
            assert!(!out.windows(4).any(|w| w == b"MPF\0"));
            assert_eq!(out.len(), 2 + minimal_scan().len());
        }
    }

    #[test]
    fn drops_c2pa_app11() {
        let src = [
            vec![0xFF, 0xD8],
            seg(0xEB, b"JP\0\x01\0\0\0\x01\0\0\0\x20jumbc2pa manifest"),
            minimal_scan(),
        ]
        .concat();
        let out = scrub(&src);
        assert!(segments(&out).iter().all(|(m, _)| *m != 0xEB));
    }

    #[test]
    fn progressive_with_fill_and_rst_keeps_scans() {
        let mut src = vec![0xFF, 0xD8];
        src.extend(seg(0xE1, b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>"));
        src.extend(seg(0xDB, &[0; 65]));
        src.extend(seg(0xC2, &[8, 0, 8, 0, 8, 1, 1, 0x11, 0]));
        src.extend(seg(0xDD, &[0, 4]));
        for scan in 0..3u8 {
            src.extend([0xFF, 0xFF]); // fill bytes before a marker
            src.extend(seg(0xC4, &[scan; 20]));
            src.extend(seg(0xDA, &[1, 1, 0, 0, 0x3F, 0]));
            for rst in 0..8u8 {
                src.extend([0x10 + rst, 0xFF, 0x00, 0x20, 0xFF, 0xD0 + rst]);
            }
            src.extend([0x42, 0xFF, 0xFF]);
        }
        src.extend([0xFF, 0xD9]);
        let out = scrub(&src);
        assert_eq!(scans(&out), scans(&src));
        assert!(!out.windows(4).any(|w| w == b"http"));
    }

    #[test]
    fn clean_jpeg_is_clean() {
        let p = plan_file(&fixture("photo-clean.jpg"));
        assert_eq!(p.outcome, Outcome::Clean);
        assert!(p.edits.is_empty());
    }

    #[test]
    fn scrub_embedded_returns_only_changed_copies() {
        assert!(scrub_embedded(&fixture("photo-clean.jpg")).is_none());
        assert!(scrub_embedded(b"\xFF\xD8\xFF\xE1\xFF").is_none());
        let clean = scrub_embedded(&fixture("photo-gps.jpg")).unwrap();
        assert_erased(&clean);
    }

    #[test]
    fn scrub_embedded_takes_only_jpegs() {
        assert!(scrub_embedded(b"%PDF-1.7\n%%EOF").is_none());
        assert!(scrub_embedded(b"PK\x03\x04rest").is_none());
    }
}
