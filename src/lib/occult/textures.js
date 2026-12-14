// 🕯️ Candlelit table: procedural canvas textures (no image assets).
//
// Everything is drawn on 2D canvases at load: the table's planks, parchment, the
// cards' faces and backs (with a sigil generated from each card's text), engraved
// brass, burnt lettering, leather book covers, wax seals' reliefs. Text uses the
// theme's printed faces (IM Fell English), read from the CSS variables next/font sets.

import { CanvasTexture, ClampToEdgeWrapping, RepeatWrapping, SRGBColorSpace } from 'three'

// ─── Utilities ────────────────────────────────────────────────────────────────

export const seeded = (seed) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const hashString = (text) => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const canvas2d = (width, height) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return [canvas, canvas.getContext('2d')]
}

const toTexture = (canvas, { repeat = false, color = true, anisotropy = 4 } = {}) => {
  const texture = new CanvasTexture(canvas)
  if (color) texture.colorSpace = SRGBColorSpace
  texture.wrapS = texture.wrapT = repeat ? RepeatWrapping : ClampToEdgeWrapping
  texture.anisotropy = anisotropy
  return texture
}

// The theme's faces (next/font puts their generated family names in these variables)
export const themeFonts = () => {
  const style = getComputedStyle(document.body)
  const serif = style.getPropertyValue('--font-occult').trim() || 'Georgia, serif'
  const caps = style.getPropertyValue('--font-occult-caps').trim() || serif
  const display = style.getPropertyValue('--font-occult-display').trim() || caps
  return { serif, caps, display }
}

// Waits for the faces themselves: only each list's first family (its "Fallback" face
// is a local() alias that fails to load, and would reject the whole load early)
export const loadThemeFonts = async (fonts) => {
  const first = (family) => family.split(',')[0].trim()
  await Promise.allSettled([
    document.fonts.load(`40px ${first(fonts.serif)}`),
    document.fonts.load(`italic 40px ${first(fonts.serif)}`),
    document.fonts.load(`40px ${first(fonts.caps)}`),
    document.fonts.load(`40px ${first(fonts.display)}`),
  ])
}

// Greedy word wrap; the last allowed line ends with an ellipsis if text remains
const wrap = (ctx, text, maxWidth, maxLines = Infinity) => {
  const words = String(text ?? '').split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next
      continue
    }
    lines.push(line)
    line = words[i]
    if (lines.length === maxLines) {
      let last = lines[maxLines - 1]
      while (last.length && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
      lines[maxLines - 1] = `${last.trimEnd()}…`
      return lines
    }
  }
  if (line) lines.push(line)
  return lines
}

// Largest font size (from max down) at which the text fits in maxLines
const fitFont = (ctx, text, font, maxSize, minSize, maxWidth, maxLines) => {
  for (let size = maxSize; size > minSize; size -= 2) {
    ctx.font = font(size)
    const lines = wrap(ctx, text, maxWidth, 99)
    // (a single word wider than the box is still one line: check the widths too)
    if (lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= maxWidth)) return { size, lines }
  }
  ctx.font = font(minSize)
  return { size: minSize, lines: wrap(ctx, text, maxWidth, maxLines) }
}

const drawLines = (ctx, lines, x, y, lineHeight) => {
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight))
  return y + lines.length * lineHeight
}

// fitFont, also trying to break compound words ("Aestima-Immo") after their hyphen
// or slash: keeps whichever gives the bigger lettering
const fitBest = (ctx, text, font, maxSize, minSize, maxWidth, maxLines) => {
  const plain = fitFont(ctx, text, font, maxSize, minSize, maxWidth, maxLines)
  const broken = String(text ?? '').replace(/(\S)([-/])(?=\S)/g, '$1$2 ')
  if (broken === text) return plain
  const split = fitFont(ctx, broken, font, maxSize, minSize, maxWidth, maxLines)
  return split.size > plain.size ? split : plain
}

// Heavier lettering for the faces seen from afar (the world is rendered at low
// resolution: thin serif strokes would break up). Same colour stroke round the fill.
const drawBold = (ctx, lines, x, y, lineHeight, weight) => {
  ctx.save()
  ctx.lineWidth = weight
  ctx.lineJoin = 'round'
  ctx.strokeStyle = ctx.fillStyle
  lines.forEach((line, i) => {
    ctx.strokeText(line, x, y + i * lineHeight)
    ctx.fillText(line, x, y + i * lineHeight)
  })
  ctx.restore()
  return y + lines.length * lineHeight
}

// "Janvier 2024 - Septembre 2025 (1,5 an)" -> "2024 – 2025"; current positions end on the label
export const yearsOf = (period, current, currentLabel) => {
  const years = String(period ?? '').match(/\b(19|20)\d{2}\b/g) ?? []
  if (!years.length) return String(period ?? '')
  const first = years[0]
  const last = current ? currentLabel : years[years.length - 1]
  return first === last ? first : `${first} – ${last}`
}

// Speckles, blotches and darkened edges: aged paper (or card stock)
const age = (ctx, w, h, rng, { blotches = 14, edge = 0.45, ink = '60, 38, 18' } = {}) => {
  for (let i = 0; i < blotches; i++) {
    const x = rng() * w
    const y = rng() * h
    const r = (0.05 + rng() * 0.25) * Math.max(w, h)
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(${ink}, ${0.04 + rng() * 0.07})`)
    g.addColorStop(1, `rgba(${ink}, 0)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
  // a coffee ring now and then
  if (rng() < 0.45) {
    ctx.strokeStyle = `rgba(${ink}, 0.12)`
    ctx.lineWidth = 2 + rng() * 3
    ctx.beginPath()
    ctx.arc(rng() * w, rng() * h, (0.1 + rng() * 0.12) * w, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < (w * h) / 180; i++) {
    ctx.fillStyle = `rgba(${ink}, ${rng() * 0.08})`
    ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2)
  }
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75)
  v.addColorStop(0, `rgba(${ink}, 0)`)
  v.addColorStop(1, `rgba(${ink}, ${edge})`)
  ctx.fillStyle = v
  ctx.fillRect(0, 0, w, h)
}

const parchmentBase = (ctx, w, h, rng, base = '#e6d6b4') => {
  ctx.fillStyle = base
  ctx.fillRect(0, 0, w, h)
  age(ctx, w, h, rng)
}

