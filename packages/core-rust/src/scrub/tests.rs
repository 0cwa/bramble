use super::*;

/// Fake values every fixture carries. None may survive a scrub, referenced or not.
pub(crate) const NEEDLES: &[&[u8]] = &[
    b"Fixture Author",
    b"Fixture Co",
    b"Fixture Phone",
    b"+48.8584",
    b"48.8584",
    b"48,8584",
];

pub(crate) fn assert_erased(bytes: &[u8]) {
    for needle in NEEDLES {
        if bytes.windows(needle.len()).any(|w| w == *needle) {
            panic!("{:?} survived the scrub", String::from_utf8_lossy(needle));
        }
    }
}

pub(crate) fn fixture(name: &str) -> Vec<u8> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/scrub/");
    std::fs::read(format!("{path}{name}")).unwrap_or_else(|e| panic!("fixture {name}: {e}"))
}

pub(crate) fn materialize(src: &[u8], edits: &[Edit]) -> Vec<u8> {
    let mut out = Vec::new();
    apply(edits, src, &mut out).unwrap();
    out
}

#[test]
fn apply_copies_keeps_and_inserts_in_order() {
    let edits = [
        Edit::Keep { start: 0, len: 2 },
        Edit::Insert(b"XY".to_vec()),
        Edit::Keep { start: 4, len: 2 },
    ];
    assert_eq!(materialize(b"abcdef", &edits), b"abXYef");
}

#[test]
fn apply_rejects_out_of_range_keep() {
    let mut out = Vec::new();
    assert!(apply(&[Edit::Keep { start: 4, len: 10 }], b"abcdef", &mut out).is_err());
}

#[test]
fn edit_list_merges_adjacent_keeps() {
    let mut list = EditList::default();
    list.keep_to(2);
    list.keep_to(3);
    list.skip_to(4);
    list.insert(b"Z".to_vec());
    let edits = list.finish(6);
    assert_eq!(
        edits,
        vec![
            Edit::Keep { start: 0, len: 3 },
            Edit::Insert(b"Z".to_vec()),
            Edit::Keep { start: 4, len: 2 },
        ]
    );
}

#[test]
fn sniff_by_magic() {
    assert_eq!(sniff(&[0xFF, 0xD8, 0xFF, 0xE0]), Format::Jpeg);
    assert_eq!(sniff(b"\x89PNG\r\n\x1a\n\0\0"), Format::Png);
    assert_eq!(sniff(b"RIFF\x10\0\0\0WEBPVP8 "), Format::Webp);
    assert_eq!(sniff(b"GIF87a.."), Format::Gif);
    assert_eq!(sniff(b"GIF89a.."), Format::Gif);
    assert_eq!(sniff(b"\0\0\0\x18ftypheic"), Format::Isobmff);
    assert_eq!(sniff(b"PK\x03\x04\x14\0"), Format::Zip);
    assert_eq!(sniff(b"%PDF-1.7\n"), Format::Pdf);
    let mut late_pdf = vec![b' '; 500];
    late_pdf.extend_from_slice(b"%PDF-1.4");
    assert_eq!(sniff(&late_pdf), Format::Pdf);
    for unsupported in [
        &b"II*\0\x08\0\0\0"[..],
        b"MM\0*\0\0\0\x08",
        b"ID3\x04\0\0",
        b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1",
        b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        b"<?xml version=\"1.0\"?>\n<svg/>",
    ] {
        assert_eq!(
            sniff(unsupported),
            Format::KnownUnsupported,
            "{unsupported:?}"
        );
    }
    assert_eq!(sniff(b"hello"), Format::Other);
    assert_eq!(sniff(b"<?xml version=\"1.0\"?><note/>"), Format::Other);
    assert_eq!(sniff(b""), Format::Other);
}

#[test]
fn unsupported_and_other_outcomes() {
    let tiff = plan(b"II*\0\x08\0\0\0");
    assert_eq!(tiff.outcome, Outcome::Kept(KeptReason::Unsupported));
    assert!(tiff.edits.is_empty());
    let text = plan(b"hello");
    assert_eq!(text.outcome, Outcome::NotApplicable);
    assert!(text.edits.is_empty());
}

