// 🌅 Synthwave neon ocean (framework-agnostic, testable on its own).
//
// A striped sun sits on the horizon over a sea drawn as glowing lines of constant
// depth. The sea is a real height field: a 2D wave equation solved on a grid laid on
// the water (world coordinates, so ripples shrink with distance like real ones). A
// click drops a stone (a ring spreads out), moving the pointer over the water leaves a
// light wake. A sponge layer on the grid's borders absorbs the waves, so nothing bounces
// back and the sea settles to its slow swell.
//
// Rendering (WebGL2, two passes, no library):
//   1. scene: sky, sun and sea. Each sea pixel finds the wavy surface along its view
//      ray (fixed-point on the height), draws the depth lines there (anti-aliased, fading
//      into a haze where they get denser than the pixels) and reflects the sky about the
//      surface normal: the sun's reflection, stripes included, wobbles with the waves.
//   2. post: a slight chromatic aberration towards the edges and an animated VHS grain.
//
// Usage: const sea = startSynthwaveEngine(canvas); … sea.destroy()

// 🎯 Scene (lengths in world units: the camera sits CAM above the water, and the
// bottom of the screen looks at the water 1 unit ahead)
const HORIZON = 0.52          // horizon, × viewport height from the top
const CAM = 1 - HORIZON       // camera height (so depth is 1 at the bottom of the screen)
const Z_NEAR = 0.85           // simulated water, depth range (beyond: swell only)
const Z_FAR = 6
const LINE_DZ = 0.1           // depth between two sea lines

// 🎯 Waves (grid units: cells and 1/60 s steps)
const CELL = 0.028            // min cell size (world), grows to cap the cell count
const MAX_CELLS = 72000
const WAVE_C2 = 0.12          // (speed in cells per step)², < 0.5 for stability
const DAMPING = 0.996         // amplitude kept per step: a ripple fades in ~4 s
const SPONGE = 12             // cells of absorbing border
const MAX_HEIGHT = 0.25       // clamp (world), keeps the surface sane under click spam

// 🎯 Pointer (sizes scale with depth so a ripple looks alike anywhere on screen)
const DROP_RADIUS = 0.05      // × depth
const DROP_DEPTH = 0.045      // × depth (a dip: the ring comes back up around it)
const WAKE_RADIUS = 0.035     // × depth
const WAKE = 0.0012           // × depth, per step, at full pointer speed
const WAKE_FULL_SPEED = 30    // px per step

const SCENE_VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const SCENE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_height;
uniform vec4 u_domain;    // xMin, zMin, xSpan, zSpan
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_cell;
uniform float u_px;       // canvas px per CSS px

const float HORIZON = ${HORIZON.toFixed(4)};
const float CAM = ${CAM.toFixed(4)};
const float LINE_DZ = ${LINE_DZ.toFixed(4)};
const vec2 SUN = vec2(0.0, 0.11);
const float SUN_R = 0.19;

// Two accents only: magenta and cyan, over a violet night (or a pale dusk)
vec3 magenta() { return mix(vec3(0.83, 0.0, 0.62), vec3(1.0, 0.17, 0.84), u_dark); }
vec3 cyan() { return mix(vec3(0.0, 0.62, 0.84), vec3(0.0, 0.94, 1.0), u_dark); }

// Light emitted on top of a colour: added at night, blended in by day (no burn to white)
vec3 glow(vec3 c, vec3 g, float a) {
  return mix(mix(c, g, clamp(a, 0.0, 1.0)), c + g * a, u_dark);
}

// Thin bright seam on the horizon with a soft glow (dpx: CSS px from it)
vec3 seam(vec3 c, float dpx) {
  return glow(c, magenta(), (exp(-dpx / 1.1) * 0.8 + exp(-dpx / 9.0) * 0.18) * mix(0.7, 1.0, u_dark));
}

