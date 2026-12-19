#!/bin/sh
# Regenerates the PNG app icons from build/icons/icon.svg (needs rsvg-convert).
set -e
cd "$(dirname "$0")/../build/icons"
for s in 16 24 32 48 64 128 256 512 1024; do rsvg-convert -w $s -h $s icon.svg -o ${s}x${s}.png; done
