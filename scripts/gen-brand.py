#!/usr/bin/env python3
"""Generates brand/*.svg and *.png, plus the icons the dashboard links (src/web/brand).
Needs: fonttools, brotli (pip), rsvg-convert. Run: python3 scripts/gen-brand.py"""
import os, subprocess, io
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRAND = os.path.join(ROOT, 'brand')
WEB = os.path.join(ROOT, 'src/web/brand')
FONT = os.path.join(ROOT, 'src/web/fonts/space-grotesk-latin-wght-normal.woff2')
VIOLET, VIOLET2, INK = '#6C4DFF', '#5A3BF0', '#1D1A3A'
CREAM, SUN, CORAL = '#FFF8EC', '#FFB300', '#FF5470'
# The brand art and docs say "Job Hunt". The dashboard's own icons keep the app's default, filtered name and its neutral tile.
NAME, WEB_NAME = 'Job Hunt', 'J*b Hunt'
VIOLET_STOPS, NEUTRAL_STOPS = ('#7A5CFF', VIOLET2), ('#3f3f43', '#1a1a1c')

def tile_inner(body=CREAM, clasp=CORAL, handle=CREAM, spark=SUN):
    return f'''<path d="M192 196v-24a24 24 0 0 1 24-24h80a24 24 0 0 1 24 24v24" fill="none" stroke="{handle}" stroke-width="28" stroke-linecap="round"/>
  <rect x="96" y="196" width="320" height="208" rx="36" fill="{body}"/>
  <g stroke="{clasp}" stroke-width="22" stroke-linecap="round"><path d="M256 242v96"/><path d="M214 266l84 48"/><path d="M298 266l-84 48"/></g>
  <path d="M400 62q4 46 50 50-46 4-50 50-4-46-50-50 46-4 50-50z" fill="{spark}"/>'''

def mark(tile=True, mono=None, stops=VIOLET_STOPS, name=NAME):
    if mono:
        return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="{name}"><rect width="512" height="512" rx="116" fill="{mono[0]}"/>
  {tile_inner(body=mono[1], clasp=mono[0], handle=mono[1], spark=mono[1])}</svg>'''
    bg = f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{stops[0]}"/><stop offset="1" stop-color="{stops[1]}"/></linearGradient></defs><rect width="512" height="512" rx="116" fill="url(#g)"/>' if tile else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="{name}">{bg}\n  {tile_inner()}</svg>'

def transparent():
    # No tile: violet briefcase so it sits on any background
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="64 40 400 400" role="img" aria-label="{NAME}">
  <path d="M192 196v-24a24 24 0 0 1 24-24h80a24 24 0 0 1 24 24v24" fill="none" stroke="{VIOLET}" stroke-width="28" stroke-linecap="round"/>
  <rect x="96" y="196" width="320" height="208" rx="36" fill="{VIOLET}"/>
  <g stroke="{CREAM}" stroke-width="22" stroke-linecap="round"><path d="M256 242v96"/><path d="M214 266l84 48"/><path d="M298 266l-84 48"/></g>
  <path d="M400 62q4 46 50 50-46 4-50 50-4-46-50-50 46-4 50-50z" fill="{SUN}"/></svg>'''

_font = None
def font():
    global _font
    if _font is None:
        f = TTFont(FONT)
        _font = instantiateVariableFont(f, {'wght': 700})
    return _font

def text_path(s, size, x, y, fills):
    f = font(); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm
    sc = size / upm; out = []; cx = x
    for ch in s:
        g = cmap[ord(ch)]
        pen = SVGPathPen(gs)
        gs[g].draw(TransformPen(pen, (sc, 0, 0, -sc, cx, y)))
        out.append((ch, pen.getCommands(), fills.get(ch)))
        cx += gs[g].width * sc
    return out, cx - x

def wordmark(ink, pad=8):
    size = 160; paths, w = text_path(NAME, size, pad, 128 + pad, {})
    body = ''.join(f'<path d="{d}" fill="{c or ink}"/>' for _, d, c in paths if d)
    return w + pad * 2, 200 + pad, body

