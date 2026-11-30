//! Office Open XML and OpenDocument: rewrite the archive with the document properties emptied,
//! images inside scrubbed, and every other part copied as it was, still compressed.

use std::io::{Read, Write};

use quick_xml::events::Event;

use super::{apply, le16, le32, Edit, KeptReason, Outcome, Planned, MAX_OUTPUT};

const BAD: KeptReason = KeptReason::Unreadable;
const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// 1980-01-01 00:00, the earliest time a ZIP entry can carry.
const DOS_DATE: u16 = 0x0021;
const UTF8_NAMES: u16 = 0x0800;

struct Entry<'a> {
    name: &'a [u8],
    flags: u16,
    method: u16,
    version_needed: u16,
    crc: u32,
    size: u32,
    raw: &'a [u8],
}

fn read_archive(src: &[u8]) -> Result<Vec<Entry<'_>>, KeptReason> {
    // The end record, found from the back: its comment must run exactly to the end of the file.
    let earliest = src.len().saturating_sub(22 + 0xFFFF);
    let eocd = (earliest..=src.len().saturating_sub(22))
        .rev()
        .find(|&at| {
            le32(src, at) == Some(END)
                && le16(src, at + 20).is_some_and(|c| at + 22 + usize::from(c) == src.len())
        })
        .ok_or(BAD)?;
    let count = le16(src, eocd + 10).ok_or(BAD)?;
    let cd_size = le32(src, eocd + 12).ok_or(BAD)?;
    let cd_at = le32(src, eocd + 16).ok_or(BAD)?;
    // ZIP64 and multi-disk archives: never an office document under the size limit.
    if count == 0xFFFF || cd_size == u32::MAX || cd_at == u32::MAX || le16(src, eocd + 4) != Some(0)
    {
        return Err(BAD);
    }
    let cd_end = (cd_at as usize)
        .checked_add(cd_size as usize)
        .filter(|&e| e <= eocd)
        .ok_or(BAD)?;
    let mut at = cd_at as usize;
    let mut entries = Vec::with_capacity(usize::from(count));
    for _ in 0..count {
        if le32(src, at) != Some(CENTRAL) {
            return Err(BAD);
        }
        let field = |off: usize| le16(src, at + off).ok_or(BAD);
        let word = |off: usize| le32(src, at + off).ok_or(BAD);
        let flags = field(8)?;
        let (csize, size) = (word(20)?, word(24)?);
        if flags & 1 != 0 || csize == u32::MAX || size == u32::MAX {
            return Err(BAD);
        }
        let name_len = usize::from(field(28)?);
        let next = at + 46 + name_len + usize::from(field(30)?) + usize::from(field(32)?);
        if next > cd_end {
            return Err(BAD);
        }
        let local = word(42)? as usize;
        if le32(src, local) != Some(LOCAL) {
            return Err(BAD);
        }
        let data = local
            + 30
            + usize::from(le16(src, local + 26).ok_or(BAD)?)
            + usize::from(le16(src, local + 28).ok_or(BAD)?);
        let raw_end = data.checked_add(csize as usize).ok_or(BAD)?;
        entries.push(Entry {
            name: src.get(at + 46..at + 46 + name_len).ok_or(BAD)?,
            flags,
            method: field(10)?,
            version_needed: field(6)?,
            crc: word(16)?,
            size,
            raw: src.get(data..raw_end).ok_or(BAD)?,
        });
        at = next;
    }
    Ok(entries)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Ooxml,
    Odf,
}

fn kind(entries: &[Entry]) -> Option<Kind> {
    let first = entries.first()?;
    if first.name == b"mimetype"
        && first.method == STORED
        && first.raw.starts_with(b"application/vnd.oasis.opendocument")
    {
        Some(Kind::Odf)
    } else if entries.iter().any(|e| e.name == b"[Content_Types].xml") {
        Some(Kind::Ooxml)
    } else {
        None
    }
}

