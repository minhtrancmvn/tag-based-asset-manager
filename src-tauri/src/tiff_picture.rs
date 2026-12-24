//! Turns the first page of a TIFF into a PNG, because WebView2 can't show TIFF and the preview should look the same
//! everywhere. Size limits are checked from the header, before any pixel is unpacked.

use image::{codecs::tiff::TiffDecoder, DynamicImage, ImageDecoder, ImageFormat, Limits};
use std::io::Cursor;

const MAX_PIXELS: u64 = 100_000_000;
const MAX_MEMORY: u64 = 512 * 1024 * 1024;
/// Longest side of the picture sent to the window; larger pages are shrunk to it.
const MAX_SHOWN_SIDE: u32 = 4096;

#[derive(Debug, PartialEq)]
pub struct TiffPicture {
    pub png: Vec<u8>,
    pub more_pages: bool,
}

#[derive(Debug, PartialEq)]
pub enum TiffError {
    TooLarge,
    Unreadable,
}

impl TiffError {
    pub fn message(&self) -> &'static str {
        match self {
            Self::TooLarge => {
                "This TIFF has more than 100 million pixels, so it can't be previewed."
            }
            Self::Unreadable => {
                "This TIFF can't be shown. It may be damaged, or saved in a way the app can't read."
            }
        }
    }
}

pub fn first_page(bytes: &[u8]) -> Result<TiffPicture, TiffError> {
    let unreadable = |_| TiffError::Unreadable;
    let mut decoder = TiffDecoder::new(Cursor::new(bytes)).map_err(unreadable)?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS || decoder.total_bytes() > MAX_MEMORY {
        return Err(TiffError::TooLarge);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_MEMORY);
    decoder
        .set_limits(limits)
        .map_err(|_| TiffError::TooLarge)?;
    let orientation = decoder.orientation().map_err(unreadable)?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(unreadable)?;
    if width.max(height) > MAX_SHOWN_SIDE {
        picture = picture.thumbnail(MAX_SHOWN_SIDE, MAX_SHOWN_SIDE);
    }
    // 16-bit and floating-point samples have no use on screen.
    picture = if picture.color().has_alpha() {
        picture.into_rgba8().into()
    } else {
        picture.into_rgb8().into()
    };
    picture.apply_orientation(orientation);
    let mut png = Vec::new();
    picture
        .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .map_err(unreadable)?;
    Ok(TiffPicture {
        png,
        more_pages: has_second_page(bytes).unwrap_or(false),
    })
}

