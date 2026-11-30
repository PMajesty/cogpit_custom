"""Bounded, atomic previews for the local Cogpit attachment route."""
import os
import sys
import warnings
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 40_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
source, destination = sys.argv[1:]
temporary = destination + ".tmp"
try:
    with Image.open(source) as image:
        image.draft("RGB", (512, 512))
        preview = ImageOps.exif_transpose(image)
        preview.thumbnail((512, 512))
        preview.convert("RGBA" if "A" in preview.getbands() else "RGB").save(temporary, format="WEBP", quality=80)
    os.replace(temporary, destination)
finally:
    if os.path.exists(temporary):
        os.remove(temporary)
