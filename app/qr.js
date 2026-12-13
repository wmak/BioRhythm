// The join QR code as one picture: the game's code written in the middle of the pattern, and the
// link under it, so a photo or screenshot of it carries everything a friend needs (the connection
// page, the table). The QR uses its highest error correction (H, about 30% may be lost), so the
// label covering the middle still scans; the label is kept to about a tenth of the pattern.
import qrcode from '../vendor/qrcode.js'
import {showCode} from './env.js'

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const FONT = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`

// The label in the middle, in whole QR cells: wide enough for the code, an odd size so it sits
// exactly in the centre, at most about 11% of the pattern's cells
export function labelBox(n) {
  let w = Math.round(n * .55) | 1, h = Math.round(n * .2) | 1
  while (w * h > n * n * .11 && w > 9) w -= 2
  const x = (n - w) / 2, y = (n - h) / 2
  return {x, y, w, h}
}

// The centres of a QR code's alignment patterns (the small squares a camera lines the code up by),
// for a code n cells across, as the QR standard places them. None in version 1.
export function alignmentCentres(n) {
  const ver = (n - 17) / 4
  if (ver < 2) return []
  const count = Math.floor(ver / 7) + 2
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2
  const at = [6]
  for (let pos = n - 7; at.length < count; pos -= step) at.splice(1, 0, pos)
  const last = at.length - 1
  // (every pairing, except the three corners the finder patterns take)
  return at.flatMap((r, i) => at.map((c, j) => [r, c, i, j]))
    .filter(([, , i, j]) => !((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)))
    .map(([r, c]) => ({r, c}))
}
// Whether the label would cover any of an alignment pattern (5 by 5 cells round its centre)
export function labelHidesAlignment(n, box = labelBox(n)) {
  return alignmentCentres(n).some(({r, c}) => r + 2 >= box.y && r - 2 < box.y + box.h && c + 2 >= box.x && c - 2 < box.x + box.w)
}

// An SVG in QR cells: the code with a quiet zone of `margin` cells, its label, then the link. A
// longer link makes a larger code (version 7 and up) with an alignment pattern in the middle; the
// label would hide it, and some cameras then can't read the code, so the code is written under
// the picture instead, above the link.
export function joinQrSvg(url, code, {margin = 2} = {}) {
  const qr = qrcode(0, 'H')
  qr.addData(url)
  qr.make()
  const n = qr.getModuleCount()
  const w = n + margin * 2
  const box = labelBox(n)
  const inside = !labelHidesAlignment(n, box)
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (inside && r >= box.y && r < box.y + box.h && c >= box.x && c < box.x + box.w) continue // under the label
    if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`
  }
  const name = showCode(code)
  if (!inside) return belowSvg(d, w, url, name)
  // The code fills the label: sized by the label's height and by a generous guess at its width
  // (bold capitals run about .8 of the size each), then fitted to the label's inside exactly
  // (textLength), so it never runs past the edge whatever the font
  const fit = box.w - 1.8
  const codeSize = Math.min((box.h - 1.4) * .95, fit / (name.length * .8))
  const cx = margin + box.x + box.w / 2, cy = margin + box.y + box.h / 2
  // The link under it, small enough to fit on one line (squeezed if it would still run over)
  const inner = w - margin * 2
  const urlSize = Math.min(1.6, inner / (url.length * .58))
  const squeeze = url.length * .58 * urlSize > inner ? ` textLength="${inner}" lengthAdjust="spacingAndGlyphs"` : ''
  const urlY = w + 1.1
  const h = urlY + 1.4
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h.toFixed(2)}" role="img" aria-label="${esc(`Scan to join ${name}: ${url}`)}">`
    + `<rect width="${w}" height="${h.toFixed(2)}" fill="#fff"/>`
    + `<path d="${d}" fill="#000" shape-rendering="crispEdges"/>`
    + `<rect x="${margin + box.x + .35}" y="${margin + box.y + .35}" width="${box.w - .7}" height="${box.h - .7}" rx=".8" fill="#fff" stroke="#000" stroke-width=".3"/>`
    // (its own text spacing: a page's letter-spacing would otherwise be inherited, and in these
    // QR-cell units even 1px spreads the link past the picture's edges)
    + `<g fill="#000" text-anchor="middle" font-family="${FONT}" style="letter-spacing:0;word-spacing:0">`
    + `<text x="${cx}" y="${cy}" dominant-baseline="central" font-size="${codeSize.toFixed(3)}" font-weight="900" textLength="${fit.toFixed(2)}" lengthAdjust="spacingAndGlyphs">${esc(name)}</text>`
    + `<text x="${w / 2}" y="${urlY}" font-size="${urlSize.toFixed(3)}"${squeeze}>${esc(url)}</text>`
    + `</g></svg>`
}
// The picture with the code under the pattern (nothing covering it), then the link
function belowSvg(d, w, url, name) {
  const inner = w - 4
  const codeSize = Math.min(4, inner / (name.length * .8))
  const codeY = w + codeSize * .85
  const urlSize = Math.min(1.6, inner / (url.length * .58))
  const squeeze = url.length * .58 * urlSize > inner ? ` textLength="${inner}" lengthAdjust="spacingAndGlyphs"` : ''
  const urlY = codeY + 1.1 + urlSize
  const h = urlY + 1.4
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h.toFixed(2)}" role="img" aria-label="${esc(`Scan to join ${name}: ${url}`)}">`
    + `<rect width="${w}" height="${h.toFixed(2)}" fill="#fff"/>`
    + `<path d="${d}" fill="#000" shape-rendering="crispEdges"/>`
    + `<g fill="#000" text-anchor="middle" font-family="${FONT}" style="letter-spacing:0;word-spacing:0">`
    + `<text x="${w / 2}" y="${codeY.toFixed(2)}" font-size="${codeSize.toFixed(3)}" font-weight="900">${esc(name)}</text>`
    + `<text x="${w / 2}" y="${urlY.toFixed(2)}" font-size="${urlSize.toFixed(3)}"${squeeze}>${esc(url)}</text>`
    + `</g></svg>`
}