fn is_signed(kind: Kind, name: &[u8]) -> bool {
    match kind {
        Kind::Ooxml => name.starts_with(b"_xmlsignatures/"),
        Kind::Odf => {
            name == b"META-INF/documentsignatures.xml" || name == b"META-INF/macrosignatures.xml"
        }
    }
}

enum Rewrite {
    Properties,
    Media,
}

fn rewrite(kind: Kind, name: &[u8]) -> Option<Rewrite> {
    match kind {
        Kind::Ooxml => match name {
            b"docProps/core.xml" | b"docProps/app.xml" | b"docProps/custom.xml" => {
                Some(Rewrite::Properties)
            }
            _ if name.windows(7).any(|w| w == b"/media/")
                || name.starts_with(b"docProps/thumbnail.") =>
            {
                Some(Rewrite::Media)
            }
            _ => None,
        },
        Kind::Odf => match name {
            b"meta.xml" => Some(Rewrite::Properties),
            _ if name.starts_with(b"Pictures/") || name.starts_with(b"Thumbnails/") => {
                Some(Rewrite::Media)
            }
            _ => None,
        },
    }
}

fn inflate(entry: &Entry) -> Result<Vec<u8>, KeptReason> {
    if u64::from(entry.size) > MAX_OUTPUT {
        return Err(BAD);
    }
    let data = match entry.method {
        STORED => entry.raw.to_vec(),
        DEFLATED => {
            let mut out = Vec::with_capacity(entry.size as usize);
            flate2::read::DeflateDecoder::new(entry.raw)
                .take(u64::from(entry.size) + 1)
                .read_to_end(&mut out)
                .map_err(|_| BAD)?;
            out
        }
        _ => return Err(BAD),
    };
    if data.len() != entry.size as usize || crc32fast::hash(&data) != entry.crc {
        return Err(BAD);
    }
    Ok(data)
}

fn compress(method: u16, data: &[u8]) -> Result<Vec<u8>, KeptReason> {
    if method == STORED {
        return Ok(data.to_vec());
    }
    let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(data).map_err(|_| BAD)?;
    enc.finish().map_err(|_| BAD)
}

/// The XML with its root element left empty: `<root .../>`, or for OpenDocument's meta.xml
/// `<office:document-meta ...><office:meta/></office:document-meta>`. What comes before the root
/// (the declaration) is kept as written; everything inside it goes.
fn empty_root(xml: &[u8], odf: bool) -> Result<Vec<u8>, KeptReason> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    loop {
        let before = usize::try_from(reader.buffer_position()).map_err(|_| BAD)?;
        let (empty, name) = match reader.read_event().map_err(|_| BAD)? {
            Event::Start(e) => (false, e.name().as_ref().to_vec()),
            Event::Empty(e) => (true, e.name().as_ref().to_vec()),
            Event::Eof => return Err(BAD),
            _ => continue,
        };
        let after = usize::try_from(reader.buffer_position()).map_err(|_| BAD)?;
        let tag = xml.get(before..after).ok_or(BAD)?;
        let open = tag
            .get(..tag.len() - if empty { 2 } else { 1 })
            .ok_or(BAD)?;
        let mut out = xml.get(..before).ok_or(BAD)?.to_vec();
        out.extend_from_slice(open);
        if odf {
            let prefix = name
                .iter()
                .position(|&b| b == b':')
                .and_then(|i| name.get(..=i));
            out.push(b'>');
            out.push(b'<');
            out.extend_from_slice(prefix.unwrap_or_default());
            out.extend_from_slice(b"meta/></");
            out.extend_from_slice(&name);
            out.push(b'>');
        } else {
            out.extend_from_slice(b"/>");
        }
        return Ok(out);
    }
}