/// Whether the first page's directory points to another one. `None` when the header isn't a classic TIFF's.
fn has_second_page(bytes: &[u8]) -> Option<bool> {
    let little = match bytes.get(..4)? {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let number = |at: usize, length: usize| -> Option<usize> {
        let field = bytes.get(at..at.checked_add(length)?)?;
        let add = |total: usize, byte: &u8| (total << 8) | usize::from(*byte);
        Some(if little {
            field.iter().rev().fold(0, add)
        } else {
            field.iter().fold(0, add)
        })
    };
    let directory = number(4, 4)?;
    let entries = number(directory, 2)?;
    let next = number(directory.checked_add(2 + entries * 12)?, 4)?;
    Some(next != 0)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::{GenericImageView, Rgba, RgbaImage};

    /// A 3 by 2 picture: red on the left, half-transparent blue elsewhere.
    pub(crate) fn sample() -> Vec<u8> {
        let picture = RgbaImage::from_fn(3, 2, |x, _| {
            if x == 0 {
                Rgba([255, 0, 0, 255])
            } else {
                Rgba([0, 0, 255, 128])
            }
        });
        encode(&picture.into())
    }

    fn encode(picture: &DynamicImage) -> Vec<u8> {
        let mut bytes = Vec::new();
        picture
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Tiff)
            .unwrap();
        bytes
    }

    fn shown(bytes: &[u8]) -> DynamicImage {
        image::load_from_memory_with_format(&first_page(bytes).unwrap().png, ImageFormat::Png)
            .unwrap()
    }

    #[test]
    fn colours_and_transparency_survive() {
        let picture = shown(&sample());
        assert_eq!(picture.dimensions(), (3, 2));
        assert_eq!(picture.get_pixel(0, 1), Rgba([255, 0, 0, 255]));
        assert_eq!(picture.get_pixel(2, 0), Rgba([0, 0, 255, 128]));
        assert!(!first_page(&sample()).unwrap().more_pages);
    }

    #[test]
    fn sixteen_bit_grey_becomes_eight_bit_colour() {
        let grey = image::ImageBuffer::from_pixel(2, 2, image::Luma([0x8000u16]));
        let picture = shown(&encode(&DynamicImage::ImageLuma16(grey)));
        assert_eq!(picture.color(), image::ColorType::Rgb8);
        assert_eq!(picture.get_pixel(0, 0), Rgba([128, 128, 128, 255]));
    }

    #[test]
    fn large_pages_are_shrunk_and_huge_ones_refused_from_the_header() {
        let wide = DynamicImage::new_luma8(MAX_SHOWN_SIDE * 2, 10);
        assert_eq!(shown(&encode(&wide)).dimensions(), (MAX_SHOWN_SIDE, 5));

        // Claims 100,000 by 100,000 pixels while holding almost none.
        let mut bytes = encode(&DynamicImage::new_luma8(4, 4));
        let directory = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        let entries = u16::from_le_bytes(bytes[directory..directory + 2].try_into().unwrap());
        for index in 0..usize::from(entries) {
            let entry = directory + 2 + index * 12;
            let tag = u16::from_le_bytes(bytes[entry..entry + 2].try_into().unwrap());
            if tag == 256 || tag == 257 {
                bytes[entry + 2..entry + 4].copy_from_slice(&4u16.to_le_bytes());
                bytes[entry + 8..entry + 12].copy_from_slice(&100_000u32.to_le_bytes());
            }
        }
        assert_eq!(first_page(&bytes), Err(TiffError::TooLarge));
    }

    #[test]
    fn damaged_files_are_errors_wherever_they_are_cut() {
        let whole = sample();
        for length in 0..whole.len() {
            // Never a panic; a cut in unused trailing bytes may still decode.
            let _ = first_page(&whole[..length]);
        }
        assert_eq!(first_page(b"not a tiff"), Err(TiffError::Unreadable));
        assert_eq!(first_page(&whole[..20]), Err(TiffError::Unreadable));
    }

    /// `TAM_TIFF_SAMPLES=<folder> cargo test tiff_picture -- --ignored --nocapture` lists how each real file fares.
    #[test]
    #[ignore = "needs TAM_TIFF_SAMPLES"]
    fn sample_corpus() {
        for entry in std::fs::read_dir(std::env::var("TAM_TIFF_SAMPLES").unwrap()).unwrap() {
            let path = entry.unwrap().path();
            let result = first_page(&std::fs::read(&path).unwrap());
            println!(
                "{}: {:?}",
                path.file_name().unwrap().to_string_lossy(),
                result.map(|picture| (picture.png.len(), picture.more_pages))
            );
        }
    }

    #[test]
    fn a_second_page_is_noticed_in_both_byte_orders() {
        // Header, a directory of no entries at offset 8, then the next directory's offset.
        let little = [b'I', b'I', 42, 0, 8, 0, 0, 0, 0, 0, 14, 0, 0, 0];
        let big = [b'M', b'M', 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 14];
        assert_eq!(has_second_page(&little), Some(true));
        assert_eq!(has_second_page(&big), Some(true));
        let mut last = little;
        last[10] = 0;
        assert_eq!(has_second_page(&last), Some(false));
        // An offset past the end, and one that would overflow.
        assert_eq!(
            has_second_page(&[b'I', b'I', 42, 0, 255, 255, 255, 255]),
            None
        );
    }
}
