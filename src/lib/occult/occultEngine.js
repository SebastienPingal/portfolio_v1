// 🕯️ Candlelit table (three.js, framework-agnostic, loaded on demand).
//
// The home page is a dark wooden table, lit by candles and by a will-o'-the-wisp
// that follows the pointer (a real light, with shadows). Everything on it is an
// object: an old photograph in a frame, an engraved brass plate, a parchment note,
// wax seals (the contact buttons), a deck of cards for the career linked by a red
// thread, a black deck for the projects, carved tokens for the stack, leather books
// to open the other pages. Scrolling slides the camera back along the table, one
// stop per section; hovering lifts an object, clicking brings it to the camera.
//
// Look: the world is rendered at low resolution (≈ 420 px high) and upscaled with
// hard pixels, a warm grade, ordered dithering, grain and a vignette. The object
// being examined is drawn on top at full resolution, so it stays readable.
//
// Modes: 'home' (the whole page) and 'ambient' (behind the other pages: the table,
// a few candles and props, the wisp; no interaction).
//
// Usage: const table = startOccultEngine(canvas, { mode, content, onStops, onInspect, onAction })
//        … table.release() (put back the examined object), table.destroy()

import {
  ACESFilmicToneMapping,
  BoxGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  FogExp2,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

import * as T from './textures'
import * as O from './objects'

import { STOP_SCROLL } from './constants'

// 🎯 Camera
const FOV = 38
const TAN = Math.tan((FOV * Math.PI) / 360)
const PITCH = (55 * Math.PI) / 180
const MIN_DISTANCE = 2.6

// 🎯 Look
const TARGET_HEIGHT = 420     // low-res render height (px), the "pixel" size follows
const IDLE_AFTER = 3000       // ms without input before dropping to 30 fps

// 🎯 Light (physical units: candela with inverse-square falloff)
const THEMES = {
  night: { background: '#060403', fog: 0.07, hemiSky: '#3a3050', hemiGround: '#0a0503', hemi: 0.32, env: 0.12, dawn: 0, candle: 6, wisp: 7 },
  day: { background: '#1a1d23', fog: 0.05, hemiSky: '#a3b4d0', hemiGround: '#2a1c10', hemi: 0.75, env: 0.32, dawn: 2.6, candle: 3, wisp: 5 },
}
const FLAME_COLOR = new Color(1.0, 0.5, 0.16)
const WISP_COLOR = new Color(1.0, 0.68, 0.3)
const CANDLE_LIGHTS = 3

const COMPOSITE_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const COMPOSITE_FRAGMENT = `
uniform sampler2D tScene;
uniform vec2 uRes;
uniform float uTime;
uniform float uDim;
varying vec2 vUv;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 px = floor(vUv * uRes);
  vec3 c = texture2D(tScene, (px + 0.5) / uRes).rgb;
  // a light grazing a surface can overflow the half-float buffer: no black holes
  c = clamp(c, 0.0, 32.0);
  if (c.r != c.r || c.g != c.g || c.b != c.b) c = vec3(32.0, 24.0, 16.0);
  c = aces(c * 1.1);
  c = pow(c, vec3(1.0 / 2.2));
  // warm, slightly crushed grade
  c = mix(c, c * vec3(1.06, 0.96, 0.82), 0.6);
  c = smoothstep(0.02, 1.0, c);
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 1.3;
  c *= uDim;
  c += (hash(px + fract(uTime * 0.37) * 97.0) - 0.5) * 0.05;
  float levels = 24.0;
  c = floor(c * levels + bayer4(px)) / levels;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

const X_AXIS = new Vector3(1, 0, 0)

// Smooth easing between camera stops (dwells on each one)
const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1)
  return t * t * (3 - 2 * t)
}

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = src
  })

export function startOccultEngine(canvas, { mode = 'home', content = null, reduceMotion = false, onFirstFrame, onStops, onInspect, onAction } = {}) {
  const root = document.documentElement
  const home = mode === 'home' && content
  const coarse = window.matchMedia('(pointer: coarse)').matches
  let destroyed = false

  // ─── Renderer and passes ───────────────────────────────────────────────────
  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.shadowMap.autoUpdate = false

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 0.2, 60)
  scene.add(camera)
  scene.fog = new FogExp2('#060403', 0.07)

  const pmrem = new PMREMGenerator(renderer)
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environment = environment

  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter })
  const compositeGeometry = new BufferGeometry()
  compositeGeometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  compositeGeometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
  const composite = new ShaderMaterial({
    vertexShader: COMPOSITE_VERTEX,
    fragmentShader: COMPOSITE_FRAGMENT,
    uniforms: { tScene: { value: target.texture }, uRes: { value: new Vector2(1, 1) }, uTime: { value: 0 }, uDim: { value: 1 } },
    depthTest: false,
    depthWrite: false,
  })
  const compositeScene = new Scene()
  const compositeMesh = new Mesh(compositeGeometry, composite)
  compositeMesh.frustumCulled = false
  compositeScene.add(compositeMesh)
  const compositeCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  // ─── Lights ────────────────────────────────────────────────────────────────
  const hemi = new HemisphereLight()
  const dawn = new DirectionalLight('#c9d6ff', 0)
  dawn.shadow.mapSize.set(1024, 1024)
  Object.assign(dawn.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.5, far: 25 })
  dawn.shadow.bias = -0.0015
  const candleLights = Array.from({ length: CANDLE_LIGHTS }, () => new PointLight('#ff9a48', 0, 7, 2))
  const wispLight = new PointLight('#ffc888', 0, 9, 2)
  wispLight.castShadow = true
  wispLight.shadow.mapSize.set(coarse ? 256 : 512, coarse ? 256 : 512)
  wispLight.shadow.camera.near = 0.05
  wispLight.shadow.camera.far = 9
  wispLight.shadow.bias = -0.004
  for (const light of [hemi, dawn, wispLight, ...candleLights]) {
    light.layers.enableAll()
    scene.add(light)
  }
  scene.add(dawn.target)

  const wisp = O.makeFlame(WISP_COLOR, { size: 0.11, intensity: 1.1, haloSize: 0.75, haloIntensity: 0.5, seed: 9 })
  for (const mesh of wisp.userData.billboards) mesh.layers.enableAll()
  scene.add(wisp)

  // ─── World ─────────────────────────────────────────────────────────────────
  const M = O.makeMaterials()
  const wood = T.woodTexture()
  const table = new Mesh(new BoxGeometry(14, 0.6, 1), new MeshStandardMaterial({ map: wood, bumpMap: wood, bumpScale: 2.5, roughness: 0.78 }))
  table.receiveShadow = true
  scene.add(table)

  const candles = []
  const flames = [wisp]
  const interactives = []
  const decor = []
  let pickables = []
  let stops = []
  let layout = null      // placed by arrange(); rebuilt when the viewport flips wide / narrow
  let built = false

  const addCandle = (seed, height) => {
    const candle = O.makeCandle(M, FLAME_COLOR, { seed, height })
    candles.push(candle)
    flames.push(candle.userData.flame)
    scene.add(candle)
    return candle
  }

  // Rest pose (the engine animates interactive objects from it)
  const put = (object, x, z, rotY = 0, scale = 1) => {
    object.position.set(x, 0, z)
    object.rotation.set(0, rotY, 0)
    object.scale.setScalar(scale)
    object.userData.base = { position: object.position.clone(), quaternion: object.quaternion.clone() }
  }

  const build = async () => {
    const fonts = T.themeFonts()
    await T.loadThemeFonts(fonts)
    if (destroyed) return
    const rng = T.seeded(42)
    const cardSize = coarse ? { width: 448, height: 650 } : { width: 640, height: 928 }

    // Decor pool (dice, coins, matches, face-down cards), placed by arrange()
    const dieMaterials = [1, 6, 2, 5, 3, 4].map((n) => new MeshStandardMaterial({ map: T.dieFace(n), roughness: 0.55 }))
    const redBack = new MeshStandardMaterial({ map: T.cardBack(5), roughness: 0.8 })
    const blackBack = new MeshStandardMaterial({ map: T.cardBack(8, { base: '#121010', line: '#9a7a40' }), roughness: 0.8 })
    for (let i = 0; i < 16; i++) {
      const k = i % 4
      const item = k === 0 ? O.makeDie(dieMaterials) : k === 1 ? O.makeCoin(M) : k === 2 ? O.makeMatch(M) : O.makeFaceDownCard(i % 8 === 3 ? blackBack : redBack, M.cardEdge)
      decor.push(item)
      scene.add(item)
    }

    if (!home) {
      // Ambient table: candles, a burnt sigil, a closed book, props
      addCandle(2, 0.7)
      addCandle(3, 0.45)
      const sigil = O.makeDecal(T.burntSigil(1234), 2.2, 2.2, { glow: 0.35 })
      scene.add(sigil)
      layout = { sigil }
      built = true
      return
    }

    const { hero, labels } = content
    const parts = {}

    // Hero
    let photoTexture
    try {
      const image = await loadImage(`/_next/image?url=${encodeURIComponent(hero.photo)}&w=640&q=75`)
      photoTexture = T.sepiaPhoto(image)
    } catch {
      photoTexture = T.cardBack(3)
    }
    if (destroyed) return
    parts.portrait = O.makePortrait(photoTexture, M)
    parts.plate = O.makePlate(T.brassPlate(hero.name, fonts))
    parts.note = O.makeParchment(T.parchmentNote(hero.tagline, hero.availability, fonts), 2.5, 1.02)
    parts.seals = [
      O.makeSeal(T.sealRelief('mail'), T.label(labels.contact, fonts), M, { action: 'contact' }, 3),
      O.makeSeal(T.sealRelief('hourglass'), T.label(labels.schedule, fonts), M, { action: 'open', href: hero.scheduleUrl }, 7),
    ]

    // Career deck, linked by a red thread through brass pins
    parts.experiences = content.experiences.map((item, i) => {
      const card = O.makeCard(T.experienceFace(item, i, fonts, { ...cardSize, currentLabel: labels.current }), redBack, M.cardEdge, 'card', {
        kind: 'experience',
        title: item.place,
        link: item.link || null,
      })
      const pin = O.makePin(M)
      pin.position.set(0, 0.04, -O.CARD_D / 2 + 0.1)
      card.add(pin)
      return card
    })

    // Projects deck
    parts.projects = content.projects.map((item, i) =>
      O.makeCard(T.projectFace(item, i, fonts, { ...cardSize, newLabel: labels.isNew }), blackBack, M.darkEdge, 'card', {
        kind: 'project',
        title: item.title,
        link: item.link || null,
      }),
    )

    // Stack tokens
    parts.front = content.stack.front.map((s) => O.makeToken(T.tokenFace(s.title, fonts, { brass: s.shine }), M, s.shine))
    parts.back = content.stack.back.map((s) => O.makeToken(T.tokenFace(s.title, fonts, { brass: s.shine }), M, s.shine))

    // Books (the other pages)
    parts.books = content.books.map((book, i) =>
      O.makeBook(T.bookCover(book.label, i, fonts), M, { action: book.external ? 'open' : 'navigate', href: book.href, title: book.label }),
    )

    // Burnt section titles
    const decal = (text, w, d) => O.makeDecal(T.burntText(text, fonts), w, d, { glow: 1.3 })
    parts.titles = {
      parcours: decal(labels.parcours, 4.4, 0.86),
      projects: decal(labels.projects, 4.4, 0.86),
      stack: decal(labels.stack, 4.4, 0.86),
      explore: decal(labels.explore, 4.4, 0.86),
      frontend: decal(labels.frontend, 2.4, 0.47),
      backend: decal(labels.backend, 2.4, 0.47),
    }

    for (const object of [parts.portrait, parts.plate, parts.note, ...parts.seals, ...parts.experiences, ...parts.projects, ...parts.front, ...parts.back, ...parts.books, ...Object.values(parts.titles)]) {
      scene.add(object)
    }
    interactives.push(parts.portrait, ...parts.seals, ...parts.experiences, ...parts.projects, ...parts.books)
    pickables = interactives.flatMap((object) => {
      const meshes = []
      object.traverse((child) => child.isMesh && meshes.push(child))
      return meshes
    })

    // One candle per section
    for (let i = 0; i < 5; i++) addCandle(10 + i, 0.4 + rng() * 0.35)

    layout = { parts, thread: null }
    built = true
  }

  // ─── Layout (positions and camera stops; depends on the viewport's shape) ─
  let wideLayout = null

  const arrange = (wide) => {
    wideLayout = wide
    stops = []
    const rng = T.seeded(7)
    const jitter = (a) => (rng() - 0.5) * a
    let decorIndex = 0
    const scatter = (zFrom, zTo, halfWidth) => {
      // a few props on both sides of a section (wide screens only)
      if (!wide) return
      for (let i = 0; i < 3 && decorIndex < decor.length; i++, decorIndex++) {
        const side = i % 2 ? 1 : -1
        put(decor[decorIndex], side * (halfWidth + 0.5 + rng() * 1.1), zFrom + rng() * (zTo - zFrom), rng() * Math.PI * 2)
        decor[decorIndex].visible = true
      }
    }
    decor.forEach((item) => (item.visible = false))
    let candleIndex = 0
    candles.forEach((candle) => (candle.visible = false))
    const placeCandle = (x, z) => {
      const candle = candles[candleIndex++]
      if (!candle) return
      put(candle, x, z)
      candle.visible = true
    }

    let zStart = -1
    let zEnd = 2

    if (!home) {
      const w = wide ? 4.8 : 2.6
      put(layout.sigil, 0, 0)
      layout.sigil.rotation.set(-Math.PI / 2, 0, 0.3)
      layout.sigil.position.y = 0.002
      placeCandle(wide ? -2.2 : -0.9, -0.9)
      placeCandle(wide ? 2.4 : 1.0, 0.7)
      for (let i = 0; i < decor.length; i++) {
        const a = (i / decor.length) * Math.PI * 2
        const r = (wide ? 1.7 : 1.0) + rng() * (wide ? 1.4 : 0.6)
        put(decor[i], Math.cos(a) * r * (wide ? 1.3 : 1), Math.sin(a) * r * 0.8, rng() * Math.PI * 2)
        decor[i].visible = i < (wide ? 12 : 7)
      }
      stops.push({ cx: 0, cz: 0, w, d: 3 })
      zStart = -3
      zEnd = 3
    } else {
      const { parts } = layout
      let z = 0

      // Hero
      if (wide) {
        put(parts.portrait, -1.55, -0.3, 0.08)
        put(parts.plate, 0.95, -0.95, -0.02)
        put(parts.note, 0.95, 0.12, 0.015)
        put(parts.seals[0], 0.35, 1.0)
        put(parts.seals[1], 1.55, 1.0)
        placeCandle(-0.45, -1.4)
        scatter(-1.4, 1.5, 2.6)
        stops.push({ cx: -0.1, cz: 0.05, w: 5.0, d: 3.4 })
        z = 1.75
      } else {
        put(parts.portrait, 0, -1.35)
        put(parts.plate, 0, 0.12, 0, 0.86)
        put(parts.note, 0, 1.1, 0, 0.86)
        put(parts.seals[0], -0.6, 2.05)
        put(parts.seals[1], 0.6, 2.05)
        placeCandle(1.05, -1.9)
        stops.push({ cx: 0, cz: -0.85, w: 2.5, d: 2.6 })
        stops.push({ cx: 0, cz: 1.45, w: 2.5, d: 2.4 })
        z = 2.7
      }

      // Grids of cards, books…: title burnt above, rows going towards the viewer
      const grid = (title, items, { cols, cellW, cellD, rowsPerStop, tilt = 0.06 }) => {
        if (!items.length) {
          title.visible = false
          return []
        }
        title.visible = true
        const z0 = z + 0.9
        const titleW = wide ? 4.4 : 2.5
        put(title, 0, z0 + 0.4, 0, titleW / 4.4)
        title.rotation.set(-Math.PI / 2, 0, 0)
        title.position.y = 0.002
        const rows = Math.ceil(items.length / cols)
        const rowZ = (r) => z0 + 1.0 + cellD / 2 + r * cellD
        items.forEach((item, i) => {
          const r = Math.floor(i / cols)
          const c = i % cols
          const inRow = Math.min(cols, items.length - r * cols)
          put(item, (c - (inRow - 1) / 2) * cellW + jitter(0.08), rowZ(r) + jitter(0.08), jitter(tilt))
        })
        const width = Math.max(cols * cellW, titleW)
        for (let s = 0; s < rows; s += rowsPerStop) {
          const top = s === 0 ? z0 : rowZ(s) - cellD / 2
          const bottom = rowZ(Math.min(s + rowsPerStop, rows) - 1) + cellD / 2
          stops.push({ cx: 0, cz: (top + bottom) / 2, w: width, d: bottom - top })
        }
        placeCandle(wide ? (candleIndex % 2 ? 1 : -1) * (width / 2 + 0.5) : (candleIndex % 2 ? 1 : -1) * 1.05, wide ? z0 + 0.4 : z0 - 0.1)
        scatter(z0, rowZ(rows - 1), width / 2)
        z = rowZ(rows - 1) + cellD / 2
        return items
      }

      const deck = { cols: wide ? 4 : 2, cellW: 1.28, cellD: 1.8, rowsPerStop: 2 }
      grid(parts.titles.parcours, parts.experiences, deck)

      // The red thread, through the pins in career order
      if (layout.thread) {
        scene.remove(layout.thread)
        layout.thread.geometry?.dispose()
      }
      const pins = parts.experiences.map((card) => {
        const p = new Vector3(0, 0.045, -O.CARD_D / 2 + 0.1).applyQuaternion(card.userData.base.quaternion)
        return p.add(card.userData.base.position)
      })
      layout.thread = O.makeThread(pins, M)
      scene.add(layout.thread)

      grid(parts.titles.projects, parts.projects, deck)

      // Stack: two labelled groups of tokens
      {
        const cols = wide ? 6 : 3
        const cell = 0.78
        const z0 = z + 0.9
        const titleW = wide ? 4.4 : 2.5
        put(parts.titles.stack, 0, z0 + 0.4, 0, titleW / 4.4)
        parts.titles.stack.rotation.set(-Math.PI / 2, 0, 0)
        parts.titles.stack.position.y = 0.002
        let zz = z0 + 1.0
        const groupStops = []
        for (const [labelDecal, tokens] of [[parts.titles.frontend, parts.front], [parts.titles.backend, parts.back]]) {
          const top = zz
          put(labelDecal, 0, zz + 0.2)
          labelDecal.rotation.set(-Math.PI / 2, 0, 0)
          labelDecal.position.y = 0.002
          labelDecal.scale.setScalar(wide ? 1 : 0.8)
          zz += 0.55
          tokens.forEach((token, i) => {
            const r = Math.floor(i / cols)
            const c = i % cols
            const inRow = Math.min(cols, tokens.length - r * cols)
            put(token, (c - (inRow - 1) / 2) * cell + jitter(0.06), zz + cell / 2 + r * cell + jitter(0.06), jitter(0.5))
          })
          zz += Math.ceil(tokens.length / cols) * cell + 0.3
          groupStops.push([top, zz])
        }
        const width = Math.max(cols * cell, titleW)
        if (wide) stops.push({ cx: 0, cz: (z0 + zz) / 2, w: width, d: zz - z0 })
        else {
          stops.push({ cx: 0, cz: (z0 + groupStops[0][1]) / 2, w: width, d: groupStops[0][1] - z0 })
          stops.push({ cx: 0, cz: (groupStops[1][0] + groupStops[1][1]) / 2, w: width, d: groupStops[1][1] - groupStops[1][0] })
        }
        placeCandle(wide ? width / 2 + 0.5 : -1.05, wide ? z0 + 0.4 : z0 - 0.1)
        scatter(z0, zz, width / 2)
        z = zz
      }

      grid(parts.titles.explore, parts.books, { cols: wide ? 4 : 2, cellW: 1.4, cellD: 1.75, rowsPerStop: 2, tilt: 0.2 })
      zStart = -3
      zEnd = z
    }

    // The table: from behind the first section to past the last one
    const start = zStart - 6
    const end = zEnd + 4
    table.scale.z = end - start
    table.position.set(0, -0.3, (start + end) / 2)
    wood.repeat.set(3, (end - start) / 4.5)
    onStops?.(stops.length)
  }

  // ─── Camera path ───────────────────────────────────────────────────────────
  // Frames a stop's rectangle of table exactly: the camera is pitched, so the near edge
  // of the rectangle looks bigger than the far one. Bisection on the distance, and for
  // each distance on the target, so that both edges sit at the same margin.
  const SIN = Math.sin(PITCH)
  const COS = Math.cos(PITCH)
  const FIT_Y = 0.8   // room for the togglers on top and the hint at the bottom
  const FIT_X = 0.9
  const fitStop = (stop, aspect) => {
    const zFar = stop.cz - stop.d / 2
    const zNear = stop.cz + stop.d / 2
    const yFar = (t, D) => ((t - zFar) * SIN) / ((D + (t - zFar) * COS) * TAN)
    const yNear = (t, D) => ((zNear - t) * SIN) / ((D - (zNear - t) * COS) * TAN)
    const centre = (D) => {
      let lo = zFar
      let hi = zNear
      for (let i = 0; i < 24; i++) {
        const t = (lo + hi) / 2
        if (yFar(t, D) < yNear(t, D)) lo = t
        else hi = t
      }
      return (lo + hi) / 2
    }
    const fits = (D) => {
      const t = centre(D)
      const nearDepth = D - (zNear - t) * COS
      if (nearDepth <= 0.3) return false
      return yNear(t, D) <= FIT_Y && stop.w / 2 / (nearDepth * TAN * aspect) <= FIT_X
    }
    let lo = MIN_DISTANCE
    let hi = 40
    if (!fits(lo)) {
      for (let i = 0; i < 30; i++) {
        const D = (lo + hi) / 2
        if (fits(D)) hi = D
        else lo = D
      }
      lo = hi
    }
    return { distance: lo, target: centre(lo) }
  }

  const poseFor = (stop, aspect, outPosition, outTarget) => {
    if (stop.aspect !== aspect) {
      stop.fit = fitStop(stop, aspect)
      stop.aspect = aspect
    }
    const { distance, target } = stop.fit
    outTarget.set(stop.cx, 0, target)
    outPosition.set(stop.cx, distance * SIN, target + distance * COS)
  }

  const camPosition = new Vector3(0, 4, 4)
  const camTarget = new Vector3()
  const wantPosition = new Vector3()
  const wantTarget = new Vector3()
  const p0 = new Vector3()
  const p1 = new Vector3()
  const t0 = new Vector3()
  const t1 = new Vector3()
  let cameraReady = false

  const cameraGoal = () => {
    if (!stops.length) return
    const progress = home ? window.scrollY / (window.innerHeight * STOP_SCROLL) : 0
    const clamped = Math.min(Math.max(progress, 0), stops.length - 1)
    const i = Math.min(Math.floor(clamped), stops.length - 1)
    const f = smoothstep(0.15, 0.85, clamped - i)
    poseFor(stops[i], camera.aspect, p0, t0)
    poseFor(stops[Math.min(i + 1, stops.length - 1)], camera.aspect, p1, t1)
    wantPosition.lerpVectors(p0, p1, f)
    wantTarget.lerpVectors(t0, t1, f)
  }

  // ─── Input ─────────────────────────────────────────────────────────────────
  const ndc = new Vector2(0, 0)
  const pointer = { x: 0, y: 0, active: false, moved: false }
  let lastInput = performance.now()
  const raycaster = new Raycaster()
  const wispPlane = new Plane(new Vector3(0, 1, 0), -0.95)
  const wispTarget = new Vector3(0, 0.95, 0)
  let hovered = null
  let inspected = null

  const setPointer = (event) => {
    const rect = canvas.getBoundingClientRect()
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    pointer.x = ndc.x
    pointer.y = ndc.y
    pointer.active = true
    pointer.moved = true
    lastInput = performance.now()
  }

  const pick = () => {
    if (!pickables.length) return null
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObjects(pickables, false)[0]
    return hit?.object.userData.root ?? null
  }

  const inspect = (object) => {
    inspected = object
    onInspect?.(object ? object.userData.payload : null)
  }

  const onClick = (event) => {
    setPointer(event)
    if (inspected) {
      inspect(null)
      return
    }
    const object = pick()
    if (!object) return
    const { kind, payload } = object.userData
    if (kind === 'card' || kind === 'portrait') inspect(object)
    else {
      object.userData.press = 1
      onAction?.(payload)
    }
  }

  const onPointerMove = (event) => setPointer(event)
  const onPointerLeave = () => {
    pointer.active = false
    hovered = null
    canvas.style.cursor = ''
  }
  const onScroll = () => {
    lastInput = performance.now()
    pointer.moved = true // the objects slid under the pointer
  }

  // ─── Theme (day / night follows the <html> class) ──────────────────────────
  let theme = null
  const applyTheme = () => {
    const night = root.classList.contains('dark')
    const next = night ? THEMES.night : THEMES.day
    if (next === theme) return
    theme = next
    scene.background = new Color(next.background)
    scene.fog.color.set(next.background)
    scene.fog.density = next.fog
    hemi.color.set(next.hemiSky)
    hemi.groundColor.set(next.hemiGround)
    hemi.intensity = next.hemi
    scene.environmentIntensity = next.env
    dawn.intensity = next.dawn
    dawn.castShadow = next.dawn > 0
  }

  // ─── Animation ─────────────────────────────────────────────────────────────
  const inspectQuat = new Quaternion()
  const inspectPos = new Vector3()
  const hoverQuat = new Quaternion()
  const hoverPos = new Vector3()
  const tiltQuat = new Quaternion()
  const forward = new Vector3()
  const centerOffset = new Vector3()
  const candleOrder = []

  const setLayer = (object, layer) => {
    if (object.userData.layer === layer) return
    object.userData.layer = layer
    object.traverse((child) => child.layers.set(layer))
  }

  const animateObjects = (dt) => {
    const k = (rate) => (reduceMotion ? 1 : 1 - Math.exp(-dt * rate))
    let examining = 0
    for (const object of interactives) {
      const data = object.userData
      data.hover += ((object === hovered && !inspected ? 1 : 0) - data.hover) * k(12)
      data.inspect += ((object === inspected ? 1 : 0) - data.inspect) * k(6)
      data.press = Math.max(0, (data.press ?? 0) - dt * 4)
      if (data.inspect < 0.001) data.inspect = 0
      examining = Math.max(examining, data.inspect)

      const { position, quaternion } = data.base
      const lift = data.kind === 'seal' ? 0.06 : data.kind === 'portrait' ? 0.04 : 0.24
      hoverPos.copy(position)
      hoverPos.y += data.hover * lift - data.press * 0.04
      tiltQuat.setFromAxisAngle(X_AXIS, data.hover * (data.kind === 'portrait' ? 0.08 : 0.28))
      hoverQuat.copy(quaternion).multiply(tiltQuat)

      if (data.inspect > 0) {
        // In front of the camera, sized to fill most of the view
        const [w, h] = data.inspectSize
        const distance = Math.max(h / (0.78 * 2 * TAN), w / (0.86 * 2 * TAN * camera.aspect))
        camera.getWorldDirection(forward)
        inspectQuat.copy(camera.quaternion)
        if (data.inspectOffset) inspectQuat.multiply(data.inspectOffset)
        centerOffset.copy(data.inspectCenter).multiply(object.scale).applyQuaternion(inspectQuat)
        inspectPos.copy(camera.position).addScaledVector(forward, distance).sub(centerOffset)
        const e = data.inspect * data.inspect * (3 - 2 * data.inspect)
        object.position.lerpVectors(hoverPos, inspectPos, e)
        object.position.y += Math.sin(data.inspect * Math.PI) * 0.35
        object.quaternion.slerpQuaternions(hoverQuat, inspectQuat, e)
      } else {
        object.position.copy(hoverPos)
        object.quaternion.copy(hoverQuat)
      }
      setLayer(object, data.inspect > 0.002 ? 1 : 0)
    }
    composite.uniforms.uDim.value = 1 - examining * 0.6
    return examining
  }

  const flicker = (time, seed) => (reduceMotion ? 1 : 1 + Math.sin(time * 9.3 + seed) * 0.06 + Math.sin(time * 23.1 + seed * 2) * 0.04 + Math.sin(time * 3.7 + seed * 5) * 0.05)

  let time = 0
  const update = (dt) => {
    time += dt
    const k = (rate) => (reduceMotion ? 1 : 1 - Math.exp(-dt * rate))

    // Camera: towards the scroll stop, with a little pointer parallax
    cameraGoal()
    const sway = inspected || coarse ? 0 : 1
    wantPosition.x += pointer.x * 0.25 * sway
    wantPosition.y += pointer.y * 0.12 * sway
    if (!cameraReady) {
      camPosition.copy(wantPosition)
      camTarget.copy(wantTarget)
      cameraReady = true
    }
    camPosition.lerp(wantPosition, k(5))
    camTarget.lerp(wantTarget, k(5))
    camera.position.copy(camPosition)
    camera.lookAt(camTarget)
    camera.updateMatrixWorld()

    // Hover (fine pointers only; touch picks on tap)
    if (home && pointer.moved && !coarse) {
      pointer.moved = false
      hovered = inspected ? null : pick()
      canvas.style.cursor = hovered || inspected ? 'pointer' : ''
    }
    const examining = animateObjects(dt)

    // Wisp: follows the pointer over the table, wanders when it is idle
    const idle = !pointer.active || coarse || performance.now() - lastInput > 6000
    if (idle) {
      wispTarget.set(
        camTarget.x + Math.sin(time * 0.31) * 1.6,
        0.95 + Math.sin(time * 0.7) * 0.15,
        camTarget.z + Math.sin(time * 0.23 + 1.3) * 0.9,
      )
    } else {
      raycaster.setFromCamera(ndc, camera)
      raycaster.ray.intersectPlane(wispPlane, wispTarget)
    }
    wisp.position.lerp(wispTarget, k(idle ? 1.2 : 6))
    wisp.position.y += reduceMotion ? 0 : Math.sin(time * 2.1) * 0.002
    wispLight.position.copy(wisp.position)
    wispLight.intensity = theme.wisp * flicker(time, 3) * (1 - examining * 0.5)

    // Candle lights go to the nearest candles
    candleOrder.length = 0
    for (const candle of candles) {
      if (candle.visible) candleOrder.push([candle.position.distanceToSquared(camTarget), candle])
    }
    candleOrder.sort((a, b) => a[0] - b[0])
    candleLights.forEach((light, i) => {
      const entry = candleOrder[i]
      if (!entry) {
        light.intensity = 0
        return
      }
      light.position.copy(entry[1].position).add(entry[1].userData.flameTip)
      light.intensity = theme.candle * flicker(time, i * 7.7)
    })

    // Dawn light rakes the table from the window side
    dawn.position.set(camTarget.x - 5, 6, camTarget.z - 3)
    dawn.target.position.copy(camTarget)

    // Flames face the camera
    for (const flame of flames) {
      for (const mesh of flame.userData.billboards) mesh.quaternion.copy(camera.quaternion)
      for (const material of flame.userData.materials) material.uniforms.uTime && (material.uniforms.uTime.value = time)
    }
    composite.uniforms.uTime.value = time
  }

  const render = () => {
    renderer.shadowMap.needsUpdate = true
    camera.layers.set(0)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(compositeScene, compositeCamera)
    if (inspected || interactives.some((object) => object.userData.inspect > 0)) {
      // The examined object, sharp, over the pixelated world
      const background = scene.background
      scene.background = null
      renderer.autoClear = false
      renderer.clearDepth()
      camera.layers.set(1)
      renderer.render(scene, camera)
      renderer.autoClear = true
      scene.background = background
      camera.layers.set(0)
    }
  }

  // ─── Size ──────────────────────────────────────────────────────────────────
  const resize = () => {
    const width = canvas.clientWidth || window.innerWidth
    const height = canvas.clientHeight || window.innerHeight
    renderer.setSize(width, height, false)
    const pixel = Math.max(2, Math.round(height / TARGET_HEIGHT))
    const w = Math.ceil(width / pixel)
    const h = Math.ceil(height / pixel)
    target.setSize(w, h)
    composite.uniforms.uRes.value.set(w, h)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    const wide = camera.aspect >= 1.05
    if (built && wide !== wideLayout) arrange(wide)
  }

  // ─── Loop ──────────────────────────────────────────────────────────────────
  let frame = 0
  let last = performance.now()
  let skip = false
  let first = true

  const loop = (now) => {
    frame = requestAnimationFrame(loop)
    if (document.hidden || !built) {
      last = now
      return
    }
    const idle = now - lastInput > IDLE_AFTER && !inspected
    if (idle && (skip = !skip)) return
    update(Math.min((now - last) / 1000, 0.1))
    last = now
    render()
    if (first) {
      first = false
      onFirstFrame?.()
    }
  }

  const themeObserver = new MutationObserver(applyTheme)
  themeObserver.observe(root, { attributes: true, attributeFilter: ['class'] })
  applyTheme()
  const onKey = (event) => {
    if (event.key === 'Escape' && inspected) inspect(null)
  }
  const onResize = () => resize()
  window.addEventListener('resize', onResize)
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('keydown', onKey)
  // Home: the canvas is the page and takes the pointer; ambient: it sits behind the
  // page, so the wisp listens on the window
  const pointerTarget = home ? canvas : window
  pointerTarget.addEventListener('pointermove', onPointerMove, { passive: true })
  if (home) {
    canvas.addEventListener('pointerleave', onPointerLeave)
    canvas.addEventListener('click', onClick)
  }

  build()
    .then(() => {
      if (destroyed || !built) return
      resize()
      arrange(camera.aspect >= 1.05)
      frame = requestAnimationFrame(loop)
    })
    .catch((error) => console.error('🔴 Candlelit table:', error))

  return {
    release() {
      if (inspected) inspect(null)
    },
    destroy() {
      destroyed = true
      cancelAnimationFrame(frame)
      themeObserver.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('keydown', onKey)
      pointerTarget.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('click', onClick)
      canvas.style.cursor = ''
      const disposed = new Set()
      const dispose = (item) => {
        if (!item || disposed.has(item)) return
        disposed.add(item)
        item.dispose()
      }
      scene.traverse((object) => {
        if (!object.isMesh) return
        dispose(object.geometry)
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          for (const key of ['map', 'bumpMap']) dispose(material[key])
          dispose(material)
        }
      })
      dispose(environment)
      dispose(target)
      dispose(compositeGeometry)
      dispose(composite)
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