fn scrub_media(data: Vec<u8>) -> Vec<u8> {
    let plan = super::plan(&data);
    if plan.outcome != Outcome::Scrubbed {
        return data;
    }
    let mut out = Vec::with_capacity(data.len());
    match apply(&plan.edits, &data, &mut out) {
        Ok(()) => out,
        Err(_) => data,
    }
}

fn push16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn push32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let entries = read_archive(src)?;
    let Some(kind) = kind(&entries) else {
        return Ok(Planned::NotApplicable);
    };
    if entries.iter().any(|e| is_signed(kind, e.name)) {
        return Err(KeptReason::Signed);
    }
    let mut out = Vec::with_capacity(src.len());
    let mut central = Vec::new();
    for entry in &entries {
        let (method, crc, size, data) = match rewrite(kind, entry.name) {
            Some(Rewrite::Properties) => {
                let xml = empty_root(&inflate(entry)?, kind == Kind::Odf)?;
                (
                    entry.method,
                    crc32fast::hash(&xml),
                    xml.len(),
                    compress(entry.method, &xml)?,
                )
            }
            Some(Rewrite::Media) if entry.method == STORED || entry.method == DEFLATED => {
                let media = scrub_media(inflate(entry)?);
                (
                    entry.method,
                    crc32fast::hash(&media),
                    media.len(),
                    compress(entry.method, &media)?,
                )
            }
            _ => (
                entry.method,
                entry.crc,
                entry.size as usize,
                entry.raw.to_vec(),
            ),
        };
        let (size, csize) = (
            u32::try_from(size).map_err(|_| BAD)?,
            u32::try_from(data.len()).map_err(|_| BAD)?,
        );
        let name_len = u16::try_from(entry.name.len()).map_err(|_| BAD)?;
        let offset = u32::try_from(out.len()).map_err(|_| BAD)?;
        let flags = entry.flags & UTF8_NAMES;
        let version = entry.version_needed.max(20);

        push32(&mut out, LOCAL);
        for v in [version, flags, method, 0, DOS_DATE] {
            push16(&mut out, v);
        }
        for v in [crc, csize, size] {
            push32(&mut out, v);
        }
        push16(&mut out, name_len);
        push16(&mut out, 0);
        out.extend_from_slice(entry.name);
        out.extend_from_slice(&data);

        push32(&mut central, CENTRAL);
        for v in [20, version, flags, method, 0, DOS_DATE] {
            push16(&mut central, v);
        }
        for v in [crc, csize, size] {
            push32(&mut central, v);
        }
        for v in [name_len, 0, 0, 0, 0] {
            push16(&mut central, v);
        }
        push32(&mut central, 0);
        push32(&mut central, offset);
        central.extend_from_slice(entry.name);
        if out.len() as u64 > MAX_OUTPUT {
            return Err(BAD);
        }
    }
    let cd_at = u32::try_from(out.len()).map_err(|_| BAD)?;
    let count = u16::try_from(entries.len()).map_err(|_| BAD)?;
    let cd_size = u32::try_from(central.len()).map_err(|_| BAD)?;
    out.extend_from_slice(&central);
    push32(&mut out, END);
    for v in [0, 0, count, count] {
        push16(&mut out, v);
    }
    push32(&mut out, cd_size);
    push32(&mut out, cd_at);
    push16(&mut out, 0);
    Ok(Planned::Edits(vec![Edit::Insert(out)]))
}

/// The same parts in the same order, and every part not rewritten on purpose unchanged.
pub(crate) fn verify(src: &[u8], out: &[u8]) -> bool {
    let (Ok(before), Ok(after)) = (read_archive(src), read_archive(out)) else {
        return false;
    };
    let Some(kind) = kind(&before) else {
        return false;
    };
    before.len() == after.len()
        && before.iter().zip(&after).all(|(a, b)| {
            a.name == b.name
                && (rewrite(kind, a.name).is_some()
                    || (a.crc == b.crc && a.method == b.method && a.raw == b.raw))
        })
}

#[cfg(test)]
#[allow(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]
mod tests {
    use std::io::{Read, Write};