// Sky gradient in tangent coordinates (x right, y up, horizon at 0)
vec3 skyBase(vec2 q) {
  float t = clamp(q.y / 0.6, 0.0, 1.0);
  vec3 top = mix(vec3(0.90, 0.86, 1.0), vec3(0.02, 0.004, 0.06), u_dark);
  vec3 low = mix(vec3(1.0, 0.80, 0.91), vec3(0.17, 0.03, 0.25), u_dark);
  return glow(mix(low, top, sqrt(t)), magenta(), exp(-max(q.y, 0.0) * 14.0) * mix(0.12, 0.22, u_dark));
}

// Sky with the sun: rgb + sun coverage
vec4 sky(vec2 q, float aa) {
  vec3 col = skyBase(q);

  // Sun: cyan at the top, magenta at the bottom, its lower half cut by stripes
  // that widen towards the horizon
  vec2 d = q - SUN;
  float edge = length(d) - SUN_R;
  float disc = 1.0 - smoothstep(-aa, aa, edge);
  float below = clamp(-d.y / SUN_R, 0.0, 1.0);
  float period = SUN_R * 0.15;
  float gap = mix(0.04, 0.62, below);
  float phase = fract(-d.y / period);
  float cut = smoothstep(1.0 - gap - aa / period, 1.0 - gap, phase) * step(0.08, below);
  disc *= 1.0 - cut;
  vec3 sunCol = mix(magenta(), cyan(), smoothstep(-SUN_R, SUN_R * 1.1, d.y));
  float halo = exp(-max(edge, 0.0) * 10.0) * mix(0.18, 0.3, u_dark);
  col = glow(col, magenta(), halo * (1.0 - disc));
  col = mix(col, sunCol, disc);
  return vec4(col, disc);
}

float heightAt(vec2 w) {
  vec2 uv = (w - u_domain.xy) / u_domain.zw;
  float fade = smoothstep(0.0, 0.06, uv.x) * smoothstep(1.0, 0.94, uv.x)
             * smoothstep(0.0, 0.04, uv.y) * smoothstep(1.0, 0.9, uv.y);
  float sim = texture(u_height, clamp(uv, 0.0, 1.0)).r * fade;
  // Slow swell rolling in towards the viewer
  float swell = (0.0035 * sin(w.y * 9.0 + w.x * 1.3 + u_time * 1.2)
               + 0.0018 * sin(w.y * 13.0 - w.x * 3.1 + u_time * 1.7))
              / (1.0 + w.y * w.y * 0.15);
  return sim + swell;
}