def wordmark_svg(ink):
    w, h, body = wordmark(ink)
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h}" role="img" aria-label="{NAME}">{body}</svg>'

def lockup(ink, bg=None):
    w, h, body = wordmark(ink); s = 176
    full_w = s + 36 + w * 0.7
    inner = mark().replace('<svg ', '<svg x="0" y="12" width="176" height="176" ').replace('id="g"', 'id="g2"').replace('url(#g)', 'url(#g2)')
    rect = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 0 {full_w+40:.0f} 200" role="img" aria-label="{NAME}">{rect}{inner}<g transform="translate({s+28} 38) scale(0.7)">{body}</g></svg>'

def write(path, s):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write(s)

def png(svg, out, size, bg=None, height=None):
    args = ['rsvg-convert', '-w', str(size)] + (['-h', str(height)] if height else []) + (['-b', bg] if bg else []) + [svg, '-o', out]
    subprocess.run(args, check=True)

for d, name, s in [
    (BRAND, 'mark.svg', mark()),
    (BRAND, 'mark-mono-ink.svg', mark(mono=(INK, CREAM))),
    (BRAND, 'mark-mono-white.svg', mark(mono=('#FFFFFF', VIOLET2))),
    (BRAND, 'mark-transparent.svg', transparent()),
    (BRAND, 'wordmark-light.svg', wordmark_svg(INK)),
    (BRAND, 'wordmark-dark.svg', wordmark_svg('#F3F1FF')),
    (BRAND, 'lockup-light.svg', lockup(INK)),
    (BRAND, 'lockup-dark.svg', lockup('#F3F1FF')),
    (WEB, 'favicon.svg', mark(stops=NEUTRAL_STOPS, name=WEB_NAME)),
]:
    write(os.path.join(d, name), s)

# README banner: the light lockup centred on a soft panel
lk = lockup(INK).replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox=', '<svg x="{X}" y="65" width="{W}" height="190" viewBox=', 1)
vb_w = float(lockup(INK).split('viewBox="-20 0 ')[1].split(' ')[0]); bw = 190 * vb_w / 200
lk = lk.replace('{X}', f'{(1280 - bw) / 2:.0f}').replace('{W}', f'{bw:.0f}')
write(os.path.join(ROOT, 'docs/images/banner.svg'), f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 320" role="img" aria-label="{NAME}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6F6FA"/><stop offset="1" stop-color="#ECE7FF"/></linearGradient></defs>
<rect width="1280" height="320" rx="24" fill="url(#bg)"/>
{lk}</svg>''')

# PNGs
m = os.path.join(BRAND, 'mark.svg')
png(m, os.path.join(BRAND, 'avatar-1024.png'), 1024)
png(m, os.path.join(BRAND, 'icon-512.png'), 512)
png(m, os.path.join(BRAND, 'icon-192.png'), 192)
png(os.path.join(BRAND, 'lockup-light.svg'), os.path.join(BRAND, 'lockup-light.png'), 1600, bg='#F6F6FA')
png(os.path.join(BRAND, 'lockup-dark.svg'), os.path.join(BRAND, 'lockup-dark.png'), 1600, bg='#14122B')
# maskable: full-bleed violet with the mark inside the 80% safe zone
mask = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7A5CFF"/><stop offset="1" stop-color="{VIOLET2}"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><g transform="translate(51 51) scale(0.8)">{tile_inner()}</g></svg>'''
write(os.path.join(BRAND, 'icon-maskable-512.svg'), mask)
png(os.path.join(BRAND, 'icon-maskable-512.svg'), os.path.join(BRAND, 'icon-maskable-512.png'), 512)
wm = os.path.join(WEB, 'favicon.svg')
png(wm, os.path.join(WEB, 'favicon-32.png'), 32)
png(wm, os.path.join(WEB, 'favicon-16.png'), 16)
png(wm, os.path.join(WEB, 'apple-touch-icon.png'), 180)
print('ok')
