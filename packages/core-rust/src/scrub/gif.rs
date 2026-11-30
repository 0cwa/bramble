//! GIF: drop comments and every application extension but the looping one.

use super::{EditList, KeptReason, Planned};

const LOOPING: [&[u8; 11]; 2] = [b"NETSCAPE2.0", b"ANIMEXTS1.0"];

/// The end of a chain of sub-blocks starting at `pos`: just past its zero-length terminator.
fn sub_blocks_end(src: &[u8], mut pos: usize) -> Result<usize, KeptReason> {
    loop {
        let size = *src.get(pos).ok_or(KeptReason::Unreadable)? as usize;
        pos += 1;
        if size == 0 {
            return Ok(pos);
        }
        pos = pos
            .checked_add(size)
            .filter(|&p| p <= src.len())
            .ok_or(KeptReason::Unreadable)?;
    }
}

fn color_table_len(packed: u8) -> usize {
    if packed & 0x80 == 0 {
        0
    } else {
        3 << ((packed & 0x07) + 1)
    }
}

pub(crate) fn plan(src: &[u8]) -> Result<Planned, KeptReason> {
    let packed = *src.get(10).ok_or(KeptReason::Unreadable)?;
    let mut pos = 13 + color_table_len(packed);
    if pos > src.len() {
        return Err(KeptReason::Unreadable);
    }
    let mut edits = EditList::default();
    edits.keep_to(pos as u64);
    loop {
        match src.get(pos) {
            Some(0x3B) => {
                edits.keep_to(pos as u64 + 1);
                return Ok(Planned::Edits(edits.finish(pos as u64 + 1)));
            }
            Some(0x21) => {
                let label = *src.get(pos + 1).ok_or(KeptReason::Unreadable)?;
                let end = sub_blocks_end(src, pos + 2)?;
                let keep = match label {
                    0xFE => false,
                    0xFF => src.get(pos + 3..pos + 14).is_some_and(|id| {
                        src.get(pos + 2) == Some(&11) && LOOPING.iter().any(|l| l.as_slice() == id)
                    }),
                    _ => true,
                };
                if keep {
                    edits.keep_to(end as u64);
                } else {
                    edits.skip_to(end as u64);
                }
                pos = end;
            }
            Some(0x2C) => {
                let packed = *src.get(pos + 9).ok_or(KeptReason::Unreadable)?;
                // Descriptor, local color table, LZW code size, then the image's sub-blocks.
                let data = pos + 10 + color_table_len(packed) + 1;
                let end = sub_blocks_end(src, data)?;
                edits.keep_to(end as u64);
                pos = end;
            }
            // Ended without a trailer: keep what there is.
            None => return Ok(Planned::Edits(edits.finish(src.len() as u64))),
            Some(_) => return Err(KeptReason::Unreadable),
        }
    }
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
    use super::super::{plan as plan_file, Outcome};

    fn sub_blocks(data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for piece in data.chunks(255) {
            out.push(piece.len() as u8);
            out.extend_from_slice(piece);
        }
        out.push(0);
        out
    }

    fn app(id: &[u8; 11], data: &[u8]) -> Vec<u8> {
        [vec![0x21, 0xFF, 11], id.to_vec(), sub_blocks(data)].concat()
    }

    fn image() -> Vec<u8> {
        [
            vec![0x21, 0xF9, 4, 0, 10, 0, 0, 0],
            vec![0x2C, 0, 0, 0, 0, 2, 0, 2, 0, 0x80],
            vec![0; 6],
            vec![2],
            sub_blocks(&[0x44, 0x01]),
        ]
        .concat()
    }

    fn gif(blocks: &[Vec<u8>]) -> Vec<u8> {
        let mut g = b"GIF89a\x02\0\x02\0\x80\0\0".to_vec();
        g.extend_from_slice(&[0, 0, 0, 255, 255, 255]);
        for b in blocks {
            g.extend_from_slice(b);
        }
        g.push(0x3B);
        g
    }

    #[test]
    fn gif_keeps_loop_drops_comment_and_xmp() {
        let looping = app(b"NETSCAPE2.0", &[1, 0, 0]);
        let src = gif(&[
            looping.clone(),
            [vec![0x21, 0xFE], sub_blocks(b"Fixture Author")].concat(),
            app(b"XMP DataXMP", b"<x:xmpmeta>Fixture Author</x:xmpmeta>"),
            image(),
            image(),
        ]);
        let p = plan_file(&src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        assert_eq!(
            materialize(&src, &p.edits),
            gif(&[looping, image(), image()])
        );
    }

    #[test]
    fn gif_fixture_is_erased() {
        let src = fixture("anim-comment.gif");
        let p = plan_file(&src);
        assert_eq!(p.outcome, Outcome::Scrubbed);
        let out = materialize(&src, &p.edits);
        assert_erased(&out);
        assert!(out.windows(11).any(|w| w == b"NETSCAPE2.0"));
    }

    #[test]
    fn gif_clean_is_clean() {
        assert_eq!(plan_file(&gif(&[image()])).outcome, Outcome::Clean);
    }
}
