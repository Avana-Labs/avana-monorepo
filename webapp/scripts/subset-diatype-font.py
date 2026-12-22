"""Build the served Diatype font from its full source file.

The full variable font (assets/fonts/ABCDiatypeVariable-Trial.woff2, 303 KB) carries Vietnamese and other
ranges no locale uses, 14 stylistic sets the CSS never turns on, and a slant axis the @font-face never asks for.
On a phone that file is the main text's critical path, downloaded alongside the page's JavaScript. This keeps
the Latin, Latin-1 and Latin Extended-A letters (every Latin-script locale, Turkish included), Greek, the
punctuation, currency, arrow, math and shape symbols, and the layout features the CSS and the default text use,
at slant 0, every weight kept.

Run from webapp/: python scripts/subset-diatype-font.py   (needs: pip install fonttools brotli)
It fails if a non-ASCII character used in app/ (the Latin-script locales, components, CSS) is in the full font
but missing from the subset.

`python scripts/subset-diatype-font.py share-card` builds the share card's copy instead (app/opengraph-image.tsx):
the image renderer reads neither woff2 nor a variable font, so that copy is one weight (400), TrueType, with the
card's own characters only.
"""

import pathlib
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets/fonts/ABCDiatypeVariable-Trial.woff2"
OUTPUT = ROOT / "public/fonts/diatype/core/ABCDiatypeVariable-Trial-latin.woff2"

SHARE_CARD_OUTPUT = ROOT / "assets/fonts/diatype-share-card.ttf"
SHARE_CARD_UNICODES = "U+0020-007E"

UNICODES = (
    "U+0020-007E,U+00A0-00FF,U+0100-017F,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,"
    "U+0300-0308,U+030A-030C,U+0327-0328,U+0370-03FF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,"
    "U+2200-22FF,U+2300-23FF,U+25A0-25FF,U+2600-26FF,U+2700-27BF,U+FB01-FB02,U+FEFF,U+FFFD"
)
LAYOUT_FEATURES = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "pnum", "case", "rlig", "zero"]
# Locales written in a script Diatype does not draw: the browser falls back to a system font for them anyway.
NON_LATIN_LOCALES = {"ar", "hi", "ja", "ko", "ru", "zh"}


def build() -> TTFont:
    font = TTFont(SOURCE, lazy=False)
    options = subset.Options()
    options.layout_features = LAYOUT_FEATURES
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.hinting = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
    subsetter.subset(font)
    font = instancer.instantiateVariableFont(font, {"slnt": 0})
    font.flavor = "woff2"
    return font


def build_share_card() -> TTFont:
    font = TTFont(SOURCE, lazy=False)
    options = subset.Options()
    options.layout_features = ["kern", "liga", "ccmp", "mark", "mkmk"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.hinting = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(SHARE_CARD_UNICODES))
    subsetter.subset(font)
    font = instancer.instantiateVariableFont(font, {"slnt": 0, "wght": 400})
    font.flavor = None
    return font


def used_characters() -> dict[int, str]:
    used: dict[int, str] = {}
    for path in (ROOT / "app").rglob("*"):
        if path.suffix not in {".ts", ".tsx", ".css", ".md"} or "__tests__" in path.parts:
            continue
        if "locales" in path.parts and path.stem in NON_LATIN_LOCALES:
            continue
        for char in path.read_text(encoding="utf-8", errors="ignore"):
            if ord(char) > 127:
                used.setdefault(ord(char), str(path.relative_to(ROOT)))
    return used


def main() -> int:
    if sys.argv[1:] == ["share-card"]:
        card = build_share_card()
        card.save(SHARE_CARD_OUTPUT)
        print(f"{SHARE_CARD_OUTPUT.relative_to(ROOT)}: {SHARE_CARD_OUTPUT.stat().st_size // 1024} KB, {len(card.getBestCmap())} characters")
        return 0
    font = build()
    full = set(TTFont(SOURCE).getBestCmap())
    kept = set(font.getBestCmap())
    lost = {cp: where for cp, where in used_characters().items() if cp in full and cp not in kept}
    if lost:
        for cp, where in sorted(lost.items()):
            print(f"missing U+{cp:04X} {chr(cp)!r}, used in {where}", file=sys.stderr)
        return 1
    font.save(OUTPUT)
    print(f"{OUTPUT.relative_to(ROOT)}: {OUTPUT.stat().st_size // 1024} KB, {len(kept)} characters")
    return 0


if __name__ == "__main__":
    sys.exit(main())
