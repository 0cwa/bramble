#!/usr/bin/env bash
# Regenerates the scrub fixtures. Dev-only: needs ffmpeg, exiftool and (on macOS) sips.
# Every value is fake: GPS 48.8584 N 2.2945 E, author "Fixture Author", device "Fixture Phone".
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

ffmpeg -loglevel error -y -f lavfi -i testsrc=size=64x48 -frames:v 1 -bitexact "$tmp/base.jpg"
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=16x12 -frames:v 1 -bitexact "$tmp/thumb.jpg"

gps=(-GPSLatitude=48.8584 -GPSLatitudeRef=N -GPSLongitude=2.2945 -GPSLongitudeRef=E)
who=(-Make="Fixture Phone" -Model="Fixture Phone" -Artist="Fixture Author"
	-DateTimeOriginal="2026:01:02 03:04:05" -XMP-dc:Creator="Fixture Author"
	-XMP-dc:Description="+48.8584+002.2945/" -IPTC:By-line="Fixture Author")

exiftool -q -overwrite_original -all= "$tmp/base.jpg"
cp "$tmp/base.jpg" photo-clean.jpg

cp "$tmp/base.jpg" photo-gps.jpg
exiftool -q -overwrite_original "${gps[@]}" "${who[@]}" -Comment="Fixture Author" \
	"-ThumbnailImage<=$tmp/thumb.jpg" photo-gps.jpg

cp "$tmp/base.jpg" photo-portrait.jpg
exiftool -q -overwrite_original "${gps[@]}" -Make="Fixture Phone" -Orientation#=6 photo-portrait.jpg

ffmpeg -loglevel error -y -f lavfi -i testsrc=size=32x24 -frames:v 1 -bitexact "$tmp/base.png"
cp "$tmp/base.png" image-text.png
exiftool -q -overwrite_original "${gps[@]}" -Make="Fixture Phone" -PNG:Author="Fixture Author" \
	-PNG:ModifyDate="2026:01:02 03:04:05" -XMP-dc:Creator="Fixture Author" image-text.png

ffmpeg -loglevel error -y -f lavfi -i testsrc=size=32x24 -frames:v 1 -c:v libwebp -lossless 1 image.webp
exiftool -q -overwrite_original "${gps[@]}" -Make="Fixture Phone" -XMP-dc:Creator="Fixture Author" image.webp

ffmpeg -loglevel error -y -f lavfi -i testsrc=size=16x12:rate=2 -frames:v 2 -loop 0 anim-comment.gif
exiftool -q -overwrite_original -Comment="Fixture Author" -XMP-dc:Creator="Fixture Author" anim-comment.gif

# HEIC through macOS's own encoder, then the same fake details.
sips -s format heic photo-portrait.jpg --out "$tmp/photo.heic" >/dev/null
cp "$tmp/photo.heic" photo-gps.heic
exiftool -q -overwrite_original "${gps[@]}" -Make="Fixture Phone" -Model="Fixture Phone" \
	-XMP-dc:Creator="Fixture Author" -XMP-dc:Description="+48.8584+002.2945/" photo-gps.heic

loc=(-metadata location="+48.8584+002.2945/" -metadata make="Fixture Phone"
	-metadata artist="Fixture Author" -metadata creation_time="2026-01-02T03:04:05Z")
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=32x24:rate=4 -frames:v 4 -c:v libx264 \
	-pix_fmt yuv420p "${loc[@]}" -fflags +bitexact -flags +bitexact video-gps.mp4
# QuickTime keys (moov/meta), the way phones write them.
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=32x24:rate=4 -frames:v 4 -c:v libx264 \
	-pix_fmt yuv420p "${loc[@]}" -movflags use_metadata_tags -fflags +bitexact -flags +bitexact \
	video-gps.mov
ffmpeg -loglevel error -y -f lavfi -i sine=duration=0.2 -c:a aac "${loc[@]}" \
	-fflags +bitexact -flags +bitexact audio.m4a

# Word and OpenDocument through macOS's own writers.
printf 'Hello fixture\n' >"$tmp/in.txt"
for ext in docx odt; do
	textutil -convert "$ext" "$tmp/in.txt" -output "doc.$ext" -author "Fixture Author" \
		-company "Fixture Co" -creationtime 2026-01-02T03:04:05Z
done

# A PDF the way a scanner app makes one: the photo, EXIF and all, inside.
sips -s format pdf photo-gps.jpg --out scan.pdf >/dev/null
