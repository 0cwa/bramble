//! Metadata scrubbing for attachments. See docs/attachment-metadata-scrubbing.md.
//!
//! VEK-free and I/O-free. `plan` sniffs the format and returns an edit list over the source
//! (keep spans, insert bytes), already verified: every byte outside a removed span is the
//! source's, in order.
#![deny(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]

use std::io::{self, Write};
use std::path::Path;

mod exif;
mod gif;
mod isobmff;
mod jpeg;
mod pdf;
mod png;
#[cfg(feature = "scrub-wasm")]
mod wasm;
mod webp;
mod zip;

/// Mirrors `MAX_ATTACHMENT_BYTES` in packages/core/src/backup/archive.ts.
pub(crate) const MAX_OUTPUT: u64 = 90 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeptReason {
    Signed,
    Encrypted,
    Unreadable,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// The edits produce the clean file.
    Scrubbed,
    /// A supported format with nothing to remove.
    Clean,
    /// Left as it is, for this reason.
    Kept(KeptReason),
    /// No embedded metadata to speak of.
    NotApplicable,
}

impl Outcome {
    /// The outcome as every binding spells it.
    pub fn as_str(&self) -> &'static str {
        match self {
            Outcome::Scrubbed => "scrubbed",
            Outcome::Clean => "clean",
            Outcome::NotApplicable => "not-applicable",
            Outcome::Kept(KeptReason::Signed) => "kept-signed",
            Outcome::Kept(KeptReason::Encrypted) => "kept-encrypted",
            Outcome::Kept(KeptReason::Unreadable) => "kept-unreadable",
            Outcome::Kept(KeptReason::Unsupported) => "kept-unsupported",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Edit {
    Keep { start: u64, len: u64 },
    Insert(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScrubPlan {
    pub outcome: Outcome,
    /// Empty unless `outcome` is `Scrubbed`.
    pub edits: Vec<Edit>,
}

/// What a format's planner found.
#[derive(Debug)]
pub(crate) enum Planned {
    Edits(Vec<Edit>),
    Clean,
    NotApplicable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Format {
    Jpeg,
    Png,
    Webp,
    Gif,
    Isobmff,
    Zip,
    Pdf,
    KnownUnsupported,
    Other,
}

/// Builds an edit list front to back. A range ending at or before the cursor is ignored.
#[derive(Debug, Default)]
pub(crate) struct EditList {
    edits: Vec<Edit>,
    cursor: u64,
}

impl EditList {
    /// Keep the source from the cursor up to `end`.
    pub(crate) fn keep_to(&mut self, end: u64) {
        if end <= self.cursor {
            return;
        }
        let len = end - self.cursor;
        match self.edits.last_mut() {
            Some(Edit::Keep { start, len: kept }) if *start + *kept == self.cursor => *kept += len,
            _ => self.edits.push(Edit::Keep {
                start: self.cursor,
                len,
            }),
        }
        self.cursor = end;
    }

    /// Drop the source from the cursor up to `end`.
    pub(crate) fn skip_to(&mut self, end: u64) {
        if end > self.cursor {
            self.cursor = end;
        }
    }

    pub(crate) fn insert(&mut self, bytes: Vec<u8>) {
        if !bytes.is_empty() {
            self.edits.push(Edit::Insert(bytes));
        }
    }

    /// Keep whatever is left of a source `total` bytes long.
    pub(crate) fn finish(mut self, total: u64) -> Vec<Edit> {
        self.keep_to(total);
        self.edits
    }
}

/// Write the file `edits` describe over `src`.
pub fn apply(edits: &[Edit], src: &[u8], out: &mut impl Write) -> io::Result<()> {
    for edit in edits {
        match edit {
            Edit::Keep { start, len } => {
                let range = usize::try_from(*start)
                    .ok()
                    .zip(usize::try_from(*len).ok())
                    .and_then(|(s, l)| Some(s..s.checked_add(l)?));
                let slice = range.and_then(|r| src.get(r)).ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidInput, "keep is outside the source")
                })?;
                out.write_all(slice)?;
            }
            Edit::Insert(bytes) => out.write_all(bytes)?,
        }
    }
    Ok(())
}

pub(crate) fn be16(src: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(
        src.get(at..at.checked_add(2)?)?.try_into().ok()?,
    ))
}

pub(crate) fn be32(src: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        src.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

pub(crate) fn be64(src: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(
        src.get(at..at.checked_add(8)?)?.try_into().ok()?,
    ))
}

pub(crate) fn le16(src: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(
        src.get(at..at.checked_add(2)?)?.try_into().ok()?,
    ))
}

