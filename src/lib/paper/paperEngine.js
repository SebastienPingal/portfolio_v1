// 🏔️ Papercraft world (three.js, framework-agnostic, loaded on demand).
//
// A low-poly paper diorama: the camera glides down a winding river valley, between
// faceted hills, cone trees and far mountains, under a paper-cut sun (or moon) and
// faceted clouds, with a few origami birds flying along. Everything is flat shaded,
// matte colours only: it reads as folded paper.
//
// Motion:
//   - the land slowly scrolls towards the camera, and page scrolling flies further
//     down the valley (eased);
//   - the pointer is a light source: it moves the key light (the facets' shading
//     swings with it) and nudges the camera (parallax).
//
// Kept light:
//   - one terrain mesh (~12k flat triangles) rebuilt on the CPU only when the land
//     has travelled one cell, otherwise just slid; water waves in the vertex shader;
//   - no shadows, no post-processing, pixel ratio capped;
//   - 30 fps once the pointer and the page have been still for a moment, 60 while
//     they move; paused with the tab; a single still frame under reduced motion.
//
// Usage: const world = startPaperEngine(canvas, { reduceMotion, onFirstFrame }); … world.destroy()

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three'

// 🎯 Land (world units; the camera flies CAM_HEIGHT above the river)
const CELL = 1.15              // terrain cell size
const COLS = 96                // cells across (wide enough to reach the fog on wide screens)
const ROWS = 56                // cells ahead of the camera
const BACK = 4                 // cells behind it
const JITTER = 0.7             // vertex jitter, × CELL (the irregular low-poly look)
const MAX_TREES = 420

// 🎯 Camera and motion
const FOV = 50
const CAM_HEIGHT = 2.6
const LOOK_AHEAD = 12
const SPEED = 0.45             // drift, world units per second
const SCROLL_TRAVEL = 0.012    // world units per scrolled pixel
const IDLE_AFTER = 2500        // ms without input before dropping to 30 fps

// 🎯 Sky (distances from the camera)
const SUN_DISTANCE = 100
const CLOUD_COUNT = 7

const THEMES = {
  light: {
    skyTop: '#8fc3d8', skyMid: '#cfe3dc', horizon: '#f5e0c3',
    hemiSky: '#fff4e2', hemiGround: '#8a9a6a', hemi: 1.5,
    key: '#fff1dc', keyIntensity: 2.4,
    water: '#7fbcbf', cloud: '#fffaf1', bird: '#fffdf7',
    disc: '#ef6f4f', discBack: '#f4b24e', stars: false,
  },
  dark: {
    skyTop: '#080c26', skyMid: '#1a1d4a', horizon: '#3f3768',
    hemiSky: '#7480d0', hemiGround: '#1a1530', hemi: 0.8,
    key: '#aab8ff', keyIntensity: 1.2,
    water: '#21416a', cloud: '#4b4c80', bird: '#d9d6ff',
    disc: '#f7ecd0', discBack: '#6a63a8', stars: true,
  },
}

// Paper colours by altitude (upper bound, colour), plus bare rock on steep facets
const BANDS = [
  [0.12, '#e6cd92'],   // sand
  [1.0, '#a7c46a'],    // meadow
  [2.3, '#73a35a'],    // grass
  [4.2, '#4f8456'],    // forest
  [7.5, '#a5937f'],    // rock
  [Infinity, '#f8f2e8'], // snow
].map(([top, hex]) => [top, new Color(hex)])
const ROCK = new Color('#9b8b7a')
const TREE_COLORS = ['#3f7650', '#5b8f4f', '#2f6648'].map((hex) => new Color(hex))

// ─── Noise and terrain shape ──────────────────────────────────────────────────

const hash2 = (x, y) => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const fade = (t) => t * t * (3 - 2 * t)

const valueNoise = (x, y) => {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const u = fade(x - xi)
  const v = fade(y - yi)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

const fbm = (x, y) => {
  let sum = 0
  let amp = 0.5
  for (let i = 0; i < 4; i++) {
    sum += amp * valueNoise(x, y)
    x = x * 2.03 + 17.1
    y = y * 2.03 - 9.7
    amp *= 0.5
  }
  return sum / 0.9375
}

const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1)
  return t * t * (3 - 2 * t)
}

// The river winds along the travel axis (w = distance travelled down the valley)
const riverX = (w) => Math.sin(w * 0.045) * 7 + Math.sin(w * 0.021 + 1.7) * 9