// A sigil generated from a seed: rings, a star polygon, ticks and small circles
export const drawSigil = (ctx, cx, cy, r, seed, color, width = 3) => {
  const rng = seeded(seed)
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
  if (rng() < 0.7) {
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2)
    ctx.stroke()
  }
  const n = 3 + Math.floor(rng() * 5)
  const step = n > 4 && rng() < 0.6 ? 2 : 1
  const rot = rng() * Math.PI * 2
  const inner = r * (0.7 + rng() * 0.12)
  const point = (i) => [cx + Math.cos(rot + (i * Math.PI * 2) / n) * inner, cy + Math.sin(rot + (i * Math.PI * 2) / n) * inner]
  ctx.beginPath()
  for (let i = 0; i <= n; i++) {
    const [x, y] = point((i * step) % n)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()
  for (let i = 0; i < n; i++) {
    const [x, y] = point(i)
    ctx.beginPath()
    ctx.arc(x, y, width * (1.2 + rng() * 1.5), 0, Math.PI * 2)
    if (rng() < 0.5) ctx.fill()
    else ctx.stroke()
  }
  // ticks around the ring
  const ticks = 6 + Math.floor(rng() * 10)
  for (let i = 0; i < ticks; i++) {
    const a = rng() * Math.PI * 2
    const l = r * (0.08 + rng() * 0.1)
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
    ctx.lineTo(cx + Math.cos(a) * (r + l), cy + Math.sin(a) * (r + l))
    ctx.stroke()
  }
  // a centre mark
  ctx.beginPath()
  if (rng() < 0.5) ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2)
  else {
    ctx.moveTo(cx - r * 0.18, cy)
    ctx.lineTo(cx + r * 0.18, cy)
    ctx.moveTo(cx, cy - r * 0.25)
    ctx.lineTo(cx, cy + r * 0.25)
  }
  ctx.stroke()
  ctx.restore()
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX']
export const roman = (n) => ROMAN[n - 1] ?? String(n)

// ─── Table ────────────────────────────────────────────────────────────────────

// Dark planks running along the table; also used as the bump map
export const woodTexture = (size = 1024) => {
  const [canvas, ctx] = canvas2d(size, size)
  const rng = seeded(7)
  const planks = 4
  const pw = size / planks
  for (let p = 0; p < planks; p++) {
    const tone = 28 + rng() * 14
    ctx.fillStyle = `rgb(${tone + 22}, ${tone + 8}, ${tone - 6})`
    ctx.fillRect(p * pw, 0, pw, size)
    // grain: long wavy lines along the plank
    for (let i = 0; i < 90; i++) {
      const x0 = p * pw + rng() * pw
      const dark = rng() < 0.6
      ctx.strokeStyle = dark ? `rgba(10, 4, 0, ${0.15 + rng() * 0.25})` : `rgba(120, 80, 45, ${0.06 + rng() * 0.1})`
      ctx.lineWidth = 0.6 + rng() * 2.2
      ctx.beginPath()
      const amp = 2 + rng() * 6
      const freq = 0.004 + rng() * 0.01
      const phase = rng() * 10
      for (let y = 0; y <= size; y += 16) {
        const x = x0 + Math.sin(y * freq + phase) * amp
        if (y === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    // a knot
    if (rng() < 0.7) {
      const kx = p * pw + pw * (0.25 + rng() * 0.5)
      const ky = rng() * size
      for (let r = 26; r > 2; r -= 4) {
        ctx.strokeStyle = `rgba(8, 3, 0, ${0.18 + (26 - r) / 60})`
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.ellipse(kx, ky, r * 0.55, r * 1.6, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    // gap between planks
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)'
    ctx.fillRect(p * pw, 0, 3, size)
  }
  // scratches and carved marks
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = `rgba(160, 120, 80, ${0.05 + rng() * 0.1})`
    ctx.lineWidth = 0.5 + rng()
    const x = rng() * size
    const y = rng() * size
    const a = rng() * Math.PI
    const l = 10 + rng() * 60
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l)
    ctx.stroke()
  }
  // wax drops
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = `rgba(225, 210, 180, ${0.25 + rng() * 0.3})`
    ctx.beginPath()
    ctx.arc(rng() * size, rng() * size, 2 + rng() * 6, 0, Math.PI * 2)
    ctx.fill()
  }
  return toTexture(canvas, { repeat: true, anisotropy: 8 })
}

// Lettering burnt into the wood: dark, with a scorched halo (transparent canvas)
export const burntText = (text, fonts, { width = 1024, height = 200 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const { size, lines } = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 150, 40, width * 0.92, 1)
  ctx.font = `${size}px ${fonts.caps}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const x = width / 2
  const y = height / 2
  // charred wood round the letters
  ctx.shadowColor = 'rgba(10, 3, 0, 0.95)'
  ctx.shadowBlur = 22
  ctx.fillStyle = 'rgba(10, 3, 0, 0.8)'
  ctx.fillText(lines[0], x, y)
  ctx.shadowBlur = 0
  ctx.lineWidth = Math.max(3, size * 0.07)
  ctx.strokeStyle = 'rgba(8, 2, 0, 0.95)'
  ctx.strokeText(lines[0], x, y)
  // embers still glowing in the strokes (the decal uses this texture as its emissive map)
  const glow = ctx.createLinearGradient(0, y - size / 2, 0, y + size / 2)
  glow.addColorStop(0, '#ffd27a')
  glow.addColorStop(0.55, '#ff8a2a')
  glow.addColorStop(1, '#c8380c')
  ctx.fillStyle = glow
  ctx.fillText(lines[0], x, y)
  // ash flecks break the glow up
  ctx.globalCompositeOperation = 'source-atop'
  const rng = seeded(hashString(text))
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(20, 6, 0, ${0.25 + rng() * 0.6})`
    ctx.fillRect(rng() * width, rng() * height, 1 + rng() * 3, 1 + rng() * 3)
  }
  return toTexture(canvas)
}

// ─── Cards ────────────────────────────────────────────────────────────────────

const frame = (ctx, w, h, color, inset = 22) => {
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2)
  ctx.lineWidth = 1.2
  ctx.strokeRect(inset + 9, inset + 9, w - inset * 2 - 18, h - inset * 2 - 18)
  // corner diamonds
  for (const [x, y] of [[inset, inset], [w - inset, inset], [inset, h - inset], [w - inset, h - inset]]) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(Math.PI / 4)
    ctx.fillStyle = color
    ctx.fillRect(-7, -7, 14, 14)
    ctx.restore()
  }
}