pub(crate) fn le32(src: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        src.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

fn starts(src: &[u8], magic: &[u8]) -> bool {
    src.starts_with(magic)
}

fn at(src: &[u8], offset: usize, magic: &[u8]) -> bool {
    src.get(offset..)
        .is_some_and(|rest| rest.starts_with(magic))
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// The format, from the bytes alone.
pub(crate) fn sniff(src: &[u8]) -> Format {
    let head = src.get(..1024).unwrap_or(src);
    if starts(src, &[0xFF, 0xD8, 0xFF]) {
        Format::Jpeg
    } else if starts(src, b"\x89PNG\r\n\x1a\n") {
        Format::Png
    } else if starts(src, b"RIFF") && at(src, 8, b"WEBP") {
        Format::Webp
    } else if starts(src, b"GIF87a") || starts(src, b"GIF89a") {
        Format::Gif
    } else if at(src, 4, b"ftypcrx ") {
        // Canon CR3: camera RAW in an ISOBMFF box, with its metadata in vendor boxes.
        Format::KnownUnsupported
    } else if at(src, 4, b"ftyp") || at(src, 4, b"moov") || at(src, 4, b"wide") {
        Format::Isobmff
    } else if starts(src, b"PK\x03\x04") {
        Format::Zip
    } else if find(head, b"%PDF-").is_some() {
        Format::Pdf
    } else if [
        &b"II*\0"[..], // TIFF, DNG and most camera RAW
        b"MM\0*",
        b"II+\0", // BigTIFF
        b"MM\0+",
        b"IIRO", // Olympus
        b"IIRS",
        b"MMOR",
        b"IIU\0",           // Panasonic
        b"FUJIFILMCCD-RAW", // Fujifilm
        b"ID3",             // MP3
        b"fLaC",
        b"OggS",
        b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1", // legacy Office
    ]
    .iter()
    .any(|magic| starts(src, magic))
        || is_svg(head)
    {
        Format::KnownUnsupported
    } else {
        Format::Other
    }
}

fn is_svg(head: &[u8]) -> bool {
    let text = head.trim_ascii_start();
    let text = text.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(text);
    starts(text, b"<svg") || (starts(text, b"<?xml") && find(text, b"<svg").is_some())
}

fn plan_format(format: Format, src: &[u8]) -> Result<Planned, KeptReason> {
    match format {
        Format::Jpeg => jpeg::plan(src),
        Format::Png => png::plan(src),
        Format::Webp => webp::plan(src),
        Format::Gif => gif::plan(src),
        Format::Isobmff => isobmff::plan(src),
        Format::Zip => zip::plan(src),
        Format::Pdf => pdf::plan(src),
        Format::KnownUnsupported => Err(KeptReason::Unsupported),
        Format::Other => Ok(Planned::NotApplicable),
    }
}

/// A format-specific check of a scrubbed copy against its source, beyond re-planning it.
fn verify_format(format: Format, src: &[u8], out: &[u8]) -> bool {
    match format {
        Format::Zip => zip::verify(src, out),
        Format::Pdf => pdf::verify(src, out),
        _ => true,
    }
}

/// What scrubbing `src` comes to, before verification.
enum Scrub {
    Edits(Vec<Edit>, Vec<u8>),
    Clean,
    NotApplicable,
}

fn scrubbed(format: Format, src: &[u8]) -> Result<Scrub, KeptReason> {
    let edits = match plan_format(format, src)? {
        Planned::Edits(edits) => edits,
        Planned::Clean => return Ok(Scrub::Clean),
        Planned::NotApplicable => return Ok(Scrub::NotApplicable),
    };
    let mut out = Vec::new();
    apply(&edits, src, &mut out).map_err(|_| KeptReason::Unreadable)?;
    if out == src {
        return Ok(Scrub::Clean);
    }
    if u64::try_from(out.len()).map_or(true, |len| len > MAX_OUTPUT) {
        return Err(KeptReason::Unreadable);
    }
    Ok(Scrub::Edits(edits, out))
}

/// Sniff, plan and verify. Anything that goes wrong keeps the original.
pub fn plan(src: &[u8]) -> ScrubPlan {
    let format = sniff(src);
    let (outcome, edits) = match scrubbed(format, src) {
        Err(reason) => (Outcome::Kept(reason), Vec::new()),
        Ok(Scrub::Clean) => (Outcome::Clean, Vec::new()),
        Ok(Scrub::NotApplicable) => (Outcome::NotApplicable, Vec::new()),
        Ok(Scrub::Edits(edits, out)) => {
            // A scrubbed copy must have nothing left to remove, and pass its format's check.
            let settled = matches!(scrubbed(format, &out), Ok(Scrub::Clean));
            if settled && verify_format(format, src, &out) {
                (Outcome::Scrubbed, edits)
            } else {
                (Outcome::Kept(KeptReason::Unreadable), Vec::new())
            }
        }
    };
    ScrubPlan { outcome, edits }
}

/// Scrub the file at `src` into `dst`, which is written only when the outcome is `Scrubbed`.
/// For the native callers, which seal from a path: the desktop shell and the phones.
pub fn scrub_path(src: &Path, dst: &Path) -> Outcome {
    scrub_path_with(src, dst, plan)
}

fn scrub_path_with(
    src: &Path,
    dst: &Path,
    planner: impl Fn(&[u8]) -> ScrubPlan + std::panic::UnwindSafe,
) -> Outcome {
    let unreadable = Outcome::Kept(KeptReason::Unreadable);
    let Ok(bytes) = std::fs::read(src) else {
        return unreadable;
    };
    // The parsers are panic-free by lint; a third-party one may not be.
    let source = bytes.as_slice();
    let Ok(plan) = std::panic::catch_unwind(move || planner(source)) else {
        return unreadable;
    };
    if plan.outcome != Outcome::Scrubbed {
        return plan.outcome;
    }
    let written = std::fs::File::create(dst).and_then(|file| {
        let mut out = io::BufWriter::new(file);
        apply(&plan.edits, &bytes, &mut out)?;
        out.flush()
    });
    if written.is_err() {
        let _ = std::fs::remove_file(dst);
        return unreadable;
    }
    Outcome::Scrubbed
}

#[cfg(test)]
#[allow(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]
pub(crate) mod tests;