const terrainHeight = (x, w) => {
  const d = Math.abs(x - riverX(w))
  const n = fbm(x * 0.07, w * 0.07)
  const hills = smoothstep(1.6, 9, d) * (1.4 + 4.2 * n)
  const mountains = smoothstep(10, 24, d) * (3 + 9 * fbm(x * 0.035 + 7.1, w * 0.035 - 3.3))
  return -0.7 + n * 0.9 + hills + mountains
}

// ─── Scene pieces ─────────────────────────────────────────────────────────────

const skyTexture = (theme) => {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, 256)
  gradient.addColorStop(0, theme.skyTop)
  gradient.addColorStop(0.28, theme.skyMid)
  gradient.addColorStop(0.5, theme.horizon)
  gradient.addColorStop(1, theme.horizon)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 4, 256)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

const triangleGeometry = (points) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  geometry.computeVertexNormals()
  return geometry
}

// Origami bird: a folded keel and two flapping wings (children, hinged on the body axis)
const makeBird = (bodyGeometry, wingGeometries, material) => {
  const bird = new Group()
  bird.add(new Mesh(bodyGeometry, material))
  const left = new Mesh(wingGeometries[0], material)
  const right = new Mesh(wingGeometries[1], material)
  bird.add(left, right)
  bird.userData.wings = [left, right]
  bird.scale.setScalar(0.45)
  return bird
}

// ─── Engine ───────────────────────────────────────────────────────────────────