#[test]
fn as_str_matches_bindings() {
    assert_eq!(Outcome::Scrubbed.as_str(), "scrubbed");
    assert_eq!(Outcome::Clean.as_str(), "clean");
    assert_eq!(Outcome::NotApplicable.as_str(), "not-applicable");
    assert_eq!(Outcome::Kept(KeptReason::Signed).as_str(), "kept-signed");
    assert_eq!(
        Outcome::Kept(KeptReason::Encrypted).as_str(),
        "kept-encrypted"
    );
    assert_eq!(
        Outcome::Kept(KeptReason::Unreadable).as_str(),
        "kept-unreadable"
    );
    assert_eq!(
        Outcome::Kept(KeptReason::Unsupported).as_str(),
        "kept-unsupported"
    );
}

/// Every fixture, cut short at every length up to 4 KiB and with seeded single-bit flips, ends
/// in an outcome. A panic here is a crash in the app or a dead crypto host in the extension.
#[test]
fn no_panic_sweep() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/scrub");
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e != "sh") {
            sweep(&std::fs::read(&path).unwrap());
        }
    }
}

/// Plan every truncation of `bytes` up to 4 KiB and 2000 seeded single-bit flips of it.
pub(crate) fn sweep(bytes: &[u8]) {
    let mut seed: u64 = 0x5eed;
    for len in 0..bytes.len().min(4096) {
        plan(&bytes[..len]);
    }
    if bytes.is_empty() {
        return;
    }
    for _ in 0..2000 {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let mut flipped = bytes.to_vec();
        let bit = (seed >> 33) as usize % (flipped.len() * 8);
        flipped[bit / 8] ^= 1 << (bit % 8);
        plan(&flipped);
    }
}

/// Writes each fixture's scrubbed copy to $TMPDIR/scrub-out, for `exiftool -a -G1 -s`.
#[test]
#[ignore = "dev helper"]
fn dump_scrubbed_fixtures() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/scrub");
    let out_dir = std::env::temp_dir().join("scrub-out");
    std::fs::create_dir_all(&out_dir).unwrap();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let bytes = std::fs::read(&path).unwrap();
        let p = plan(&bytes);
        println!("{}: {}", path.display(), p.outcome.as_str());
        if p.outcome == Outcome::Scrubbed {
            std::fs::write(
                out_dir.join(path.file_name().unwrap()),
                materialize(&bytes, &p.edits),
            )
            .unwrap();
        }
    }
}

#[test]
fn scrub_path_writes_only_when_scrubbed() {
    let dir = std::env::temp_dir().join(format!("scrub-path-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/scrub/");
    let dst = dir.join("gps.clean");
    let src = std::path::PathBuf::from(format!("{fixtures}photo-gps.jpg"));
    assert_eq!(scrub_path(&src, &dst), Outcome::Scrubbed);
    assert_erased(&std::fs::read(&dst).unwrap());
    let dst = dir.join("clean.clean");
    let src = std::path::PathBuf::from(format!("{fixtures}photo-clean.jpg"));
    assert_eq!(scrub_path(&src, &dst), Outcome::Clean);
    assert!(!dst.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn scrub_path_reports_unreadable_on_panic() {
    let dir = std::env::temp_dir().join(format!("scrub-panic-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let src = std::path::PathBuf::from(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/scrub/photo-gps.jpg"
    ));
    let dst = dir.join("out");
    let outcome = scrub_path_with(&src, &dst, |_| panic!("a parser bug"));
    assert_eq!(outcome, Outcome::Kept(KeptReason::Unreadable));
    assert!(!dst.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
#[ignore = "dev helper"]
fn probe_files() {
    for name in std::env::var("SCRUB_PROBE")
        .unwrap_or_default()
        .split(',')
        .filter(|s| !s.is_empty())
    {
        let bytes = std::fs::read(name).unwrap();
        println!("{name}: {}", plan(&bytes).outcome.as_str());
    }
}