// Worn, nicked corners: paint them with the "table" colour so the card looks chipped
const chipCorners = (ctx, w, h, rng, color = 'rgba(40, 24, 10, 0.9)') => {
  ctx.fillStyle = color
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    if (rng() < 0.55) continue
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + (x ? -1 : 1) * (8 + rng() * 14), y)
    ctx.lineTo(x, y + (y ? -1 : 1) * (8 + rng() * 14))
    ctx.fill()
  }
}

// ─── Faces seen from afar: flat colour, heavy black ink ───────────────────────
// The world is rendered at low resolution: what is read there must be big, black and
// thick on a flat ground (no stains under the letters, no small text).
const INK = '#140a04'

const flatGround = (ctx, w, h, rng, color) => {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, w, h)
  // faint fibres and darker edges, kept well below the ink
  for (let i = 0; i < (w * h) / 180; i++) {
    ctx.fillStyle = `rgba(70, 35, 8, ${rng() * 0.07})`
    ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 3, 2 + rng() * 3)
  }
  const edge = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.max(w, h) * 0.75)
  edge.addColorStop(0, 'rgba(60, 25, 5, 0)')
  edge.addColorStop(1, 'rgba(60, 25, 5, 0.3)')
  ctx.fillStyle = edge
  ctx.fillRect(0, 0, w, h)
}

