# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.69.1", "brotli==1.2.0"]
# ///
"""Rebuild the site's Inter file and its manifest.

Run from front/ after `npm ci`, only when the source package or this recipe changes:

    uv run scripts/build-font.py

(or `pip install fonttools==4.69.1 brotli==1.2.0` and `python3 scripts/build-font.py`).
The output is committed, so neither the build nor CI needs Python.

Recipe, from the latin variable file of @fontsource-variable/inter:
1. cut the weight axis to WEIGHTS. The lower bound is the one styles/fonts.css declares.
   The upper bound stays at 900, the source's own master, although the CSS stops at 800:
   an 800 end would rescale and round the bold deltas, which shifts glyphs between 400 and
   800 by up to a font unit and changes rendered pixels, to save under 1 kB;
2. keep every code point of the source file, and the OpenType features in FEATURES;
3. drop glyph names (not used for rendering) and keep the name table, which holds the
   copyright and licence notices. The OFL text is copied beside the font.
"""

import hashlib
import io
import json
import shutil
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

FRONT = Path(__file__).resolve().parent.parent
PACKAGE = FRONT / "node_modules" / "@fontsource-variable" / "inter"
SOURCE = "files/inter-latin-wght-normal.woff2"
OUT = FRONT / "src" / "assets" / "fonts"
NAME = "inter-latin-wght-normal"
WEIGHTS = (400, 900)
FEATURES = [
    # On by default in browsers.
    "calt",
    "ccmp",
    "kern",
    "locl",
    "mark",
    "mkmk",
    # Applied by the browser around U+2044 (fraction slash).
    "dnom",
    "frac",
    "numr",
    # Tabular figures (footer clock).
    "tnum",
    # Not used by the CSS. Kept because removing it changed how Linux Chrome draws the
    # minus sign (U+2212), and it costs under 0.1 kB.
    "pnum",
]


def reload(font):
    """Save and reopen, so later steps read the instanced tables rather than lazy ones."""
    buffer = io.BytesIO()
    font.flavor = None
    font.save(buffer)
    buffer.seek(0)
    return TTFont(buffer, recalcTimestamp=False)


def main():
    version = json.loads((PACKAGE / "package.json").read_text())["version"]
    font = TTFont(PACKAGE / SOURCE, recalcTimestamp=False)
    codepoints = sorted(font.getBestCmap())
    font = reload(instantiateVariableFont(font, {"wght": WEIGHTS}))

    options = subset.Options()
    options.layout_features = FEATURES
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.recalc_timestamp = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=codepoints)
    subsetter.subset(font)

    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / f"{NAME}.woff2"
    font.flavor = "woff2"
    font.save(target)

    built = TTFont(target)
    if sorted(built.getBestCmap()) != codepoints:
        raise SystemExit("the built file lost code points")
    features = {
        record.FeatureTag
        for table in ("GSUB", "GPOS")
        for record in built[table].table.FeatureList.FeatureRecord
    }
    axis = built["fvar"].axes[0]
    data = target.read_bytes()
    manifest = {
        "source": f"@fontsource-variable/inter@{version} {SOURCE}",
        "weights": [int(axis.minValue), int(axis.maxValue)],
        "features": " ".join(sorted(features)),
        "codePoints": ranges(codepoints),
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    # One line per key, which is also how Biome formats it.
    lines = ",\n".join(f"  {json.dumps(key)}: {json.dumps(value)}" for key, value in manifest.items())
    (OUT / f"{NAME}.json").write_text(f"{{\n{lines}\n}}\n")
    shutil.copyfile(PACKAGE / "LICENSE", OUT / "OFL.txt")
    print(f"{target.relative_to(FRONT)}: {len(data)} bytes, {len(codepoints)} code points")


def ranges(codepoints):
    """[0x20, 0x21, 0x22, 0x131] -> "0020-0022, 0131"."""
    spans = []
    for cp in codepoints:
        if spans and cp == spans[-1][1] + 1:
            spans[-1][1] = cp
        else:
            spans.append([cp, cp])
    return ", ".join(f"{a:04X}" if a == b else f"{a:04X}-{b:04X}" for a, b in spans)


if __name__ == "__main__":
    main()
