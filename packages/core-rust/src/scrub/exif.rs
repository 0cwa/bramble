//! The one EXIF value a scrub keeps: Orientation, without which a portrait photo shows sideways.

use super::{be16, be32, le16, le32};

const ORIENTATION: u16 = 0x0112;
const SHORT: u16 = 3;

/// IFD0's Orientation (1 to 8) in a TIFF structure, as EXIF holds one.
pub(crate) fn orientation(tiff: &[u8]) -> Option<u16> {
    let big = match tiff.get(..2)? {
        b"MM" => true,
        b"II" => false,
        _ => return None,
    };
    let u16_at = |at| if big { be16(tiff, at) } else { le16(tiff, at) };
    let u32_at = |at| if big { be32(tiff, at) } else { le32(tiff, at) };
    if u16_at(2)? != 42 {
        return None;
    }
    let ifd = usize::try_from(u32_at(4)?).ok()?;
    let count = usize::from(u16_at(ifd)?);
    (0..count).find_map(|i| {
        let entry = ifd.checked_add(2)?.checked_add(i.checked_mul(12)?)?;
        if u16_at(entry)? != ORIENTATION || u16_at(entry + 2)? != SHORT || u32_at(entry + 4)? != 1 {
            return None;
        }
        Some(u16_at(entry + 8)?).filter(|o| (1..=8).contains(o))
    })
}

/// A big-endian TIFF holding IFD0 with the one Orientation entry, and nothing else.
pub(crate) fn orientation_only(orientation: u16) -> Vec<u8> {
    let mut t = Vec::with_capacity(26);
    t.extend_from_slice(b"MM\0*\0\0\0\x08");
    t.extend_from_slice(&1u16.to_be_bytes());
    t.extend_from_slice(&ORIENTATION.to_be_bytes());
    t.extend_from_slice(&SHORT.to_be_bytes());
    t.extend_from_slice(&1u32.to_be_bytes());
    t.extend_from_slice(&orientation.to_be_bytes());
    t.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    t
}

#[cfg(test)]
#[allow(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic
)]
mod tests {
    use super::*;

    fn tiff_le(orientation: u16) -> Vec<u8> {
        let mut t = b"II*\0\x08\0\0\0".to_vec();
        t.extend_from_slice(&2u16.to_le_bytes());
        // An unrelated tag first, so the reader has to walk the IFD.
        t.extend_from_slice(&[0x0F, 0x01, 2, 0, 4, 0, 0, 0, 0x26, 0, 0, 0]);
        t.extend_from_slice(&[0x12, 0x01, 3, 0, 1, 0, 0, 0]);
        t.extend_from_slice(&orientation.to_le_bytes());
        t.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
        t
    }

    #[test]
    fn reads_orientation_in_either_byte_order() {
        assert_eq!(orientation(&tiff_le(6)), Some(6));
        assert_eq!(orientation(&orientation_only(8)), Some(8));
    }

    #[test]
    fn orientation_only_is_minimal_big_endian_tiff() {
        let t = orientation_only(6);
        assert_eq!(
            t,
            [
                b'M', b'M', 0, 42, 0, 0, 0, 8, // header, IFD0 at 8
                0, 1, // one entry
                0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, // Orientation SHORT 6
                0, 0, 0, 0, // no next IFD
            ]
        );
    }

    #[test]
    fn ignores_missing_or_invalid_orientation() {
        assert_eq!(orientation(b"II*\0\x08\0\0\0\0\0\0\0\0\0"), None);
        assert_eq!(orientation(&tiff_le(0)), None);
        assert_eq!(orientation(&tiff_le(9)), None);
        assert_eq!(orientation(b"II*\0\xFF\xFF\0\0"), None);
        assert_eq!(orientation(b"XX"), None);
    }
}
