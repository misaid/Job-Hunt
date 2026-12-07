# Brand

![Job Hunt lockup on light](https://raw.githubusercontent.com/misaid/linkedin-mcp/main/brand/lockup-light.png)

![Job Hunt lockup on dark](https://raw.githubusercontent.com/misaid/linkedin-mcp/main/brand/lockup-dark.png)


A violet squircle holds a cream briefcase. The clasp is an asterisk, and a four-point sun spark sits off the top-right corner.

In the dashboard the name reads J\*b Hunt until you switch off the Profanity & Slur Filter under Settings, Themes. The docs and the art here always use the full name.

Files live in [`brand/`](https://github.com/misaid/linkedin-mcp/tree/main/brand) in the repository.

| File | Use |
| --- | --- |
| `mark.svg` | Primary mark. Default everywhere. |
| `mark-transparent.svg` | Violet briefcase with no tile, for backgrounds you control. |
| `mark-mono-ink.svg`, `mark-mono-white.svg` | One-colour versions for print, stamps, or tinted backgrounds. |
| `wordmark-light.svg`, `wordmark-dark.svg` | Name only, outlined to paths, so no font is needed. Use light on light backgrounds. |
| `lockup-light.svg/.png`, `lockup-dark.svg/.png` | Mark plus name, side by side. |
| `avatar-1024.png` | GitHub or social avatar. |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | App icons. The maskable one keeps the mark inside the 80% safe zone. |

## Colour
Violet `#6C4DFF` to `#5A3BF0` tile, cream `#FFF8EC` bag, sun `#FFB300` spark, coral `#FF5470` for the asterisk. Ink `#1D1A3A` (light) and `#F3F1FF` (dark) for the wordmark.

## Rules
- Leave clear space around the mark equal to the spark's width (about a fifth of the tile).
- Smallest size: 16px for the mark, 96px wide for the lockup.
- Don't recolor the tile, rotate the mark, or put the wordmark on a busy photo.
- Don't swap the asterisk for another glyph. Keep the spark on the top-right.

## Regenerating
`python3 scripts/gen-brand.py` rewrites everything here and the icons in `src/web/brand/`. It needs `fonttools`, `brotli` and `rsvg-convert`.