void main() {
  float H = u_res.y;
  vec2 fc = gl_FragCoord.xy;
  vec2 p = vec2((fc.x - 0.5 * u_res.x) / H, (fc.y - (1.0 - HORIZON) * H) / H);
  float pixel = 1.0 / H;

  if (p.y >= 0.0) {
    vec3 col = sky(p, pixel).rgb;
    // Horizon: a thin bright seam with a soft glow
    outColor = vec4(seam(col, p.y * H / u_px), 1.0);
    return;
  }

  // ── Sea: find the wavy surface along this pixel's view ray ──
  float s = -p.y;
  float z = CAM / s;
  float h = heightAt(vec2(p.x * z, z));
  z = (CAM - h) / s;
  h = heightAt(vec2(p.x * z, z));
  z = (CAM - h) / s;
  vec2 w = vec2(p.x * z, z);
  h = heightAt(w);

  float e = u_cell;
  float dhx = (heightAt(w + vec2(e, 0.0)) - heightAt(w - vec2(e, 0.0))) / (2.0 * e);
  float dhz = (heightAt(w + vec2(0.0, e)) - heightAt(w - vec2(0.0, e))) / (2.0 * e);
  vec3 n = normalize(vec3(-dhx, 1.0, -dhz));
  vec3 view = normalize(vec3(w.x, h - CAM, w.y));
  vec3 r = reflect(view, n);
  vec4 refl = r.y > 0.0 ? sky(r.xy / max(r.z, 1e-3), 0.02 + 0.006 * z) : vec4(magenta() * 0.2, 0.0);

  // Depth lines, anti-aliased in screen space; where they crowd, they melt into a haze
  float L = z / LINE_DZ;
  float fw = max(fwidth(L), 1e-5);
  float dist = abs(fract(L + 0.5) - 0.5) / fw / u_px;          // CSS px to the line
  float thick = clamp(1.7 / z, 0.75, 1.8);
  float core = 1.0 - smoothstep(thick * 0.5, thick * 0.5 + 1.0, dist);
  float density = fw * u_px;                                   // lines per CSS px
  float haloAmp = mix(0.18, 0.4, u_dark);
  float haloW = clamp(0.3 / density, 0.4, 3.0);                // halos must not pile up
  float halo = exp(-dist / haloW) * haloAmp;
  // Mean of the line pattern over a period, what it melts into as lines crowd
  // (switch before the anti-aliased edges touch, or the crowd turns into a solid band)
  float mean = min((thick + 2.0 * haloW * haloAmp) * density, 0.6);
  float far = smoothstep(0.15, 0.5, density);
  float line = mix(core + halo, mean, far) * (1.0 - 0.25 * far);   // the distance dims

  // Faces turned to the sun catch more light: the rings show up
  float lit = clamp(1.0 - dhz * 9.0 + dhx * 1.5, 0.35, 2.2);

  vec3 seaBase = mix(vec3(0.95, 0.85, 0.95), vec3(0.025, 0.006, 0.06), u_dark);
  vec3 lineCol = mix(mix(vec3(0.42, 0.04, 0.48), magenta(), 0.7), magenta(), u_dark);
  lineCol = mix(lineCol, refl.rgb * mix(1.0, 1.25, u_dark), refl.a);
  vec3 col = glow(seaBase, refl.rgb, refl.a * mix(0.14, 0.12, u_dark));   // glare under the sun
  float shade = mix(0.35, 0.8, u_dark);
  col = mix(col, lineCol * mix(1.0, lit, shade), clamp(line * mix(1.0, lit, shade * 0.6), 0.0, 1.0));

  // Haze towards the horizon
  vec3 haze = skyBase(vec2(p.x, 0.0));
  col = mix(col, haze, smoothstep(3.0, 25.0, z) * 0.8);
  outColor = vec4(seam(col, s * H / u_px), 1.0);
}`

const POST_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_scene;
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_effects;

// Integer hash (no row / column structure, unlike the usual fract-sin tricks)
float hash(uvec3 v) {
  uint h = v.x * 1597334677u ^ v.y * 3812015801u ^ v.z * 2654435761u;
  h ^= h >> 16; h *= 0x7feb352du;
  h ^= h >> 15; h *= 0x846ca68bu;
  h ^= h >> 16;
  return float(h) / 4294967295.0;
}

void main() {
  // Chromatic aberration, nil at the centre, ~2 px at the corners
  vec2 c = v_uv - 0.5;
  vec2 off = c * dot(c, c) * 0.006 * u_effects;
  vec3 col;
  col.r = texture(u_scene, v_uv + off).r;
  col.g = texture(u_scene, v_uv).g;
  col.b = texture(u_scene, v_uv - off).b;
  // VHS grain, re-rolled 24 times a second
  float frame = floor(u_time * 24.0);
  float g = hash(uvec3(uvec2(gl_FragCoord.xy), uint(frame))) - 0.5;
  col += g * mix(0.035, 0.05, u_dark) * u_effects;
  outColor = vec4(col, 1.0);
}`

const compile = (gl, kind, source) => {
  const shader = gl.createShader(kind)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Synthwave shader: ${log}`)
  }
  return shader
}

const link = (gl, vertex, fragment) => {
  const program = gl.createProgram()
  const vs = compile(gl, gl.VERTEX_SHADER, vertex)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment)
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.bindAttribLocation(program, 0, 'a_pos')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Synthwave program: ${gl.getProgramInfoLog(program)}`)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  return program
}

