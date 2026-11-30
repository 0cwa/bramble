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