export function startPaperEngine(canvas, { reduceMotion = false, onFirstFrame } = {}) {
  const root = document.documentElement
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 220)
  scene.add(camera)

  const disposables = []
  const track = (...items) => {
    disposables.push(...items)
    return items[0]
  }

  const skies = { light: track(skyTexture(THEMES.light)), dark: track(skyTexture(THEMES.dark)) }
  scene.fog = new Fog(THEMES.light.horizon, 14, 58)

  // Lights: soft sky fill + a key light the pointer moves around
  const hemi = new HemisphereLight()
  const key = new DirectionalLight()
  scene.add(hemi, key, key.target)

  // Land: terrain + trees, slid towards the camera between two rebuilds
  const land = new Group()
  scene.add(land)

  const rows = ROWS + BACK
  const gridX = new Float32Array((COLS + 1) * (rows + 1))
  const gridY = new Float32Array(gridX.length)
  const gridZ = new Float32Array(gridX.length)
  const positions = new Float32Array(COLS * rows * 18)
  const colors = new Float32Array(positions.length)
  const normals = new Float32Array(positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1

  const terrainGeometry = track(new BufferGeometry())
  // BufferAttribute keeps our arrays (Float32BufferAttribute would copy them)
  terrainGeometry.setAttribute('position', new BufferAttribute(positions, 3))
  terrainGeometry.setAttribute('color', new BufferAttribute(colors, 3))
  terrainGeometry.setAttribute('normal', new BufferAttribute(normals, 3))
  const terrain = new Mesh(terrainGeometry, track(new MeshLambertMaterial({ vertexColors: true, flatShading: true })))
  terrain.frustumCulled = false
  land.add(terrain)

  const treeGeometry = track(new ConeGeometry(0.42, 1.25, 5).translate(0, 0.55, 0))
  const trees = new InstancedMesh(treeGeometry, track(new MeshLambertMaterial({ flatShading: true })), MAX_TREES)
  trees.frustumCulled = false
  land.add(trees)

  // Water: a faceted sheet, waves in the vertex shader (flowing with the travel)
  const WATER_FACET = 240 / 64
  const waterGeometry = track(new PlaneGeometry(240, 170, 64, 44).rotateX(-Math.PI / 2).translate(0, 0, -72))
  const waterUniforms = { uT: { value: 0 }, uTime: { value: 0 }, uOffX: { value: 0 } }
  const waterMaterial = track(new MeshLambertMaterial({ flatShading: true }))
  waterMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, waterUniforms)
    shader.vertexShader = 'uniform float uT;\nuniform float uTime;\nuniform float uOffX;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float wx = position.x + uOffX;
      float ww = uT - position.z;
      transformed.y += 0.09 * sin(wx * 0.55 + ww * 0.42 + uTime * 0.9) + 0.06 * sin(-wx * 0.31 + ww * 0.77 - uTime * 1.3);`,
    )
  }
  const water = new Mesh(waterGeometry, waterMaterial)
  water.frustumCulled = false
  scene.add(water)

  // Sky: follows the camera's position (not its rotation), so it barely parallaxes
  const sky = new Group()
  scene.add(sky)

  const sun = new Group()
  const discMaterial = track(new MeshBasicMaterial({ fog: false }))
  const discBackMaterial = track(new MeshBasicMaterial({ fog: false }))
  const discFront = new Mesh(track(new CircleGeometry(7, 10)), discMaterial)
  const discBack = new Mesh(track(new CircleGeometry(8.6, 10)), discBackMaterial)
  discBack.position.set(0.7, -0.7, -0.6)
  sun.add(discBack, discFront)
  sky.add(sun)

  const cloudMaterial = track(new MeshLambertMaterial({ flatShading: true, fog: false }))
  const puffGeometry = track(new IcosahedronGeometry(1, 0))
  const clouds = []
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const cloud = new Group()
    const puffs = 3 + Math.floor(hash2(i, 3) * 2)
    for (let p = 0; p < puffs; p++) {
      const puff = new Mesh(puffGeometry, cloudMaterial)
      const s = 1.6 + hash2(i, p + 10) * 1.6
      puff.scale.set(s * 1.5, s * 0.8, s)
      puff.position.set((p - puffs / 2) * 2.4, hash2(i, p + 20) * 1.2, hash2(i, p + 30) * 1.5)
      puff.rotation.set(hash2(i, p + 40) * 3, hash2(i, p + 50) * 3, 0)
      cloud.add(puff)
    }
    cloud.position.set(-90 + (180 * i) / CLOUD_COUNT + hash2(i, 1) * 12, 10 + hash2(i, 2) * 12, -70 - hash2(i, 4) * 20)
    clouds.push(cloud)
    sky.add(cloud)
  }

  const starPositions = []
  for (let i = 0; i < 260; i++) {
    const a = hash2(i, 91) * Math.PI * 2
    const y = 0.08 + hash2(i, 92) * 0.92
    const r = Math.sqrt(1 - y * y)
    starPositions.push(Math.cos(a) * r * 95, y * 95, Math.sin(a) * r * 95)
  }
  const starGeometry = track(new BufferGeometry())
  starGeometry.setAttribute('position', new Float32BufferAttribute(starPositions, 3))
  const stars = new Points(starGeometry, track(new PointsMaterial({ color: '#fff6dc', size: 2, sizeAttenuation: false, fog: false })))
  sky.add(stars)

  // Origami birds
  const birdMaterial = track(new MeshLambertMaterial({ flatShading: true, side: DoubleSide }))
  // seen from below they only get the ground light: some glow of their own keeps them paper-white
  const bodyGeometry = track(triangleGeometry([[0, 0, -0.7], [0, 0.14, 0.55], [0, -0.2, 0.05]]))
  const wingGeometries = [-1, 1].map((side) => track(triangleGeometry([[0, 0, -0.28], [0, 0, 0.32], [side * 1.15, 0.05, 0.18]])))
  const birds = Array.from({ length: 5 }, (_, i) => {
    const bird = makeBird(bodyGeometry, wingGeometries, birdMaterial)
    bird.userData.phase = i * 1.37
    bird.userData.offsetX = (i - 2) * 1.3
    scene.add(bird)
    return bird
  })

  // ─── Terrain rebuild (only when the land has moved a whole cell) ───────────
  const color = new Color()
  const dummy = new Object3D()
  let currentRow = null

  const rebuild = (j0) => {
    currentRow = j0
    const ix0 = Math.round(riverX((j0 + 20) * CELL) / CELL)

    for (let r = 0; r <= rows; r++) {
      const i = r - BACK
      const row = j0 + i
      for (let c = 0; c <= COLS; c++) {
        const col = ix0 + c - COLS / 2
        const jx = (hash2(col, row) - 0.5) * JITTER * CELL
        const jz = (hash2(col + 911, row - 37) - 0.5) * JITTER * CELL
        const k = r * (COLS + 1) + c
        const x = col * CELL + jx
        gridX[k] = x
        gridZ[k] = -i * CELL + jz
        gridY[k] = terrainHeight(x, row * CELL - jz)
      }
    }

    let p = 0
    let treeCount = 0
    const writeTriangle = (a, b, d, tone) => {
      const ax = gridX[a], ay = gridY[a], az = gridZ[a]
      const bx = gridX[b], by = gridY[b], bz = gridZ[b]
      const dx = gridX[d], dy = gridY[d], dz = gridZ[d]
      // Slope: the normal's vertical share
      const ux = bx - ax, uy = by - ay, uz = bz - az
      const vx = dx - ax, vy = dy - ay, vz = dz - az
      const nx = uy * vz - uz * vy
      const ny = uz * vx - ux * vz
      const nz = ux * vy - uy * vx
      const steep = Math.abs(ny) / Math.hypot(nx, ny, nz) < 0.62
      const h = (ay + by + dy) / 3
      if (steep && h > 0.5 && h < 9) color.copy(ROCK)
      else color.copy(BANDS.find(([top]) => h < top)[1])
      color.multiplyScalar(tone)
      for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [dx, dy, dz]]) {
        positions[p] = x
        positions[p + 1] = y
        positions[p + 2] = z
        colors[p] = color.r
        colors[p + 1] = color.g
        colors[p + 2] = color.b
        p += 3
      }
    }

    for (let r = 0; r < rows; r++) {
      const row = j0 + r - BACK
      for (let c = 0; c < COLS; c++) {
        const col = ix0 + c - COLS / 2
        const a = r * (COLS + 1) + c
        const b = a + 1
        const d = a + COLS + 1
        const e = d + 1
        const flip = hash2(col * 3 + 1, row * 7 + 2) > 0.5
        const t1 = 0.92 + hash2(col * 5 + 3, row * 11 + 5) * 0.14
        const t2 = 0.92 + hash2(col * 13 + 7, row * 3 + 1) * 0.14
        // Counter-clockwise seen from above (the land faces up): b is +x, d is further (-z)
        if (flip) {
          writeTriangle(a, b, d, t1)
          writeTriangle(b, e, d, t2)
        } else {
          writeTriangle(a, b, e, t1)
          writeTriangle(a, e, d, t2)
        }

        // A tree on some gentle, green cells
        const y = gridY[a]
        if (treeCount < MAX_TREES && y > 0.35 && y < 3.6 && hash2(col + 501, row + 77) < 0.16
          && Math.abs(gridY[e] - y) < 0.9) {
          const s = 0.7 + hash2(col + 7, row + 3) * 0.6
          dummy.position.set(gridX[a], y - 0.05, gridZ[a])
          dummy.scale.set(s, s * (0.9 + hash2(col, row + 9) * 0.5), s)
          dummy.rotation.set(0, hash2(col + 2, row) * 6.28, 0)
          dummy.updateMatrix()
          trees.setMatrixAt(treeCount, dummy.matrix)
          trees.setColorAt(treeCount, TREE_COLORS[Math.floor(hash2(col + 4, row + 4) * TREE_COLORS.length)])
          treeCount++
        }
      }
    }

    terrainGeometry.attributes.position.needsUpdate = true
    terrainGeometry.attributes.color.needsUpdate = true
    trees.count = treeCount
    trees.instanceMatrix.needsUpdate = true
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true
  }

  // ─── Theme (light / dark follows the <html> class) ─────────────────────────
  let isDark = null
  const applyTheme = () => {
    const dark = root.classList.contains('dark')
    if (dark === isDark) return
    isDark = dark
    const theme = dark ? THEMES.dark : THEMES.light
    scene.background = dark ? skies.dark : skies.light
    scene.fog.color.set(theme.horizon)
    hemi.color.set(theme.hemiSky)
    hemi.groundColor.set(theme.hemiGround)
    hemi.intensity = theme.hemi
    key.color.set(theme.key)
    key.intensity = theme.keyIntensity
    waterMaterial.color.set(theme.water)
    cloudMaterial.color.set(theme.cloud)
    birdMaterial.color.set(theme.bird)
    birdMaterial.emissive.set(theme.bird).multiplyScalar(0.45)
    discMaterial.color.set(theme.disc)
    discBackMaterial.color.set(theme.discBack)
    stars.visible = theme.stars
  }

  // ─── Input ─────────────────────────────────────────────────────────────────
  let pointerX = 0
  let pointerY = 0
  let easedX = 0
  let easedY = 0
  let scrollTarget = window.scrollY * SCROLL_TRAVEL
  let scrollEased = scrollTarget
  let lastInput = performance.now()

  const onPointerMove = (event) => {
    pointerX = (event.clientX / window.innerWidth) * 2 - 1
    pointerY = (event.clientY / window.innerHeight) * 2 - 1
    lastInput = performance.now()
  }
  const onScroll = () => {
    scrollTarget = window.scrollY * SCROLL_TRAVEL
    lastInput = performance.now()
  }

  // ─── Frame ─────────────────────────────────────────────────────────────────
  let drift = 0
  let time = 0

  const update = (dt) => {
    time += dt
    if (!reduceMotion) drift += dt * SPEED
    const ease = (rate) => 1 - Math.exp(-dt * rate)
    scrollEased += (scrollTarget - scrollEased) * (reduceMotion ? 1 : ease(3))
    easedX += (pointerX - easedX) * ease(2.5)
    easedY += (pointerY - easedY) * ease(2.5)
    const travel = drift + scrollEased

    const j0 = Math.floor(travel / CELL)
    if (j0 !== currentRow) rebuild(j0)
    land.position.z = travel - j0 * CELL

    // Camera down the river, nudged by the pointer
    const cx = riverX(travel)
    camera.position.set(cx + easedX * 1.4, CAM_HEIGHT - easedY * 0.35, 0)
    camera.lookAt(riverX(travel + LOOK_AHEAD) + easedX * 0.4, 0.8 - easedY * 0.25, -LOOK_AHEAD)

    // The pointer is the light: the facets' shading follows it
    key.position.set(cx - 6 + easedX * 8, 9 - easedY * 3, 5)
    key.target.position.set(cx, 0, -10)

    // Water: snapped to its facets so they don't slide sideways
    water.position.x = Math.round(cx / WATER_FACET) * WATER_FACET
    waterUniforms.uT.value = travel
    waterUniforms.uTime.value = time
    waterUniforms.uOffX.value = water.position.x

    // Sky
    sky.position.copy(camera.position)
    sun.rotation.z = time * 0.03
    for (const cloud of clouds) {
      cloud.position.x += dt * 0.5
      if (cloud.position.x > 100) cloud.position.x -= 200
    }

    // Birds fly along with the camera, drifting and flapping
    for (const bird of birds) {
      const { phase, offsetX, wings } = bird.userData
      const x = offsetX + Math.sin(time * 0.21 + phase) * 2.5
      const y = 2.2 + Math.sin(time * 0.5 + phase) * 0.5
      const z = -13 - Math.sin(time * 0.13 + phase * 1.7) * 3
      bird.position.set(camera.position.x + x, camera.position.y + y, z)
      bird.rotation.set(Math.cos(time * 0.5 + phase) * 0.1, -Math.cos(time * 0.21 + phase) * 0.25, Math.cos(time * 0.21 + phase) * 0.2)
      const flap = reduceMotion ? 0.3 : Math.sin(time * 6 + phase * 3) * 0.55
      wings[0].rotation.z = -flap
      wings[1].rotation.z = flap
    }
  }

  const resize = () => {
    const width = canvas.clientWidth || window.innerWidth
    const height = canvas.clientHeight || window.innerHeight
    const maxRatio = width < 640 ? 1.25 : 1.5
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxRatio))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    // Sun on the right (the left side is under the sidebar), kept on screen on narrow viewports
    const halfWidth = SUN_DISTANCE * Math.tan((FOV * Math.PI) / 360) * camera.aspect
    sun.position.set(Math.min(60, halfWidth * 0.72), 20, -SUN_DISTANCE)
  }

  let frame = 0
  let last = performance.now()
  let skip = false
  let firstFrame = true

  const render = () => {
    renderer.render(scene, camera)
    if (firstFrame) {
      firstFrame = false
      onFirstFrame?.()
    }
  }

  const loop = (now) => {
    frame = requestAnimationFrame(loop)
    if (document.hidden) {
      last = now
      return
    }
    // Every other frame once nothing has moved for a while
    if (now - lastInput > IDLE_AFTER && (skip = !skip)) return
    update(Math.min((now - last) / 1000, 0.1))
    last = now
    render()
  }

  // Still frame: redraw only when something changes
  const redraw = () => {
    update(0)
    render()
  }

  applyTheme()
  resize()

  const themeObserver = new MutationObserver(() => {
    applyTheme()
    if (reduceMotion) redraw()
  })
  themeObserver.observe(root, { attributes: true, attributeFilter: ['class'] })

  const onResize = () => {
    resize()
    if (reduceMotion) redraw()
  }
  window.addEventListener('resize', onResize)

  if (reduceMotion) {
    redraw()
  } else {
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    update(0)
    render()
    frame = requestAnimationFrame(loop)
  }

  return {
    destroy() {
      cancelAnimationFrame(frame)
      themeObserver.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('scroll', onScroll)
      trees.dispose()
      for (const item of disposables) item.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