/**
 * The water: a damped 2D wave equation on a grid over [xMin, xMin + nx·cell] ×
 * [Z_NEAR, Z_FAR], with absorbing borders. Pure JS, no DOM.
 */
export function createWater(aspect) {
  const xHalf = (aspect / 2) * Z_FAR * 1.04
  const area = 2 * xHalf * (Z_FAR - Z_NEAR)
  const cell = Math.max(CELL, Math.sqrt(area / MAX_CELLS))
  const nx = Math.ceil((2 * xHalf) / cell)
  const nz = Math.ceil((Z_FAR - Z_NEAR) / cell)
  const xMin = -xHalf
  let cur = new Float32Array(nx * nz)
  let prev = new Float32Array(nx * nz)

  // Damping per cell: plain water inside, a smooth ramp to still water on the borders
  const damp = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const edge = Math.min(i, nx - 1 - i, j, nz - 1 - j)
      const k = Math.max(0, 1 - edge / SPONGE)
      damp[j * nx + i] = DAMPING * (1 - 0.12 * k * k)
    }
  }

  const step = () => {
    for (let j = 1; j < nz - 1; j++) {
      const row = j * nx
      for (let i = 1; i < nx - 1; i++) {
        const k = row + i
        const c = cur[k]
        const lap = cur[k - 1] + cur[k + 1] + cur[k - nx] + cur[k + nx] - 4 * c
        let v = (2 * c - prev[k] + WAVE_C2 * lap) * damp[k]
        if (v > MAX_HEIGHT) v = MAX_HEIGHT
        else if (v < -MAX_HEIGHT) v = -MAX_HEIGHT
        prev[k] = v
      }
    }
    const t = cur
    cur = prev
    prev = t
  }

  /** Adds a Gaussian bump; `still`: as a shape at rest (both time levels), else as a push */
  const stamp = (x, z, radius, amount, still) => {
    const r = Math.max(radius, cell * 1.5)
    const ci = (x - xMin) / cell
    const cj = (z - Z_NEAR) / cell
    const reach = Math.ceil((2.5 * r) / cell)
    const i0 = Math.max(1, Math.floor(ci - reach))
    const i1 = Math.min(nx - 2, Math.ceil(ci + reach))
    const j0 = Math.max(1, Math.floor(cj - reach))
    const j1 = Math.min(nz - 2, Math.ceil(cj + reach))
    const inv = (cell * cell) / (r * r)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const g = amount * Math.exp(-((i - ci) ** 2 + (j - cj) ** 2) * inv)
        const k = j * nx + i
        cur[k] += g
        if (still) prev[k] += g
      }
    }
  }

  return {
    nx, nz, cell, xMin, zMin: Z_NEAR, xSpan: nx * cell, zSpan: nz * cell,
    get heights() { return cur },
    step,
    stamp,
    /** Interpolated height at (x, z), 0 off the grid */
    heightAt(x, z) {
      const fi = (x - xMin) / cell - 0.5
      const fj = (z - Z_NEAR) / cell - 0.5
      const i = Math.floor(fi)
      const j = Math.floor(fj)
      if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return 0
      const a = fi - i
      const b = fj - j
      const k = j * nx + i
      return (cur[k] * (1 - a) + cur[k + 1] * a) * (1 - b) + (cur[k + nx] * (1 - a) + cur[k + nx + 1] * a) * b
    },
    energy() {
      let e = 0
      for (let k = 0; k < cur.length; k++) {
        const v = cur[k] - prev[k]
        e += v * v + cur[k] * cur[k] * 0.05
      }
      return e / cur.length
    },
  }
}

/** Screen point (CSS px) → water point (x, z), or null above the horizon / off the grid */
export function screenToWater(px, py, w, h) {
  const s = py / h - HORIZON
  if (s < 0.015) return null
  const z = CAM / s
  if (z < Z_NEAR || z > Z_FAR) return null
  return { x: ((px - w / 2) / h) * z, z }
}

