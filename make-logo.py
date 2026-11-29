"""Draw the logo: icon.svg and icon.png (256 px) for the extension, and
logo-icon.woff, the one-colour status bar glyph (U+E001).

Two people on a diagonal with two arrows turning between them. The glyph uses
the same shapes with thicker arrows, so they stay readable at 16 px.

Run from this folder with a Python that has fontTools, and rsvg-convert on PATH:
    pip install fonttools
    python make-logo.py
"""

import math
import subprocess

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path

SIZE = 256
CENTER = SIZE / 2
# Claude's colours: dark background, ivory, terracotta for the account in use.
COLORS = {'bg': '#262624', 'person': '#FAF9F5', 'active': '#D97757', 'arrow': '#B0AEA5'}


def f(n):
    return f'{n:.2f}'.rstrip('0').rstrip('.')


def point(radius, degrees):
    a = math.radians(degrees)
    return CENTER + radius * math.cos(a), CENTER + radius * math.sin(a)


def circle(cx, cy, r):
    return (f'M{f(cx - r)} {f(cy)} A{f(r)} {f(r)} 0 1 1 {f(cx + r)} {f(cy)} '
            f'A{f(r)} {f(r)} 0 1 1 {f(cx - r)} {f(cy)} Z')


def person(x, y):
    """Head and shoulders, centred on x, with the top of the head at y."""
    head = circle(x, y + 20, 20)
    top, bottom, half = y + 49, y + 84, 36
    shoulders = (f'M{f(x - half)} {f(bottom)} '
                 f'A{f(half)} {f(bottom - top)} 0 0 1 {f(x + half)} {f(bottom)} Z')
    return [head, shoulders]


def arrow(start, end, width, radius=98, head=2.0):
    """A band along the circle from start to end degrees (clockwise on screen),
    and an arrowhead past its end pointing the way it turns."""
    outer, inner = radius + width / 2, radius - width / 2
    o0, o1 = point(outer, start), point(outer, end)
    i0, i1 = point(inner, end), point(inner, start)
    band = (f'M{f(o0[0])} {f(o0[1])} A{f(outer)} {f(outer)} 0 0 1 {f(o1[0])} {f(o1[1])} '
            f'L{f(i0[0])} {f(i0[1])} A{f(inner)} {f(inner)} 0 0 0 {f(i1[0])} {f(i1[1])} Z')
    wing = width * head / 2
    a, b = point(radius + wing, end), point(radius - wing, end)
    # The tip lies along the tangent, clockwise from the end of the band.
    tangent = math.radians(end + 90)
    mid = point(radius, end)
    length = width * head * 0.95
    tip = mid[0] + length * math.cos(tangent), mid[1] + length * math.sin(tangent)
    triangle = (f'M{f(a[0])} {f(a[1])} L{f(tip[0])} {f(tip[1])} '
                f'L{f(b[0])} {f(b[1])} Z')
    return [band, triangle]


def shapes(arrow_width):
    return {
        'person': person(88, 44),
        'active': person(168, 128),
        'arrow': arrow(-80, -24, arrow_width) + arrow(100, 156, arrow_width),
    }


def write_svg():
    body = [f'<rect width="{SIZE}" height="{SIZE}" rx="48" fill="{COLORS["bg"]}"/>']
    for colour, paths in shapes(arrow_width=18).items():
        body.append(f'<path fill="{COLORS[colour]}" d="{" ".join(paths)}"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}" '
           f'viewBox="0 0 {SIZE} {SIZE}">' + ''.join(body) + '</svg>\n')
    with open('icon.svg', 'w') as out:
        out.write(svg)
    subprocess.run(['rsvg-convert', '-w', str(SIZE), '-h', str(SIZE), 'icon.svg', '-o', 'icon.png'],
                   check=True)


def contour_area(d):
    pen = AreaPen()
    parse_path(d, pen)
    return pen.value


def write_font():
    upem = 1000
    # 256 SVG units across 1000 font units, y flipped (SVG grows down, fonts up).
    scale = upem / SIZE
    paths = [d for group in shapes(arrow_width=26).values() for d in group]
    # Overlapping contours fill only when they all turn the same way.
    signs = {math.copysign(1, contour_area(d)) for d in paths}
    assert len(signs) == 1, 'contours turn different ways'

    pen = T2CharStringPen(upem, None)
    flipped = TransformPen(pen, (scale, 0, 0, -scale, 0, upem))
    for d in paths:
        parse_path(d, flipped)
    logo = pen.getCharString()

    fb = FontBuilder(upem, isTTF=False)
    fb.setupGlyphOrder(['.notdef', 'logo'])
    fb.setupCharacterMap({0xE001: 'logo'})
    family = 'TokenSwap Icons'
    fb.setupCFF(family.replace(' ', ''), {'FullName': family},
                {'.notdef': T2CharStringPen(upem, None).getCharString(), 'logo': logo}, {})
    fb.setupHorizontalMetrics({'.notdef': (upem, 0), 'logo': (upem, 0)})
    fb.setupHorizontalHeader(ascent=upem, descent=0)
    fb.setupNameTable({'familyName': family, 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=upem, sTypoDescender=0, usWinAscent=upem, usWinDescent=0)
    fb.setupPost()
    fb.font.flavor = 'woff'
    fb.save('logo-icon.woff')


if __name__ == '__main__':
    write_svg()
    write_font()