// Lettering in a band, as big as it fits (1-2 lines), centred between top and bottom
const bandText = (ctx, text, font, top, bottom, maxWidth, maxSize, minSize, weight) => {
  const t = fitBest(ctx, text, (z) => `${z}px ${font}`, maxSize, minSize, maxWidth, 2)
  ctx.font = `${t.size}px ${font}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lh = t.size * 0.9
  const y = (top + bottom) / 2 - ((t.lines.length - 1) * lh) / 2 + t.size * 0.04
  drawBold(ctx, t.lines, ctx.canvas.width / 2, y, lh, weight)
  ctx.textBaseline = 'alphabetic'
}

// Card: frame, title band (below the pin), big sigil, footer band
const boldCard = (ctx, width, height, { ground, title, footer, seed, rng, fonts, frame = 12, titleTop = 70 }) => {
  const s = width / 512
  flatGround(ctx, width, height, rng, ground)
  ctx.strokeStyle = INK
  ctx.fillStyle = INK
  ctx.lineWidth = frame * s
  const inset = 8 * s + (frame * s) / 2
  ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2)
  const bandBottom = 250 * s
  const footTop = height - 150 * s
  ctx.lineWidth = 8 * s
  for (const y of [bandBottom, footTop]) {
    ctx.beginPath()
    ctx.moveTo(inset, y)
    ctx.lineTo(width - inset, y)
    ctx.stroke()
  }
  ctx.fillStyle = INK
  bandText(ctx, title.toUpperCase(), fonts.display, titleTop * s, bandBottom, width - 64 * s, 104 * s, 40 * s, 2.5 * s)
  drawSigil(ctx, width / 2, (bandBottom + footTop) / 2, 118 * s, seed, INK, 11 * s)
  if (footer) {
    ctx.fillStyle = INK
    bandText(ctx, footer, fonts.display, footTop, height - inset, width - 64 * s, 80 * s, 36 * s, 2 * s)
  }
  return { bandBottom, footTop }
}

// Experience card on the table: the place, a sigil, the years (the pin sits above the
// title band)
export const experienceRest = (item, index, fonts, { width = 512, height = 742, currentLabel = '' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(item.place + item.title)
  boldCard(ctx, width, height, {
    ground: '#dc9858',
    title: item.place,
    footer: yearsOf(item.period, item.current, currentLabel),
    seed,
    rng: seeded(seed),
    fonts,
  })
  return toTexture(canvas, { anisotropy: 8 })
}

// Experience card, close up: parchment face, sigil, place, role, period, summary, numeral
export const experienceDetail = (item, index, fonts, { width = 640, height = 928, currentLabel = '' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(item.place + item.title)
  const rng = seeded(seed)
  parchmentBase(ctx, width, height, rng, '#e7d8b6')
  const ink = '#2a1a0e'
  const red = '#7a1712'
  frame(ctx, width, height, ink)
  const s = width / 640

  ctx.textAlign = 'center'
  ctx.fillStyle = ink
  ctx.font = `${30 * s}px ${fonts.caps}`
  // numeral at the foot of the card: the pin (and the red thread) take the top
  ctx.fillText(roman(index + 1), width / 2, height - 52 * s)

  drawSigil(ctx, width / 2, 220 * s, 92 * s, seed, red, 3.2 * s)

  const maxW = width - 110 * s
  const place = fitFont(ctx, item.place, (z) => `${z * s}px ${fonts.caps}`, 64, 34, maxW, 2)
  ctx.font = `${place.size * s}px ${fonts.caps}`
  let y = drawLines(ctx, place.lines, width / 2, 384 * s, place.size * s * 1.02)

  ctx.font = `italic ${30 * s}px ${fonts.serif}`
  y = drawLines(ctx, wrap(ctx, item.title, maxW, 2), width / 2, y + 12 * s, 34 * s)

  ctx.font = `${22 * s}px ${fonts.caps}`
  ctx.fillStyle = '#5a3a22'
  y = drawLines(ctx, [item.period ?? ''], width / 2, y + 10 * s, 28 * s)

  // ornament
  ctx.strokeStyle = ink
  ctx.lineWidth = 1.5 * s
  ctx.beginPath()
  ctx.moveTo(width / 2 - 90 * s, y + 4 * s)
  ctx.lineTo(width / 2 + 90 * s, y + 4 * s)
  ctx.stroke()

  ctx.fillStyle = ink
  ctx.font = `${24 * s}px ${fonts.serif}`
  const room = Math.max(1, Math.floor((height - 105 * s - (y + 40 * s)) / (29 * s)))
  drawLines(ctx, wrap(ctx, item.summary, maxW - 10 * s, room), width / 2, y + 40 * s, 29 * s)

  if (item.current) {
    // red wax mark in the corner
    ctx.fillStyle = red
    ctx.beginPath()
    ctx.arc(width - 78 * s, 82 * s, 34 * s, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e7d8b6'
    ctx.font = `${17 * s}px ${fonts.caps}`
    ctx.fillText(currentLabel, width - 78 * s, 88 * s)
  }
  chipCorners(ctx, width, height, rng)
  return toTexture(canvas)
}

const projectBase = (ctx, width, height, rng) => {
  // black border band, ivory centre, gilt hairlines
  ctx.fillStyle = '#15100c'
  ctx.fillRect(0, 0, width, height)
  const b = width * 0.07
  ctx.fillStyle = '#ece0c4'
  ctx.fillRect(b, b, width - b * 2, height - b * 2)
  age(ctx, width, height, rng, { edge: 0.35, blotches: 6 })
  ctx.strokeStyle = '#b88a3e'
  ctx.lineWidth = Math.max(2, width * 0.006)
  ctx.strokeRect(b * 0.5, b * 0.5, width - b, height - b)
  ctx.strokeRect(b + 8, b + 8, width - b * 2 - 16, height - b * 2 - 16)
  return b
}

const stamp = (ctx, text, x, y, size, font) => {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(0.3)
  ctx.strokeStyle = '#a3221a'
  ctx.fillStyle = '#a3221a'
  ctx.lineWidth = size * 0.12
  ctx.font = `${size}px ${font}`
  const w = ctx.measureText(text).width + size
  ctx.fillRect(-w / 2, -size * 0.85, w, size * 1.3)
  ctx.strokeStyle = INK
  ctx.lineWidth = size * 0.08
  ctx.strokeRect(-w / 2, -size * 0.85, w, size * 1.3)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#f6e7c0'
  drawBold(ctx, [text], 0, size * 0.12, 0, size * 0.03)
  ctx.restore()
}

// Project card on the table: bone ground in a heavy black frame, the name, a sigil,
// the card's number; a red stamp on the new ones
export const projectRest = (item, index, fonts, { width = 512, height = 742, newLabel = '' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(item.title)
  const s = width / 512
  const { bandBottom } = boldCard(ctx, width, height, {
    ground: '#ead6a6',
    title: item.title,
    footer: roman(index + 1),
    seed,
    rng: seeded(seed),
    fonts,
    frame: 26,
    titleTop: 30,
  })
  if (item.isNew) stamp(ctx, newLabel.toUpperCase(), width / 2, bandBottom + 150 * s, 70 * s, fonts.display)
  return toTexture(canvas, { anisotropy: 8 })
}

// Project card, close up: name, description
export const projectDetail = (item, index, fonts, { width = 640, height = 928, newLabel = '' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(item.title)
  const rng = seeded(seed)
  const b = projectBase(ctx, width, height, rng)
  const s = width / 640
  ctx.textAlign = 'center'
  drawSigil(ctx, width / 2, 200 * s, 92 * s, seed, '#15100c', 3.2 * s)
  ctx.fillStyle = '#15100c'
  const maxW = width - b * 2 - 60 * s
  const title = fitFont(ctx, item.title, (z) => `${z * s}px ${fonts.caps}`, 70, 34, maxW, 2)
  ctx.font = `${title.size * s}px ${fonts.caps}`
  let y = drawLines(ctx, title.lines, width / 2, 380 * s, title.size * s * 1.02)
  ctx.strokeStyle = '#8a6a30'
  ctx.lineWidth = 1.5 * s
  ctx.beginPath()
  ctx.moveTo(width / 2 - 90 * s, y + 4 * s)
  ctx.lineTo(width / 2 + 90 * s, y + 4 * s)
  ctx.stroke()
  ctx.fillStyle = '#24160b'
  ctx.font = `${28 * s}px ${fonts.serif}`
  const room = Math.max(1, Math.floor((height - b - 70 * s - (y + 44 * s)) / (34 * s)))
  drawLines(ctx, wrap(ctx, item.description, maxW, room), width / 2, y + 44 * s, 34 * s)
  if (item.isNew) stamp(ctx, newLabel, width - 150 * s, 120 * s, 34 * s, fonts.caps)
  chipCorners(ctx, width, height, rng, 'rgba(60, 40, 20, 0.9)')
  return toTexture(canvas, { anisotropy: 8 })
}

// Shared card backs (one per deck)
export const cardBack = (seed, { width = 320, height = 464, base = '#3a0d0b', line = '#b88a3e' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(seed)
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)
  // diamond lattice
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)'
  ctx.lineWidth = 2
  for (let i = -height; i < width + height; i += 26) {
    ctx.beginPath()
    ctx.moveTo(i, 0)
    ctx.lineTo(i + height, height)
    ctx.moveTo(i, height)
    ctx.lineTo(i + height, 0)
    ctx.stroke()
  }
  age(ctx, width, height, rng, { ink: '0, 0, 0', edge: 0.55, blotches: 6 })
  frame(ctx, width, height, line, 14)
  drawSigil(ctx, width / 2, height / 2, width * 0.28, seed, line, 2.5)
  return toTexture(canvas)
}

// ─── Hero pieces ──────────────────────────────────────────────────────────────

// Brass plate with the name engraved (colour map; the same drawing serves as bump)
export const brassPlate = (text, fonts, { width = 1024, height = 220 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const g = ctx.createLinearGradient(0, 0, width, height)
  g.addColorStop(0, '#c9a25f')
  g.addColorStop(0.5, '#a57e3e')
  g.addColorStop(1, '#c3984f')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, width, height)
  const rng = seeded(3)
  // brushed lines and tarnish
  for (let i = 0; i < 400; i++) {
    ctx.strokeStyle = `rgba(${rng() < 0.5 ? '255,235,200' : '60,40,10'}, ${rng() * 0.08})`
    ctx.beginPath()
    const y = rng() * height
    ctx.moveTo(0, y)
    ctx.lineTo(width, y + (rng() - 0.5) * 4)
    ctx.stroke()
  }
  age(ctx, width, height, rng, { ink: '40, 30, 5', edge: 0.5, blotches: 10 })
  ctx.strokeStyle = 'rgba(50, 30, 5, 0.8)'
  ctx.lineWidth = 4
  ctx.strokeRect(14, 14, width - 28, height - 28)
  const { size, lines } = fitFont(ctx, text.toUpperCase(), (s) => `${s}px ${fonts.display}`, 150, 40, width * 0.84, 1)
  ctx.font = `${size}px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(255, 240, 210, 0.45)'
  ctx.fillText(lines[0], width / 2 + 3, height / 2 + 5)
  ctx.fillStyle = INK
  drawBold(ctx, lines, width / 2, height / 2 + 2, 0, 3)
  // screws
  for (const x of [40, width - 40]) {
    ctx.fillStyle = '#5b4118'
    ctx.beginPath()
    ctx.arc(x, height / 2, 11, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#d8b878'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x - 8, height / 2 - 4)
    ctx.lineTo(x + 8, height / 2 + 4)
    ctx.stroke()
  }
  return toTexture(canvas)
}

// Parchment note: tagline and availability, hand-inked
export const parchmentNote = (title, body, fonts, { width = 1024, height = 470 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(hashString(title))
  flatGround(ctx, width, height, rng, '#e8d4a6')
  ctx.strokeStyle = INK
  ctx.lineWidth = 6
  ctx.strokeRect(22, 22, width - 44, height - 44)
  ctx.fillStyle = INK
  ctx.textAlign = 'left'
  const t = fitFont(ctx, title.toUpperCase(), (s) => `${s}px ${fonts.display}`, 84, 40, width - 110, 2)
  ctx.font = `${t.size}px ${fonts.display}`
  const y = drawBold(ctx, t.lines, 55, 50 + t.size * 0.8, t.size * 0.95, 2.4)
  // the body as big as the room left under the title allows (up to 4 lines)
  ctx.fillStyle = '#3a0c04'
  // (y is where a next title line would sit: the body's first baseline goes just under)
  const room = height - 36 - (y + 4)
  let b = null
  for (let size = 64; size >= 34; size -= 2) {
    ctx.font = `${size}px ${fonts.display}`
    const lines = wrap(ctx, body, width - 110, 99)
    b = { size, lines }
    if (lines.length <= 4 && ((lines.length - 1) * 1.04 + 0.25) * size <= room) break
  }
  ctx.font = `${b.size}px ${fonts.display}`
  drawBold(ctx, b.lines.slice(0, 4), 55, y + 4, b.size * 1.04, 2.2)
  return toTexture(canvas, { anisotropy: 8 })
}

// Small paper label (under a wax seal, on a token…)
export const label = (text, fonts, { width = 512, height = 168, base = '#e2d2ae' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(hashString(text))
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)
  age(ctx, width, height, rng, { edge: 0.4, blotches: 5 })
  const { size, lines } = fitBest(ctx, text.toUpperCase(), (s) => `${s}px ${fonts.display}`, 92, 24, width - 36, 2)
  ctx.font = `${size}px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  const lh = size * 0.92
  drawBold(ctx, lines, width / 2, height / 2 + 2 - ((lines.length - 1) * lh) / 2, lh, 1.8)
  return toTexture(canvas)
}

// Wax seal relief: an envelope or an hourglass, embossed (used as colour and bump)
export const sealRelief = (symbol, { size = 256 } = {}) => {
  const [canvas, ctx] = canvas2d(size, size)
  ctx.fillStyle = '#7d7d7d'
  ctx.fillRect(0, 0, size, size)
  const c = size / 2
  ctx.strokeStyle = '#ffffff'
  ctx.fillStyle = '#ffffff'
  ctx.lineWidth = size * 0.03
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.arc(c, c, size * 0.36, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  if (symbol === 'mail') {
    ctx.strokeRect(c - size * 0.18, c - size * 0.12, size * 0.36, size * 0.24)
    ctx.moveTo(c - size * 0.18, c - size * 0.12)
    ctx.lineTo(c, c + size * 0.02)
    ctx.lineTo(c + size * 0.18, c - size * 0.12)
  } else {
    // hourglass
    ctx.moveTo(c - size * 0.13, c - size * 0.18)
    ctx.lineTo(c + size * 0.13, c - size * 0.18)
    ctx.lineTo(c - size * 0.13, c + size * 0.18)
    ctx.lineTo(c + size * 0.13, c + size * 0.18)
    ctx.closePath()
  }
  ctx.stroke()
  // dotted rim
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2
    ctx.beginPath()
    ctx.arc(c + Math.cos(a) * size * 0.42, c + Math.sin(a) * size * 0.42, size * 0.012, 0, Math.PI * 2)
    ctx.fill()
  }
  return toTexture(canvas, { color: false })
}

// Old photograph: the portrait toned sepia, with a worn, darkened border
export const sepiaPhoto = (image, { size = 512, aspect = 1.15 / 1.4 } = {}) => {
  // cropped to the frame's opening (width / height), like object-fit: cover
  const width = Math.round(size * aspect)
  const [canvas, ctx] = canvas2d(width, size)
  const scale = Math.max(width / image.width, size / image.height)
  const w = image.width * scale
  const h = image.height * scale
  ctx.drawImage(image, (width - w) / 2, (size - h) / 2, w, h)
  const data = ctx.getImageData(0, 0, width, size)
  const px = data.data
  for (let i = 0; i < px.length; i += 4) {
    const l = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255
    const c = Math.min(1, Math.max(0, (l - 0.5) * 1.2 + 0.5))
    px[i] = 255 * Math.min(1, c * 1.07 + 0.04)
    px[i + 1] = 255 * Math.min(1, c * 0.92 + 0.02)
    px[i + 2] = 255 * Math.min(1, c * 0.72)
  }
  ctx.putImageData(data, 0, 0)
  age(ctx, width, size, seeded(11), { edge: 0.75, blotches: 6 })
  return toTexture(canvas)
}

// ─── Stack tokens and books ───────────────────────────────────────────────────

const tokenBase = (ctx, size, rng, brass) => {
  ctx.fillStyle = brass ? '#a8803e' : '#7a4c28'
  ctx.fillRect(0, 0, size, size)
  if (!brass) {
    for (let i = 0; i < 30; i++) {
      ctx.strokeStyle = `rgba(30, 14, 4, ${0.1 + rng() * 0.2})`
      ctx.lineWidth = 1 + rng() * 2
      ctx.beginPath()
      ctx.ellipse(size / 2 + (rng() - 0.5) * 30, size * 1.4, size * (0.4 + rng()), size, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  age(ctx, size, size, rng, { edge: 0.45, blotches: 4, ink: '30, 15, 0' })
  ctx.strokeStyle = brass ? 'rgba(60, 40, 10, 0.85)' : 'rgba(239, 220, 175, 0.55)'
  ctx.lineWidth = size * 0.02
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size * 0.44, 0, Math.PI * 2)
  ctx.stroke()
}

// Inlaid lettering: dark on brass, bone on wood
const inlay = (ctx, lines, x, top, lh, brass, weight) => {
  if (!brass) {
    ctx.lineWidth = weight * 2.6
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK
    lines.forEach((line, i) => ctx.strokeText(line, x, top + i * lh))
  }
  ctx.fillStyle = brass ? INK : '#f6e7c0'
  drawBold(ctx, lines, x, top, lh, weight)
}

// Top of a round token on the table: the name, as big as it fits
export const tokenFace = (text, fonts, { size = 256, brass = false } = {}) => {
  const [canvas, ctx] = canvas2d(size, size)
  tokenBase(ctx, size, seeded(hashString(text)), brass)
  const { size: fs, lines } = fitBest(ctx, text, (s) => `${s}px ${fonts.display}`, 92, 28, size * 0.8, 2)
  ctx.font = `${fs}px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lh = fs * 0.9
  inlay(ctx, lines, size / 2, size / 2 - ((lines.length - 1) * lh) / 2, lh, brass, size * 0.012)
  return toTexture(canvas, { anisotropy: 8 })
}

// Token close up: the name, then where it was used
export const tokenDetail = (text, usedLabel, places, fonts, { size = 512, brass = false } = {}) => {
  const [canvas, ctx] = canvas2d(size, size)
  tokenBase(ctx, size, seeded(hashString(text)), brass)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const name = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 92, 36, size * 0.66, 1)
  ctx.font = `${name.size}px ${fonts.caps}`
  const listed = places.length ? places : ['—']
  const placesFont = listed.length > 4 ? 26 : 30
  const block = name.size + 30 + 26 + listed.length * placesFont * 1.15
  let y = size / 2 - block / 2 + name.size / 2
  inlay(ctx, name.lines, size / 2, y, 0, brass, 2)
  y += name.size / 2 + 26
  ctx.fillStyle = brass ? 'rgba(33, 20, 10, 0.8)' : 'rgba(242, 226, 186, 0.75)'
  ctx.font = `italic 24px ${fonts.serif}`
  ctx.fillText(usedLabel, size / 2, y)
  y += 24 + placesFont * 0.7
  ctx.font = `${placesFont}px ${fonts.caps}`
  listed.slice(0, 6).forEach((place, i) => {
    const line = wrap(ctx, place, size * 0.62, 1)
    inlay(ctx, line, size / 2, y + i * placesFont * 1.15, 0, brass, 0.6)
  })
  return toTexture(canvas, { anisotropy: 8 })
}

// ─── Portfolio prints ─────────────────────────────────────────────────────────

// A photographic print with a wide white border and a caption inked below.
// Same layout at both sizes (the print's mesh has this aspect): image above, caption
// zone below. `detail` adds the summary under the title.
export const PRINT_ASPECT = 1.2 // width / height
export const printFace = (image, item, fonts, { width = 768, detail = false } = {}) => {
  const height = Math.round(width / PRINT_ASPECT)
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(hashString(item.title))
  ctx.fillStyle = '#efe6d0'
  ctx.fillRect(0, 0, width, height)
  const m = width * 0.04
  const iw = width - m * 2
  const ih = Math.round(iw * (detail ? 0.6 : 0.42))
  if (image) {
    const scale = Math.max(iw / image.width, ih / image.height)
    const w = image.width * scale
    const h = image.height * scale
    ctx.save()
    ctx.beginPath()
    ctx.rect(m, m, iw, ih)
    ctx.clip()
    ctx.drawImage(image, m + (iw - w) / 2, m, w, h)
    // old print: warm, slightly faded
    ctx.fillStyle = 'rgba(150, 100, 40, 0.18)'
    ctx.fillRect(m, m, iw, ih)
    ctx.restore()
  } else {
    // no picture (blocked or still loading): an engraved plate
    ctx.fillStyle = '#2a1d14'
    ctx.fillRect(m, m, iw, ih)
    drawSigil(ctx, m + iw / 2, m + ih / 2, ih * 0.3, hashString(item.title), '#b88a3e', width * 0.004)
  }
  ctx.strokeStyle = 'rgba(40, 25, 10, 0.5)'
  ctx.lineWidth = 2
  ctx.strokeRect(m, m, iw, ih)
  age(ctx, width, height, rng, { edge: 0.35, blotches: 6 })
  const s = width / 768
  ctx.textAlign = 'center'
  ctx.fillStyle = '#1f1309'
  const capTop = m + ih
  const capH = height - capTop
  if (!detail) {
    // "Moneo Domus - Page d'administration": the project in red, the subject big
    const cut = item.title.indexOf(' - ')
    const project = cut > 0 ? item.title.slice(0, cut) : ''
    const subject = cut > 0 ? item.title.slice(cut + 3) : item.title
    let top = capTop + 18 * s
    if (project) {
      ctx.fillStyle = '#7a120a'
      const p = fitFont(ctx, project.toUpperCase(), (z) => `${z * s}px ${fonts.display}`, 74, 44, iw - 20 * s, 1)
      ctx.font = `${p.size * s}px ${fonts.display}`
      drawBold(ctx, p.lines, width / 2, top + p.size * s * 0.82, 0, 3 * s)
      top += p.size * s * 1.02
    }
    ctx.fillStyle = INK
    const room = height - top - 18 * s
    const font = (z) => `${z * s}px ${fonts.display}`
    let t = fitBest(ctx, subject, font, 108, 44, iw - 16 * s, 2)
    if (t.size < 64) {
      // a long subject: on three lines, if they fit the room and read bigger
      const three = fitBest(ctx, subject, font, Math.floor(room / s / 3 / 0.92), 44, iw - 16 * s, 3)
      if (three.size > t.size) t = three
    }
    ctx.font = font(t.size)
    const lh = t.size * s * 0.92
    const block = lh * t.lines.length
    drawBold(ctx, t.lines, width / 2, top + (room - block) / 2 + t.size * s * 0.78, lh, 3.5 * s)
  } else {
    const t = fitFont(ctx, item.title, (z) => `${z * s}px ${fonts.caps}`, 40, 26, iw, 1)
    ctx.font = `${t.size * s}px ${fonts.caps}`
    let y = drawLines(ctx, t.lines, width / 2, capTop + 52 * s, t.size * s)
    ctx.fillStyle = '#3a2412'
    ctx.font = `italic ${24 * s}px ${fonts.serif}`
    drawLines(ctx, wrap(ctx, item.summary, iw - 30 * s, 3), width / 2, y + 12 * s, 29 * s)
  }
  return toTexture(canvas, { anisotropy: 8 })
}

// ─── CV ───────────────────────────────────────────────────────────────────────

// The CV flowed onto A4 sheets of parchment. Returns, for each sheet, the close-up
// page and a face for the table (its main heading in big letters over the text's
// grey).
const SHEET_W = 1024
const SHEET_H = 1448
export const SHEET_ASPECT = SHEET_W / SHEET_H

export const cvSheets = (cv, labels, fonts, { scale = 1 } = {}) => {
  const k = scale
  const M = 84
  const maxW = SHEET_W - M * 2
  const pages = []
  let ctx = null
  let y = 0
  let section = null
  const ink = '#1f1309'
  const red = '#7a1712'
  const newPage = () => {
    const [canvas, c] = canvas2d(SHEET_W, SHEET_H)
    const rng = seeded(97 + pages.length * 13)
    parchmentBase(c, SHEET_W, SHEET_H, rng, '#ead9b4')
    c.strokeStyle = 'rgba(40, 25, 10, 0.55)'
    c.lineWidth = 2
    c.strokeRect(36, 36, SHEET_W - 72, SHEET_H - 72)
    c.textBaseline = 'alphabetic'
    pages.push({ canvas, heading: section })
    ctx = c
    y = M
    // folio
    c.fillStyle = 'rgba(40, 25, 10, 0.7)'
    c.font = `26px ${fonts.caps}`
    c.textAlign = 'center'
    c.fillText(roman(pages.length), SHEET_W / 2, SHEET_H - 52)
  }
  const room = (h) => {
    if (!ctx || y + h > SHEET_H - M - 30) newPage()
  }
  const text = (content, { font, size, lh = size * 1.3, color = ink, align = 'left', gap = 0, indent = 0 }) => {
    const family = font === 'caps' ? fonts.caps : fonts.serif
    const style = font === 'italic' ? 'italic ' : ''
    ctx.font = `${style}${size}px ${family}`
    const lines = wrap(ctx, content, maxW - indent, 99)
    for (const line of lines) {
      room(lh)
      ctx.font = `${style}${size}px ${family}`
      ctx.fillStyle = color
      ctx.textAlign = align
      ctx.fillText(line, align === 'center' ? SHEET_W / 2 : M + indent, y + size)
      y += lh
    }
    y += gap
  }
  const heading = (title) => {
    room((64 + 90) * k)
    // (the heading opens the sheet: it names it)
    const page = pages[pages.length - 1]
    if (!page.heading || y < M + 40 * k) page.heading = title
    section = title
    y += 18 * k
    ctx.font = `${46 * k}px ${fonts.caps}`
    ctx.fillStyle = red
    ctx.textAlign = 'left'
    ctx.fillText(title, M, y + 46 * k)
    y += 60 * k
    ctx.strokeStyle = 'rgba(122, 23, 18, 0.6)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(M, y)
    ctx.lineTo(SHEET_W - M, y)
    ctx.stroke()
    y += 22 * k
  }
  const bullet = (content) => {
    room(37 * k)
    // the dot goes on the sheet where the item starts (it may run on to the next one)
    const start = y
    const sheet = ctx
    text(content, { font: 'serif', size: 29 * k, lh: 37 * k, indent: 28 * k })
    sheet.fillStyle = red
    sheet.beginPath()
    sheet.arc(M + 9 * k, start + 19 * k, 5 * k, 0, Math.PI * 2)
    sheet.fill()
  }
  // description lines: "- …" are bullets, the others paragraphs
  const description = (lines) => {
    for (const line of lines ?? []) {
      const bulleted = /^\s*[-•]\s+/.test(line)
      if (bulleted) bullet(line.replace(/^\s*[-•]\s+/, ''))
      else text(line, { font: 'serif', size: 29 * k, lh: 37 * k, gap: 4 })
    }
  }

  newPage()
  text(cv.name ?? '', { font: 'caps', size: 74 * k, lh: 84 * k, align: 'center' })
  text(cv.title ?? '', { font: 'italic', size: 38 * k, lh: 46 * k, align: 'center', color: '#3a2412' })
  if (cv.subtitle) text(cv.subtitle, { font: 'serif', size: 30 * k, lh: 40 * k, align: 'center', color: '#3a2412' })
  const contacts = (cv.contact ?? []).map((c) => c.value).filter(Boolean)
  if (contacts.length) text(contacts.join('  ·  '), { font: 'serif', size: 24 * k, lh: 32 * k, align: 'center', color: '#5a3a22', gap: 10 })
  if (cv.about) {
    heading(labels.profile)
    text(cv.about, { font: 'serif', size: 30 * k, lh: 39 * k, gap: 6 })
  }
  if (cv.coreSkills?.length) {
    heading(labels.coreSkills)
    text(cv.coreSkills.join('  ·  '), { font: 'italic', size: 30 * k, lh: 39 * k, gap: 6 })
  }
  if (cv.experience?.length) {
    heading(labels.experience)
    for (const exp of cv.experience) {
      room(140 * k)
      text(exp.place ?? '', { font: 'caps', size: 36 * k, lh: 42 * k })
      text([exp.title, exp.period].filter(Boolean).join(' — '), { font: 'italic', size: 27 * k, lh: 35 * k, color: '#5a3a22', gap: 4 })
      description(exp.description)
      y += 18 * k
    }
  }
  if (cv.education?.length) {
    heading(labels.education)
    for (const edu of cv.education) {
      room(100 * k)
      text(edu.place ?? '', { font: 'caps', size: 32 * k, lh: 38 * k })
      text([edu.title, edu.period].filter(Boolean).join(' — '), { font: 'italic', size: 27 * k, lh: 35 * k, color: '#5a3a22', gap: 4 })
      description(edu.description)
      y += 12 * k
    }
  }
  if (cv.languages?.length) {
    heading(labels.languages)
    text(cv.languages.map((l) => [l.name, l.level].filter(Boolean).join(' — ')).join('  ·  '), { font: 'serif', size: 29 * k, lh: 37 * k, gap: 6 })
  }
  if (cv.activities?.length) {
    heading(labels.activities)
    text(cv.activities.join('  ·  '), { font: 'serif', size: 29 * k, lh: 37 * k })
  }

  return pages.map(({ canvas, heading: title }, index) => ({
    detail: toTexture(canvas, { anisotropy: 8 }),
    rest: sheetRest(canvas, index === 0 ? labels.cv : title ?? labels.cv, index, fonts),
    title: index === 0 ? labels.cv : title ?? labels.cv,
  }))
}

// The sheet as seen on the table: its own text, faded, under a big heading
const sheetRest = (page, title, index, fonts) => {
  const width = 512
  const height = Math.round(width / SHEET_ASPECT)
  const [canvas, ctx] = canvas2d(width, height)
  ctx.drawImage(page, 0, 0, width, height)
  ctx.fillStyle = 'rgba(236, 220, 182, 0.86)'
  ctx.fillRect(0, 0, width, height)
  ctx.textAlign = 'center'
  ctx.fillStyle = INK
  const t = fitBest(ctx, title.toUpperCase(), (z) => `${z}px ${fonts.display}`, 112, 44, width - 60, 2)
  ctx.font = `${t.size}px ${fonts.display}`
  const lh = t.size
  drawBold(ctx, t.lines, width / 2, height * 0.42 - ((t.lines.length - 1) * lh) / 2, lh, 3)
  ctx.fillStyle = '#8a1a12'
  ctx.font = `76px ${fonts.display}`
  drawBold(ctx, [roman(index + 1)], width / 2, height * 0.42 + lh * t.lines.length + 40, 0, 2)
  return toTexture(canvas, { anisotropy: 8 })
}

// ─── Grimoires (the tools) ───────────────────────────────────────────────────

// Inside of a grimoire's cover: marbled endpaper
export const endpaper = (seed, { width = 512, height = 704 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(seed)
  ctx.fillStyle = '#3a1712'
  ctx.fillRect(0, 0, width, height)
  for (let i = 0; i < 160; i++) {
    ctx.strokeStyle = `rgba(${rng() < 0.5 ? '200, 150, 80' : '20, 40, 60'}, ${0.08 + rng() * 0.18})`
    ctx.lineWidth = 1 + rng() * 5
    ctx.beginPath()
    const x0 = rng() * width
    for (let y = 0; y <= height; y += 20) ctx.lineTo(x0 + Math.sin(y * 0.02 + i) * (10 + rng() * 30), y)
    ctx.stroke()
  }
  age(ctx, width, height, rng, { ink: '0, 0, 0', edge: 0.6, blotches: 4 })
  return toTexture(canvas)
}

// First page of a grimoire, under the interface that opens on it
export const blankPage = ({ width = 512, height = 704 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  parchmentBase(ctx, width, height, seeded(5), '#ead9b4')
  return toTexture(canvas)
}

const LEATHERS = ['#4a1410', '#1d2a1c', '#2b1a10', '#1a1f33', '#3b2a12', '#311327']

// Leather book cover: gilt border, sigil and title (book lies flat, cover up)
export const bookCover = (text, index, fonts, { width = 512, height = 704 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(text)
  const rng = seeded(seed)
  ctx.fillStyle = LEATHERS[index % LEATHERS.length]
  ctx.fillRect(0, 0, width, height)
  for (let i = 0; i < 2500; i++) {
    ctx.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,230,200'}, ${rng() * 0.06})`
    ctx.fillRect(rng() * width, rng() * height, 2, 2)
  }
  age(ctx, width, height, rng, { ink: '0, 0, 0', edge: 0.65, blotches: 8 })
  const gold = '#c59a4a'
  frame(ctx, width, height, gold, 26)
  drawSigil(ctx, width / 2, height * 0.36, width * 0.2, seed, gold, 7)
  ctx.textAlign = 'center'
  const t = fitBest(ctx, text.toUpperCase(), (s) => `${s}px ${fonts.display}`, 100, 40, width - 90, 2)
  ctx.font = `${t.size}px ${fonts.display}`
  // gilt lettering, outlined in black so it holds against the dark leather
  ctx.lineWidth = 12
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK
  t.lines.forEach((line, k) => ctx.strokeText(line, width / 2, height * 0.68 + k * t.size * 1.02))
  ctx.fillStyle = '#f7cd6c'
  drawBold(ctx, t.lines, width / 2, height * 0.68, t.size * 1.02, 2.2)
  return toTexture(canvas, { anisotropy: 8 })
}

// Die faces 1–6 (bone)
export const dieFace = (n) => {
  const [canvas, ctx] = canvas2d(128, 128)
  ctx.fillStyle = '#d8ccb0'
  ctx.fillRect(0, 0, 128, 128)
  age(ctx, 128, 128, seeded(n * 31), { edge: 0.5, blotches: 3 })
  const pips = {
    1: [[64, 64]],
    2: [[36, 36], [92, 92]],
    3: [[32, 32], [64, 64], [96, 96]],
    4: [[36, 36], [92, 36], [36, 92], [92, 92]],
    5: [[34, 34], [94, 34], [64, 64], [34, 94], [94, 94]],
    6: [[36, 30], [92, 30], [36, 64], [92, 64], [36, 98], [92, 98]],
  }[n]
  ctx.fillStyle = n === 1 ? '#7a1712' : '#1c120a'
  for (const [x, y] of pips) {
    ctx.beginPath()
    ctx.arc(x, y, n === 1 ? 16 : 10, 0, Math.PI * 2)
    ctx.fill()
  }
  return toTexture(canvas)
}

// A sigil burnt into the wood (transparent canvas)
export const burntSigil = (seed, { size = 512 } = {}) => {
  const [canvas, ctx] = canvas2d(size, size)
  ctx.shadowColor = 'rgba(20, 6, 0, 0.9)'
  ctx.shadowBlur = 14
  drawSigil(ctx, size / 2, size / 2, size * 0.38, seed, 'rgba(8, 3, 0, 0.85)', size * 0.012)
  // a thin line of embers down the middle of the burn (used as the decal's glow)
  ctx.shadowBlur = 0
  drawSigil(ctx, size / 2, size / 2, size * 0.38, seed, 'rgba(190, 70, 20, 0.55)', size * 0.004)
  return toTexture(canvas)
}