    use super::super::tests::{assert_erased, fixture, materialize};
    use super::super::{jpeg, plan as plan_file, KeptReason, Outcome};

    struct E<'a> {
        name: &'a str,
        data: &'a [u8],
        deflate: bool,
        flags: u16,
    }

    fn e<'a>(name: &'a str, data: &'a [u8], deflate: bool) -> E<'a> {
        E {
            name,
            data,
            deflate,
            flags: 0,
        }
    }

    fn deflate(data: &[u8]) -> Vec<u8> {
        let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
        enc.write_all(data).unwrap();
        enc.finish().unwrap()
    }

    /// An archive the way an office suite might write one: real times, extra fields, a comment.
    fn build(entries: &[E]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for entry in entries {
            let data = if entry.deflate {
                deflate(entry.data)
            } else {
                entry.data.to_vec()
            };
            let crc = crc32fast::hash(entry.data);
            let extra = b"UT\x05\0\x01\x11\x22\x33\x44";
            let common = |sig: u32, v: &mut Vec<u8>| {
                v.extend_from_slice(&sig.to_le_bytes());
            };
            let offset = out.len() as u32;
            common(0x0403_4b50, &mut out);
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&entry.flags.to_le_bytes());
            out.extend_from_slice(&(if entry.deflate { 8u16 } else { 0 }).to_le_bytes());
            out.extend_from_slice(&[0x34, 0x12, 0x78, 0x56]);
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(entry.data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(entry.name.len() as u16).to_le_bytes());
            out.extend_from_slice(&(extra.len() as u16).to_le_bytes());
            out.extend_from_slice(entry.name.as_bytes());
            out.extend_from_slice(extra);
            out.extend_from_slice(&data);
            common(0x0201_4b50, &mut central);
            central.extend_from_slice(&0x031Eu16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&entry.flags.to_le_bytes());
            central.extend_from_slice(&(if entry.deflate { 8u16 } else { 0 }).to_le_bytes());
            central.extend_from_slice(&[0x34, 0x12, 0x78, 0x56]);
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(entry.data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(entry.name.len() as u16).to_le_bytes());
            central.extend_from_slice(&(extra.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&[0, 0, 0, 0]);
            central.extend_from_slice(&(0o100644u32 << 16).to_le_bytes());
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(entry.name.as_bytes());
            central.extend_from_slice(extra);
        }
        let cd_offset = out.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&[0, 0, 0, 0]);
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(central.len() as u32).to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        let comment = b"Fixture Co";
        out.extend_from_slice(&(comment.len() as u16).to_le_bytes());
        out.extend_from_slice(comment);
        out
    }

    #[derive(Debug, PartialEq)]
    struct Read_ {
        name: String,
        method: u16,
        time: [u8; 4],
        crc: u32,
        raw: Vec<u8>,
        data: Vec<u8>,
        local_extra: usize,
        central_extra: usize,
    }

    /// An independent reader, so the tests don't share the code under test's mistakes.
    fn read(zip: &[u8]) -> (Vec<Read_>, Vec<u8>) {
        let eocd = zip.windows(4).rposition(|w| w == b"PK\x05\x06").unwrap();
        let u16_at = |at: usize| u16::from_le_bytes([zip[at], zip[at + 1]]) as usize;
        let u32_at = |at: usize| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap()) as usize;
        let count = u16_at(eocd + 10);
        let mut at = u32_at(eocd + 16);
        let mut entries = Vec::new();
        for _ in 0..count {
            let name_len = u16_at(at + 28);
            let central_extra = u16_at(at + 30);
            let comment = u16_at(at + 32);
            let local = u32_at(at + 42);
            let csize = u32_at(at + 20);
            let method = u16_at(at + 10) as u16;
            let data_at = local + 30 + u16_at(local + 26) + u16_at(local + 28);
            let raw = zip[data_at..data_at + csize].to_vec();
            let mut data = Vec::new();
            if method == 8 {
                flate2::read::DeflateDecoder::new(raw.as_slice())
                    .read_to_end(&mut data)
                    .unwrap();
            } else {
                data = raw.clone();
            }
            entries.push(Read_ {
                name: String::from_utf8(zip[at + 46..at + 46 + name_len].to_vec()).unwrap(),
                method,
                time: zip[at + 12..at + 16].try_into().unwrap(),
                crc: u32_at(at + 16) as u32,
                raw,
                data,
                local_extra: u16_at(local + 28),
                central_extra,
            });
            at += 46 + name_len + central_extra + comment;
        }
        (entries, zip[eocd + 22..].to_vec())
    }

    const CORE: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:creator>Fixture Author</dc:creator><cp:lastModifiedBy>Fixture Author</cp:lastModifiedBy></cp:coreProperties>";
    const APP: &str = "<?xml version=\"1.0\"?><Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\" xmlns:vt=\"vt\"><Company>Fixture Co</Company><TotalTime>42</TotalTime></Properties>";
    const CUSTOM: &str = "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/custom-properties\"><property name=\"Owner\"><vt:lpwstr>Fixture Author</vt:lpwstr></property></Properties>";

    fn docx(extra: &[E]) -> Vec<u8> {
        let photo = fixture("photo-gps.jpg");
        let photo: &'static [u8] = Box::leak(photo.into_boxed_slice());
        let mut entries = vec![
            e("[Content_Types].xml", b"<Types>content types</Types>", true),
            e("_rels/.rels", b"<Relationships/>", true),
            e("docProps/core.xml", CORE.as_bytes(), true),
            e("docProps/app.xml", APP.as_bytes(), true),
            e("docProps/custom.xml", CUSTOM.as_bytes(), true),
            e("word/document.xml", b"<w:document>hello</w:document>", true),
            e("word/media/image1.jpeg", photo, false),
            e("docProps/thumbnail.jpeg", photo, true),
        ];
        entries.extend(extra.iter().map(|x| E { ..*x }));
        build(&entries)
    }

    fn scrub(src: &[u8]) -> Vec<u8> {
        let p = plan_file(src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        materialize(src, &p.edits)
    }

    fn entry<'a>(entries: &'a [Read_], name: &str) -> &'a Read_ {
        entries.iter().find(|e| e.name == name).unwrap()
    }

    #[test]
    fn ooxml_doc_props_emptied() {
        let (out, _) = read(&scrub(&docx(&[])));
        assert_eq!(
            String::from_utf8(entry(&out, "docProps/core.xml").data.clone()).unwrap(),
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"/>"
        );
        assert_eq!(
            String::from_utf8(entry(&out, "docProps/app.xml").data.clone()).unwrap(),
            "<?xml version=\"1.0\"?><Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\" xmlns:vt=\"vt\"/>"
        );
        assert_eq!(
            String::from_utf8(entry(&out, "docProps/custom.xml").data.clone()).unwrap(),
            "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/custom-properties\"/>"
        );
        for e in &out {
            assert_eq!(e.crc, crc32fast::hash(&e.data), "{}", e.name);
            assert_erased(&e.data);
        }
    }

    #[test]
    fn ooxml_media_scrubbed() {
        let (out, _) = read(&scrub(&docx(&[])));
        let clean = jpeg::scrub_embedded(&fixture("photo-gps.jpg")).unwrap();
        assert_eq!(entry(&out, "word/media/image1.jpeg").data, clean);
        assert_eq!(entry(&out, "word/media/image1.jpeg").method, 0);
        assert_eq!(entry(&out, "docProps/thumbnail.jpeg").data, clean);
        assert_eq!(entry(&out, "docProps/thumbnail.jpeg").method, 8);
    }

    #[test]
    fn other_entries_copied_raw() {
        let src = docx(&[]);
        let (before, _) = read(&src);
        let (after, _) = read(&scrub(&src));
        let names = |v: &[Read_]| v.iter().map(|e| e.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&after), names(&before));
        for name in ["[Content_Types].xml", "_rels/.rels", "word/document.xml"] {
            let (a, b) = (entry(&before, name), entry(&after, name));
            assert_eq!(
                (a.method, a.crc, &a.raw),
                (b.method, b.crc, &b.raw),
                "{name}"
            );
        }
    }

    #[test]
    fn timestamps_and_extras_normalized() {
        let (out, comment) = read(&scrub(&docx(&[])));
        for e in &out {
            assert_eq!(e.time, [0, 0, 0x21, 0], "{}", e.name);
            assert_eq!((e.local_extra, e.central_extra), (0, 0), "{}", e.name);
        }
        assert!(comment.is_empty());
    }

    #[test]
    fn odf_meta_emptied_mimetype_first() {
        let photo = fixture("photo-gps.jpg");
        let meta = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-meta xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\" office:version=\"1.3\"><office:meta><meta:initial-creator>Fixture Author</meta:initial-creator></office:meta></office:document-meta>";
        let src = build(&[
            e(
                "mimetype",
                b"application/vnd.oasis.opendocument.text",
                false,
            ),
            e("content.xml", b"<office:document-content/>", true),
            e("meta.xml", meta.as_bytes(), true),
            e("Pictures/a.jpg", &photo, false),
            e("META-INF/manifest.xml", b"<manifest/>", true),
        ]);
        let (out, _) = read(&scrub(&src));
        assert_eq!(out[0].name, "mimetype");
        assert_eq!(out[0].method, 0);
        assert_eq!(out[0].data, b"application/vnd.oasis.opendocument.text");
        assert_eq!(
            String::from_utf8(entry(&out, "meta.xml").data.clone()).unwrap(),
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-meta xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\" office:version=\"1.3\"><office:meta/></office:document-meta>"
        );
        for e in &out {
            assert_erased(&e.data);
        }
    }

    #[test]
    fn plain_zip_not_applicable() {
        let src = build(&[e("notes.txt", b"Fixture Author", true)]);
        assert_eq!(plan_file(&src).outcome, Outcome::NotApplicable);
    }

    #[test]
    fn signed_ooxml_is_kept() {
        let src = docx(&[e("_xmlsignatures/sig1.xml", b"<Signature/>", true)]);
        assert_eq!(plan_file(&src).outcome, Outcome::Kept(KeptReason::Signed));
    }

    #[test]
    fn signed_odf_is_kept() {
        let src = build(&[
            e(
                "mimetype",
                b"application/vnd.oasis.opendocument.text",
                false,
            ),
            e("meta.xml", b"<office:document-meta/>", true),
            e(
                "META-INF/documentsignatures.xml",
                b"<document-signatures/>",
                true,
            ),
        ]);
        assert_eq!(plan_file(&src).outcome, Outcome::Kept(KeptReason::Signed));
    }

    #[test]
    fn encrypted_entry_is_unreadable() {
        let src = docx(&[E {
            name: "word/secret.xml",
            data: b"x",
            deflate: false,
            flags: 1,
        }]);
        assert_eq!(
            plan_file(&src).outcome,
            Outcome::Kept(KeptReason::Unreadable)
        );
    }

    #[test]
    fn office_fixtures_are_erased() {
        for name in ["doc.docx", "doc.odt"] {
            let (out, comment) = read(&scrub(&fixture(name)));
            for e in &out {
                assert_erased(&e.data);
                assert_eq!(e.time, [0, 0, 0x21, 0], "{name} {}", e.name);
            }
            assert!(comment.is_empty());
        }
    }

    #[test]
    fn scrubbed_document_is_clean() {
        let out = scrub(&docx(&[]));
        assert_eq!(plan_file(&out).outcome, Outcome::Clean);
    }
}