/**
 * Starts the background on `canvas`. Throws if WebGL2 is unavailable.
 * `effects: false` drops the grain and the aberration (used to render the poster).
 * `onFirstFrame` is called once the first frame is on screen.
 * @param {HTMLCanvasElement} canvas
 * @param {{ reduceMotion?: boolean, resolutionScale?: number, effects?: boolean, onFirstFrame?: () => void }} [options]
 */
export function startSynthwaveEngine(canvas, options = {}) {
  const { reduceMotion = false, resolutionScale = 1, effects = true, onFirstFrame } = options
  const root = document.documentElement
  const isDark = () => root.classList.contains('dark')

  // ── WebGL ──
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' })
  if (!gl) throw new Error('WebGL2 unavailable')
  const scene = link(gl, SCENE_VERTEX, SCENE_FRAGMENT)
  const post = link(gl, SCENE_VERTEX, POST_FRAGMENT)
  const su = Object.fromEntries(
    ['u_height', 'u_domain', 'u_res', 'u_time', 'u_dark', 'u_cell', 'u_px'].map((k) => [k, gl.getUniformLocation(scene, k)]),
  )
  const pu = Object.fromEntries(
    ['u_scene', 'u_res', 'u_time', 'u_dark', 'u_effects'].map((k) => [k, gl.getUniformLocation(post, k)]),
  )

  const triangle = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const heightTex = gl.createTexture()
  const sceneTex = gl.createTexture()
  const fbo = gl.createFramebuffer()
  const setFilter = (tex) => {
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  setFilter(heightTex)
  setFilter(sceneTex)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

  // ── State ──
  let water = null
  let w = 0
  let h = 0
  let dark = isDark() ? 1 : 0
  const pointer = { x: 0, y: 0, active: false, lastX: 0, lastY: 0 }
  let firstFrame = true
  let sized = false

  const ripple = (px, py) => {
    const at = screenToWater(px, py, w, h)
    if (!at || !water) return false
    water.stamp(at.x, at.z, DROP_RADIUS * at.z, -DROP_DEPTH * at.z, true)
    return true
  }

  const step = () => {
    if (pointer.active) {
      const moved = Math.hypot(pointer.x - pointer.lastX, pointer.y - pointer.lastY)
      const at = moved > 0.5 ? screenToWater(pointer.x, pointer.y, w, h) : null
      if (at) {
        const speed = Math.min(1, moved / WAKE_FULL_SPEED)
        water.stamp(at.x, at.z, WAKE_RADIUS * at.z, -WAKE * at.z * speed, false)
      }
    }
    pointer.lastX = pointer.x
    pointer.lastY = pointer.y
    water.step()
  }

  const draw = (t) => {
    // 1. Scene into the offscreen texture
    gl.bindTexture(gl.TEXTURE_2D, heightTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, water.nx, water.nz, 0, gl.RED, gl.FLOAT, water.heights)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(scene)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, heightTex)
    gl.uniform1i(su.u_height, 0)
    gl.uniform4f(su.u_domain, water.xMin, water.zMin, water.xSpan, water.zSpan)
    gl.uniform2f(su.u_res, canvas.width, canvas.height)
    gl.uniform1f(su.u_time, t)
    gl.uniform1f(su.u_dark, dark)
    gl.uniform1f(su.u_cell, water.cell)
    gl.uniform1f(su.u_px, canvas.height / h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // 2. Post: aberration + grain onto the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(post)
    gl.bindTexture(gl.TEXTURE_2D, sceneTex)
    gl.uniform1i(pu.u_scene, 0)
    gl.uniform2f(pu.u_res, canvas.width, canvas.height)
    gl.uniform1f(pu.u_time, t)
    gl.uniform1f(pu.u_dark, dark)
    gl.uniform1f(pu.u_effects, effects ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (firstFrame) {
      firstFrame = false
      onFirstFrame?.()
    }
  }

  /**
   * Sizes from the canvas box (CSS px). The canvas is 100lvh tall (the viewport with the
   * mobile toolbars hidden), so their sliding changes nothing; and since resizing a canvas
   * clears it, nothing is touched when the size is the same. Returns whether it changed.
   */
  const resize = () => {
    const vw = canvas.clientWidth || window.innerWidth
    const vh = canvas.clientHeight || window.innerHeight
    const scale = Math.min(window.devicePixelRatio || 1, 1.5) * resolutionScale
    const cw = Math.max(1, Math.floor(vw * scale))
    const ch = Math.max(1, Math.floor(vh * scale))
    if (sized && cw === canvas.width && ch === canvas.height) return false
    sized = true
    const prevAspect = w / h
    w = vw
    h = vh
    canvas.width = cw
    canvas.height = ch
    gl.bindTexture(gl.TEXTURE_2D, sceneTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    // New water on a real layout change; mobile toolbars only nudge the height
    if (!water || Math.abs(w / h - prevAspect) > prevAspect * 0.15) water = createWater(w / h)
    return true
  }

  const onPointerMove = (e) => {
    pointer.x = e.clientX
    pointer.y = e.clientY
    if (!pointer.active) {
      pointer.lastX = pointer.x
      pointer.lastY = pointer.y
    }
    pointer.active = e.pointerType === 'mouse'
  }
  const onPointerDown = (e) => {
    pointer.x = pointer.lastX = e.clientX
    pointer.y = pointer.lastY = e.clientY
    ripple(e.clientX, e.clientY)
  }
  const onPointerLeave = () => {
    pointer.active = false
  }

  // ── Loop: fixed 60 Hz physics (at most 2 steps per frame), one render per frame ──
  const STEP = 1000 / 60
  const startT = 20
  const startNow = performance.now()
  let last = startNow
  let acc = 0
  let frame = 0
  const stats = { frames: 0, frameMs: 0, stepMs: 0 }

  const loop = (now) => {
    const elapsed = now - last
    last = now
    acc = Math.min(acc + elapsed, STEP * 2)
    while (acc >= STEP) {
      const s0 = performance.now()
      step()
      stats.stepMs = stats.stepMs * 0.9 + (performance.now() - s0) * 0.1
      acc -= STEP
    }
    draw(startT + (now - startNow) / 1000)
    stats.frames++
    stats.frameMs = stats.frameMs * 0.9 + elapsed * 0.1
    frame = requestAnimationFrame(loop)
  }

  const observer = new MutationObserver(() => {
    dark = isDark() ? 1 : 0
    if (reduceMotion) draw(startT)
  })
  observer.observe(root, { attributes: true, attributeFilter: ['class'] })

  const onResize = () => {
    if (resize() && reduceMotion) draw(startT)
  }
  window.addEventListener('resize', onResize)
  resize()

  if (reduceMotion) {
    draw(startT)
  } else {
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('blur', onPointerLeave)
    root.addEventListener('pointerleave', onPointerLeave)
    frame = requestAnimationFrame(loop)
  }

  return {
    // Exposed for tests / tuning
    get water() { return water },
    pointer,
    stats,
    step,
    draw,
    ripple,
    /** Mean wave energy of the simulated water */
    energy() { return water.energy() },
    /** Water height under a screen point (CSS px), 0 above the horizon */
    heightAt(px, py) {
      const at = screenToWater(px, py, w, h)
      return at ? water.heightAt(at.x, at.z) : 0
    },
    destroy() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('blur', onPointerLeave)
      root.removeEventListener('pointerleave', onPointerLeave)
      gl.deleteProgram(scene)
      gl.deleteProgram(post)
      gl.deleteBuffer(triangle)
      gl.deleteTexture(heightTex)
      gl.deleteTexture(sceneTex)
      gl.deleteFramebuffer(fbo)
    },
  }
}
