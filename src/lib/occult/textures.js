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
  return { serif, caps }
}

export const loadThemeFonts = async (fonts) => {
  try {
    await Promise.all([
      document.fonts.load(`40px ${fonts.serif}`),
      document.fonts.load(`italic 40px ${fonts.serif}`),
      document.fonts.load(`40px ${fonts.caps}`),
    ])
  } catch {}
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

// Experience card: parchment face, sigil, place, role, period, summary, numeral
export const experienceFace = (item, index, fonts, { width = 640, height = 928, currentLabel = '' } = {}) => {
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

// Project card: black face, bone lettering and a brass-coloured sigil
export const projectFace = (item, index, fonts, { width = 640, height = 928, newLabel = '' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const seed = hashString(item.title)
  const rng = seeded(seed)
  ctx.fillStyle = '#16110d'
  ctx.fillRect(0, 0, width, height)
  age(ctx, width, height, rng, { ink: '0, 0, 0', edge: 0.6, blotches: 8 })
  const bone = '#e4d6b8'
  const gold = '#b88a3e'
  frame(ctx, width, height, gold)
  const s = width / 640

  ctx.textAlign = 'center'
  ctx.fillStyle = gold
  ctx.font = `${30 * s}px ${fonts.caps}`
  ctx.fillText(roman(index + 1), width / 2, 84 * s)
  drawSigil(ctx, width / 2, 250 * s, 110 * s, seed, gold, 3.2 * s)

  const maxW = width - 110 * s
  ctx.fillStyle = bone
  const title = fitFont(ctx, item.title, (z) => `${z * s}px ${fonts.caps}`, 66, 34, maxW, 2)
  ctx.font = `${title.size * s}px ${fonts.caps}`
  let y = drawLines(ctx, title.lines, width / 2, 450 * s, title.size * s * 1.02)

  ctx.font = `italic ${26 * s}px ${fonts.serif}`
  const room = Math.max(1, Math.floor((height - 80 * s - (y + 30 * s)) / (32 * s)))
  drawLines(ctx, wrap(ctx, item.description, maxW - 10 * s, room), width / 2, y + 30 * s, 32 * s)

  if (item.isNew) {
    ctx.save()
    ctx.translate(width - 120 * s, 120 * s)
    ctx.rotate(0.35)
    ctx.strokeStyle = '#b0261c'
    ctx.fillStyle = '#b0261c'
    ctx.lineWidth = 4 * s
    ctx.strokeRect(-92 * s, -30 * s, 184 * s, 60 * s)
    ctx.font = `${30 * s}px ${fonts.caps}`
    ctx.fillText(newLabel, 0, 10 * s)
    ctx.restore()
  }
  chipCorners(ctx, width, height, rng, 'rgba(60, 40, 20, 0.9)')
  return toTexture(canvas)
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
  const { size, lines } = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 130, 40, width * 0.86, 1)
  ctx.font = `${size}px ${fonts.caps}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(255, 240, 210, 0.45)'
  ctx.fillText(lines[0], width / 2 + 2, height / 2 + 4)
  ctx.fillStyle = '#2b1a06'
  ctx.fillText(lines[0], width / 2, height / 2 + 2)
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
export const parchmentNote = (title, body, fonts, { width = 1024, height = 420 } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(hashString(title))
  parchmentBase(ctx, width, height, rng)
  ctx.fillStyle = '#24160b'
  ctx.textAlign = 'left'
  const t = fitFont(ctx, title, (s) => `${s}px ${fonts.caps}`, 56, 30, width - 120, 2)
  ctx.font = `${t.size}px ${fonts.caps}`
  let y = drawLines(ctx, t.lines, 60, 60 + t.size * 0.8, t.size * 1.05)
  ctx.font = `italic 34px ${fonts.serif}`
  drawLines(ctx, wrap(ctx, body, width - 120, 6), 60, y + 26, 40)
  return toTexture(canvas)
}

// Small paper label (under a wax seal, on a token…)
export const label = (text, fonts, { width = 512, height = 128, base = '#e2d2ae', ink = '#24160b' } = {}) => {
  const [canvas, ctx] = canvas2d(width, height)
  const rng = seeded(hashString(text))
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)
  age(ctx, width, height, rng, { edge: 0.4, blotches: 5 })
  const { size, lines } = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 64, 22, width - 40, 1)
  ctx.font = `${size}px ${fonts.caps}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink
  ctx.fillText(lines[0], width / 2, height / 2 + 2)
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

// Top of a round token: wood (or brass) with the name carved in
export const tokenFace = (text, fonts, { size = 256, brass = false } = {}) => {
  const [canvas, ctx] = canvas2d(size, size)
  const rng = seeded(hashString(text))
  ctx.fillStyle = brass ? '#b28a48' : '#6b4526'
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
  age(ctx, size, size, rng, { edge: 0.5, blotches: 4, ink: '30, 15, 0' })
  ctx.strokeStyle = brass ? 'rgba(60, 40, 10, 0.8)' : 'rgba(25, 12, 2, 0.8)'
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2)
  ctx.stroke()
  const { size: fs, lines } = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 54, 18, size * 0.74, 2)
  ctx.font = `${fs}px ${fonts.caps}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const top = size / 2 - ((lines.length - 1) * fs) / 2
  if (brass) {
    ctx.fillStyle = '#2a1904'
  } else {
    // bone inlay: reads by candlelight, a dark groove round it
    ctx.lineWidth = 4
    ctx.strokeStyle = 'rgba(20, 8, 2, 0.9)'
    lines.forEach((line, i) => ctx.strokeText(line, size / 2, top + i * fs))
    ctx.fillStyle = '#efdcaf'
  }
  lines.forEach((line, i) => ctx.fillText(line, size / 2, top + i * fs))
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
  drawSigil(ctx, width / 2, height * 0.36, width * 0.2, seed, gold, 3)
  ctx.fillStyle = gold
  ctx.textAlign = 'center'
  const t = fitFont(ctx, text, (s) => `${s}px ${fonts.caps}`, 70, 30, width - 110, 2)
  ctx.font = `${t.size}px ${fonts.caps}`
  drawLines(ctx, t.lines, width / 2, height * 0.66, t.size * 1.05)
  return toTexture(canvas)
}

// Page edges seen on the book's sides
export const pageEdges = () => {
  const [canvas, ctx] = canvas2d(64, 64)
  ctx.fillStyle = '#d9c9a4'
  ctx.fillRect(0, 0, 64, 64)
  for (let y = 0; y < 64; y += 2) {
    ctx.fillStyle = `rgba(80, 60, 30, ${0.1 + (y % 6 === 0 ? 0.15 : 0)})`
    ctx.fillRect(0, y, 64, 1)
  }
  return toTexture(canvas)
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
