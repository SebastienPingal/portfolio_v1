// 💿 Y2K liquid chrome ink (framework-agnostic, testable on its own).
//
// The ink is a 2D particle fluid (double density relaxation, Clavet et al. 2005):
// surface tension holds pools together, thin streams stretch and snap into droplets,
// droplets merge back. Nothing floats: at rest the ink lies still on an invisible
// page. The pointer pushes it away (and drags it a little along its path), and every
// particle slowly springs back to where it was laid down, so the composition recovers.
//
// Rendering (WebGL, two passes, no library):
//   1. every particle splats a narrow and a wide kernel into a half-float field texture
//   2. a full-screen pass turns the field into a liquid surface: the narrow field gives
//      a crisp outline and a rounded rim, the wide field a gentle dome over the pools.
//      The normal reflects a contrasted photo studio (dark bands that follow the
//      curvature, black contours, Fresnel rim, per-channel split for the holo fringe).
//
// Usage: const chrome = startChromeEngine(canvas); … chrome.destroy()

// 🎯 Fluid (lengths in units of the interaction radius H, time in 1/60 s steps)
const H_SCALE = 0.02          // H, × viewport height (grows on big screens to cap the count)
const SPACING = 0.55          // rest spacing of the laid-down ink, × H
const REST_DENSITY = 1.25     // matches the laid-down packing, so the ink starts at rest
const STIFFNESS = 0.3
const NEAR_STIFFNESS = 0.4
const DAMPING = 0.94          // velocity kept per step: thick ink, no drifting
const HOME = 0.0006           // spring back to the laid-down position (per step²)
const HOME_PULL = 0.025       // then a firmer pull (share of the gap per step), strong enough to
const HOME_DELAY = [45, 260]  // tear ink out of the clumps it was pushed into, easing in over these
                              // steps after the pointer last touched it: the ink lingers, then returns
const MAX_SPEED = 0.6         // × H per step, keeps the solver stable
const MAX_PARTICLES = 3200

// 🎯 Pointer
const PUSH_RADIUS = 0.075     // × viewport height
const PUSH = 0.14             // × H per step², at the pointer centre
const DRAG = 0.22             // share of the pointer's velocity given to the ink under it

// 🎯 Rendering
const FIELD_SCALE = 0.5       // field texture size / canvas size
const NARROW = 2.6            // narrow kernel radius, × rest spacing (wide enough to smooth out the particles)
const WIDE = 5                // wide kernel radius, × rest spacing
const THRESHOLD = 1.4         // narrow field value at the ink's outline (a lone particle peaks at 1: drops need 2+)
const RIM_WIDTH = 1.4         // narrow field range over which the rim rounds off
const RIM_HEIGHT = 1.2        // × rest spacing
const DOME = 11               // × rest spacing: height of the rounded pools (wide field profile)
const DOME_SOFT = 5           // wide field value over which the dome rounds off
const SWELL = 0.35            // slow undulation of the pools' surface (slope)

// 🎨 Ink composition: one gestural brush stroke across the middle of the page, drawn
// at random on each load. Its centreline sweeps, then curls (hooks, loops) at a few
// random places, and is fitted into this share of the viewport; its thickness swells
// and pinches along the way.
const STROKE_FIT = [0.84, 0.7]    // max share of the viewport's width, height
const STROKE_WIDTH = [0.05, 0.08] // max half-width, × the viewport's shorter side

const mulberry32 = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * Lays the ink out at the given spacing; returns home positions. `seed` picks the stroke.
 * The ink is laid in rows that follow the stroke's outline (not a fixed grid), so its
 * edges are smooth curves from the start: the outermost rows sit exactly on them.
 */
export function layInk(w, h, spacing, seed = 1) {
  const rand = mulberry32(seed)
  const between = (lo, hi) => lo + rand() * (hi - lo)
  const sign = () => (rand() < 0.5 ? -1 : 1)
  const m = Math.min(w, h)
  const PARTS = 160

  // Centreline, unit length, starting along the screen's long side: a sweep, a wobble,
  // and a few sharp turns (a turn of more than half a circle makes a hook or a loop)
  const heading = (w >= h ? 0 : Math.PI / 2) + between(-0.6, 0.6)
  const bend = sign() * between(0.3, 1.2)
  const w1 = between(0.15, 0.45)
  const f1 = between(0.8, 2)
  const p1 = rand() * 6.28
  const turns = []
  const count = 2 + Math.floor(rand() * 3)
  for (let k = 0; k < count; k++) {
    turns.push({ at: (k + between(0.2, 0.8)) / count, amount: sign() * between(1.4, 4.6), width: between(0.025, 0.07) })
  }
  const pts = [[0, 0]]
  for (let p = 0; p < PARTS; p++) {
    const t = (p + 0.5) / PARTS
    let angle = heading + bend * (t - 0.5) + w1 * Math.sin(2 * Math.PI * f1 * t + p1)
    turns.forEach(({ at, amount, width }) => {
      angle += amount * 0.5 * (1 + Math.tanh((t - at) / width))
    })
    const [x0, y0] = pts[p]
    pts.push([x0 + Math.cos(angle) / PARTS, y0 + Math.sin(angle) / PARTS])
  }

  // Fit into the middle of the screen, turned a quarter turn if that lets it fill more
  const fit = (points) => {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    points.forEach(([px, py]) => {
      minX = Math.min(minX, px)
      maxX = Math.max(maxX, px)
      minY = Math.min(minY, py)
      maxY = Math.max(maxY, py)
    })
    const scale = Math.min((STROKE_FIT[0] * w) / Math.max(1e-3, maxX - minX), (STROKE_FIT[1] * h) / Math.max(1e-3, maxY - minY), 2.4 * Math.max(w, h))
    return { points, scale, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
  }
  const straight = fit(pts)
  const turned = fit(pts.map(([px, py]) => [-py, px]))
  const { points, scale, cx, cy } = turned.scale > straight.scale * 1.15 ? turned : straight
  const at = ([px, py]) => [w / 2 + (px - cx) * scale, h / 2 + (py - cy) * scale]

  // Thickness: a heavy start thinning to a tail (or the reverse), with pressure pulses
  const maxR = between(STROKE_WIDTH[0], STROKE_WIDTH[1]) * m
  const flip = rand() < 0.5
  const pf = between(2, 4.5)
  const pp = rand() * 6.28
  const pa = between(0.25, 0.5)
  const radius = (t) => {
    const u = flip ? 1 - t : t
    const ends = Math.pow(Math.sin(Math.PI * (0.03 + 0.94 * u)), 0.45) * (1 - 0.55 * u)
    return Math.max(spacing * 0.9, maxR * ends * (1 - pa + pa * Math.sin(2 * Math.PI * pf * t + pp)))
  }

  // Centreline on screen, its radius and unit normal at each vertex
  const cx0 = []
  const cy0 = []
  const rad = []
  points.forEach((pt, p) => {
    const [px, py] = at(pt)
    cx0.push(px)
    cy0.push(py)
    rad.push(radius(p / PARTS))
  })
  const nx = []
  const ny = []
  for (let p = 0; p <= PARTS; p++) {
    const a = Math.max(0, p - 1)
    const b = Math.min(PARTS, p + 1)
    const tx = cx0[b] - cx0[a]
    const ty = cy0[b] - cy0[a]
    const l = Math.hypot(tx, ty) || 1
    nx.push(-ty / l)
    ny.push(tx / l)
  }

  // Rows at fractions of the half-width, outermost first, each sampled finely along the
  // stroke; a sample is kept only if no ink lies closer than `gap` (spatial hash)
  const gap = spacing * 0.86
  const cell = gap
  const grid = new Map()
  const homes = []
  const tryPlace = (x, y) => {
    const gx = Math.floor(x / cell)
    const gy = Math.floor(y / cell)
    for (let j = gy - 1; j <= gy + 1; j++) {
      for (let i = gx - 1; i <= gx + 1; i++) {
        const bucket = grid.get(i * 73856093 + j * 19349663)
        if (!bucket) continue
        for (let k = 0; k < bucket.length; k++) {
          const q = bucket[k]
          if ((homes[q] - x) ** 2 + (homes[q + 1] - y) ** 2 < gap * gap) return
        }
      }
    }
    const key = gx * 73856093 + gy * 19349663
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key).push(homes.length)
    homes.push(x, y)
  }
  const half = Math.max(1, Math.round((2 * Math.max(...rad) - spacing) / spacing / 2))
  const fractions = []
  for (let k = half; k >= 0; k--) {
    fractions.push(k / half)
    if (k) fractions.push(-k / half)
  }
  const step = spacing * 0.25
  fractions.forEach((f) => {
    for (let p = 0; p < PARTS; p++) {
      const ox = (r, q) => cx0[q] + nx[q] * f * Math.max(0, r - spacing / 2)
      const oy = (r, q) => cy0[q] + ny[q] * f * Math.max(0, r - spacing / 2)
      const ax = ox(rad[p], p)
      const ay = oy(rad[p], p)
      const bx = ox(rad[p + 1], p + 1)
      const by = oy(rad[p + 1], p + 1)
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step))
      for (let k = 0; k < n; k++) tryPlace(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)
    }
    tryPlace(cx0[PARTS] + nx[PARTS] * f * Math.max(0, rad[PARTS] - spacing / 2), cy0[PARTS] + ny[PARTS] * f * Math.max(0, rad[PARTS] - spacing / 2))
  })
  return new Float32Array(homes)
}

// ── Shaders ──
const SPLAT_VERTEX = `
attribute vec2 a_pos;      // css px, y down
uniform vec2 u_view;       // css viewport size
uniform float u_size;      // point size in field texels
void main() {
  vec2 c = a_pos / u_view * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
  gl_PointSize = u_size;
}
`

const SPLAT_FRAGMENT = `
precision highp float;
uniform float u_inner;     // narrow kernel radius / point radius
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float wide = 1.0 - r2;
  float ri = r2 / (u_inner * u_inner);
  float narrow = ri < 1.0 ? (1.0 - ri) * (1.0 - ri) * (1.0 - ri) : 0.0;
  gl_FragColor = vec4(narrow, wide * wide * wide, 0.0, 0.0);
}
`

const SCREEN_VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const SCREEN_FRAGMENT = `
precision highp float;
uniform sampler2D u_field;
uniform vec2 u_fieldRes;
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_spacing;   // rest spacing in field texels

const float PI = 3.14159265;
const float T = ${THRESHOLD.toFixed(2)};
const float W = ${RIM_WIDTH.toFixed(2)};
const float DOME_SOFT = ${DOME_SOFT.toFixed(2)};

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

// Manual bilinear filtering (half-float textures are not always filterable)
vec2 fieldAt(vec2 t) {
  vec2 p = t - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 a = (i + 0.5) / u_fieldRes;
  vec2 o = 1.0 / u_fieldRes;
  vec2 s00 = texture2D(u_field, a).rg;
  vec2 s10 = texture2D(u_field, a + vec2(o.x, 0.0)).rg;
  vec2 s01 = texture2D(u_field, a + vec2(0.0, o.y)).rg;
  vec2 s11 = texture2D(u_field, a + o).rg;
  return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
}

float band(float x, float c, float w) { return 1.0 - smoothstep(w * 0.4, w, abs(x - c)); }

// Photo studio reflected by the chrome. r: reflected direction in view space
// (z towards the viewer). The studio turns slowly so the reflections slide.
float studio(vec3 r, float t) {
  float back = mix(0.08, 1.0, smoothstep(-0.9, -0.35, r.z)); // dark back wall: black contours
  vec2 xz = rot(t * 0.11) * r.xz;
  float x = xz.x;
  float y = r.y + 0.14 * x + 0.24;
  float v = mix(mix(0.5, 0.2, smoothstep(-0.05, -0.3, y)), mix(0.72, 1.0, smoothstep(0.1, 0.9, y)), smoothstep(-0.01, 0.01, y));
  v = mix(v, 0.72, band(y, -0.55, 0.22));                         // light floor reflection
  v -= band(y, 0.38, 0.1) * 0.62;                                 // dark band across the ceiling
  v -= band(y, -0.85, 0.2) * 0.3;                                 // dark band low down
  v += band(y, 0.025, 0.035) * 0.3;                               // razor horizon
  v += band(x, 0.55, 0.18) * smoothstep(-0.35, -0.1, y) * 0.55;   // soft vertical strip light
  v += band(y, 0.64, 0.14) * 0.35;                                // soft horizontal strip light
  return clamp(v, 0.0, 1.4) * back;
}

vec3 chrome(vec3 n, float t, float dark) {
  // Per-channel tilt split: the oily rainbow fringe on contrasted edges
  vec3 I = vec3(0.0, 0.0, -1.0);
  vec3 rR = reflect(I, normalize(vec3(n.xy * 1.07, n.z)));
  vec3 rG = reflect(I, n);
  vec3 rB = reflect(I, normalize(vec3(n.xy * 0.93, n.z)));
  vec3 col = vec3(studio(rR, t), studio(rG, t), studio(rB, t));
  // Thin holographic film over the silver
  vec3 film = 0.5 + 0.5 * cos(6.2831 * (n.z * 1.4 + rG.x * 0.35 + t * 0.03 + vec3(0.0, 0.33, 0.67)));
  col = mix(col, col * (0.62 + 0.76 * film), 0.2);
  col *= vec3(0.96, 0.98, 1.03);
  // Fresnel rim, then a hard key-light hotspot
  col = mix(col, vec3(1.0), pow(1.0 - n.z, 5.0) * mix(0.45, 0.7, dark));
  col += pow(max(dot(rG, normalize(vec3(-0.45, 0.62, 0.64))), 0.0), 140.0) * 1.2;
  return col;
}

// Black lacquered ink: a dark mirror where only the studio lights survive, with an oily
// rainbow sheen on the slopes
vec3 blackInk(vec3 n, float t) {
  vec3 I = vec3(0.0, 0.0, -1.0);
  vec3 rR = reflect(I, normalize(vec3(n.xy * 1.07, n.z)));
  vec3 rG = reflect(I, n);
  vec3 rB = reflect(I, normalize(vec3(n.xy * 0.93, n.z)));
  vec3 col = vec3(studio(rR, t), studio(rG, t), studio(rB, t));
  col = pow(col / 1.4, vec3(3.0)) * 1.1;
  float edge = 1.0 - n.z;
  vec3 film = 0.5 + 0.5 * cos(6.2831 * (n.z * 1.8 + rG.x * 0.5 + t * 0.03 + vec3(0.0, 0.33, 0.67)));
  col += film * (0.03 + 0.3 * smoothstep(0.02, 0.4, edge) * (1.0 - smoothstep(0.6, 0.95, edge)));
  col += vec3(0.02, 0.02, 0.025);
  col = mix(col, vec3(0.9), pow(edge, 5.0) * 0.3);
  col += pow(max(dot(rG, normalize(vec3(-0.45, 0.62, 0.64))), 0.0), 140.0) * 1.2;
  return col;
}

float sparkle(vec2 d, float size) {
  d /= size;
  float ax = abs(d.x);
  float ay = abs(d.y);
  float body = 1.0 - smoothstep(0.55, 1.0, sqrt(ax) + sqrt(ay));
  float spikes = exp(-ay * 55.0) * exp(-ax * 2.2) + exp(-ax * 55.0) * exp(-ay * 2.2);
  vec2 q = vec2(d.x + d.y, d.x - d.y) * 0.7071;
  float diag = (exp(-abs(q.y) * 70.0) * exp(-abs(q.x) * 5.0) + exp(-abs(q.x) * 70.0) * exp(-abs(q.y) * 5.0)) * 0.45;
  float core = exp(-dot(d, d) * 18.0);
  return body * 0.85 + spikes * 0.9 + diag + core * 0.8;
}

vec3 prism(vec2 d, float size) {
  return vec3(sparkle(d, size * 1.08), sparkle(d, size), sparkle(d, size * 0.92));
}

// Twinkling four-point stars on a grid of cells (density: share of lit cells)
vec3 stars(vec2 uv, float cells, float density, float seed, float t) {
  vec3 acc = vec3(0.0);
  vec2 base = floor(uv * cells);
  for (int yy = -1; yy <= 1; yy++) {
    for (int xx = -1; xx <= 1; xx++) {
      vec2 cell = base + vec2(float(xx), float(yy));
      float h = hash(cell + seed);
      if (h > density) continue;
      vec2 sp = (cell + 0.25 + 0.5 * vec2(hash(cell + 3.1 + seed), hash(cell + 7.7 + seed))) / cells;
      float life = fract(t / (3.0 + 4.0 * hash(cell + 5.3 + seed)) + h * 7.0);
      float e = sin(PI * life);
      e *= e;
      if (e < 0.01) continue;
      float size = (0.07 + 0.13 * hash(cell + 1.3 + seed)) / cells * (0.5 + 0.5 * e);
      vec2 d = rot(life * 1.2 + h * 6.28) * (uv - sp);
      if (dot(d, d) > size * size * 9.0) continue;
      acc += prism(d, size) * e;
    }
  }
  return clamp(acc, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res.y;
  float t = u_time;

  // ── Field ──
  vec2 tex = gl_FragCoord.xy / u_res * u_fieldRes;
  vec2 c = fieldAt(tex);
  vec2 ex = fieldAt(tex + vec2(1.0, 0.0)) - fieldAt(tex - vec2(1.0, 0.0));
  vec2 ey = fieldAt(tex + vec2(0.0, 1.0)) - fieldAt(tex - vec2(0.0, 1.0));
  vec2 gN = 0.5 * vec2(ex.x, ey.x);   // narrow field gradient, per texel
  vec2 gW = 0.5 * vec2(ex.y, ey.y);   // wide field gradient, per texel
  float aa = length(gN) * u_fieldRes.y / u_res.y * 0.75 + 1e-3;
  float alpha = smoothstep(T - aa, T + aa, c.x);

  // ── Background: plain studio white / black with a soft vignette and stars ──
  vec2 fromCentre = uv - vec2(0.5 * u_res.x / u_res.y, 0.55);
  float vig = smoothstep(0.2, 1.1, length(fromCentre));
  vec3 bg = mix(mix(vec3(0.965, 0.965, 0.972), vec3(0.86, 0.865, 0.885), vig), mix(vec3(0.045, 0.045, 0.058), vec3(0.008, 0.008, 0.012), vig), u_dark);
  vec3 st = stars(uv, 6.0, 0.4, 0.0, t);
  bg = mix(mix(bg, vec3(0.32, 0.33, 0.38), st), mix(bg, vec3(1.0), st), u_dark);
  // Soft shadow of the ink on the page (light), faint silver glow (dark)
  float halo = smoothstep(0.0, 6.0, c.y) * (1.0 - alpha);
  bg = mix(bg, bg * 0.88, halo * (1.0 - u_dark));
  bg += halo * 0.04 * u_dark;

  // ── Ink surface ──
  vec3 col = bg;
  if (alpha > 0.0) {
    // Dome: a saturating profile of the smooth wide field (round edges, calm middle).
    // Rim: a quarter circle over the narrow field, only where the ink is thin (drops,
    // streams, outlines), since inside pools the narrow field shows each particle.
    float interior = smoothstep(8.0, 16.0, c.y);
    float e = clamp((c.x - T) / W, 0.03, 1.0);
    float slope = (1.0 - e) / sqrt(1.0 - (1.0 - e) * (1.0 - e));
    vec2 g = ${RIM_HEIGHT.toFixed(2)} * u_spacing * slope * gN / W * (1.0 - interior);
    g += ${DOME.toFixed(2)} * u_spacing / DOME_SOFT * exp(-c.y / DOME_SOFT) * gW;
    // Slow swell across the pools so wide areas catch moving reflections
    vec2 q = uv * 3.0;
    float a1 = 3.1 * q.x + 1.7 * sin(2.3 * q.y + 0.2 * t);
    float a2 = 2.7 * q.y - 1.3 * sin(1.9 * q.x - 0.15 * t);
    vec2 swell = vec2(3.1 * cos(a1) + 2.47 * cos(1.9 * q.x - 0.15 * t) * cos(a2), 3.91 * cos(2.3 * q.y + 0.2 * t) * cos(a1) + 2.7 * cos(a2));
    g += ${SWELL.toFixed(2)} * swell / 6.0 * smoothstep(4.0, 14.0, c.y);
    vec3 n = normalize(vec3(-g, 1.0));
    // Silver ink on the black page, black lacquer on the white one
    vec3 ink = u_dark > 0.5 ? chrome(n, t, u_dark) : blackInk(n, t);
    ink = mix(ink, vec3(1.0), stars(uv, 9.0, 0.25, 17.0, t * 1.3));   // glints on the metal
    col = mix(bg, ink, alpha);
  }

  gl_FragColor = vec4(col, 1.0);
}
`

const compile = (gl, type, source) => {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Chrome shader: ${log}`)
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
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Chrome program: ${gl.getProgramInfoLog(program)}`)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  return program
}

// WebGL2 with float render targets, else WebGL1 with half floats
const createContext = (canvas) => {
  const attrs = { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' }
  const gl2 = canvas.getContext('webgl2', attrs)
  if (gl2) {
    if (!gl2.getExtension('EXT_color_buffer_float') && !gl2.getExtension('EXT_color_buffer_half_float')) {
      throw new Error('No renderable half-float textures')
    }
    return { gl: gl2, internal: gl2.RGBA16F, type: gl2.HALF_FLOAT }
  }
  const gl = canvas.getContext('webgl', attrs)
  if (!gl) throw new Error('WebGL unavailable')
  const half = gl.getExtension('OES_texture_half_float')
  gl.getExtension('EXT_color_buffer_half_float')
  if (!half) throw new Error('No half-float textures')
  return { gl, internal: gl.RGBA, type: half.HALF_FLOAT_OES }
}

/**
 * Starts the background on `canvas`. Throws if WebGL (with half floats) is unavailable.
 * @param {HTMLCanvasElement} canvas
 * @param {{ reduceMotion?: boolean, resolutionScale?: number, seed?: number }} [options]
 */
export function startChromeEngine(canvas, options = {}) {
  const { reduceMotion = false, resolutionScale = 0.75, seed = (Math.random() * 2 ** 32) >>> 0 } = options
  const root = document.documentElement
  const isDark = () => root.classList.contains('dark')

  // ── WebGL ──
  const { gl, internal, type } = createContext(canvas)
  const splat = link(gl, SPLAT_VERTEX, SPLAT_FRAGMENT)
  const screen = link(gl, SCREEN_VERTEX, SCREEN_FRAGMENT)
  const su = {
    view: gl.getUniformLocation(splat, 'u_view'),
    size: gl.getUniformLocation(splat, 'u_size'),
    inner: gl.getUniformLocation(splat, 'u_inner'),
  }
  const u = {
    field: gl.getUniformLocation(screen, 'u_field'),
    fieldRes: gl.getUniformLocation(screen, 'u_fieldRes'),
    res: gl.getUniformLocation(screen, 'u_res'),
    time: gl.getUniformLocation(screen, 'u_time'),
    dark: gl.getUniformLocation(screen, 'u_dark'),
    spacing: gl.getUniformLocation(screen, 'u_spacing'),
  }
  const maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1]

  const triangle = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const points = gl.createBuffer()
  gl.enableVertexAttribArray(0)

  const fieldTex = gl.createTexture()
  const fbo = gl.createFramebuffer()
  let fieldW = 1
  let fieldH = 1
  const allocateField = () => {
    fieldW = Math.max(1, Math.floor(canvas.width * FIELD_SCALE))
    fieldH = Math.max(1, Math.floor(canvas.height * FIELD_SCALE))
    gl.bindTexture(gl.TEXTURE_2D, fieldTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, fieldW, fieldH, 0, gl.RGBA, type, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fieldTex, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Half-float field not renderable')
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  // ── Fluid state (css px, y down) ──
  let w = 0
  let h = 0
  // Size of the canvas box in CSS px. The canvas is 100lvh tall (the viewport with the
  // mobile toolbars hidden), so it does not change when they slide in and out.
  const viewport = () => ({
    vw: canvas.clientWidth || window.innerWidth,
    vh: canvas.clientHeight || window.innerHeight,
  })
  let H = 1
  let n = 0
  let x, y, vx, vy, px, py, hx, hy, rest, cellOf, cellStart, sorted, posData
  let cols = 1
  let rows = 1
  let M = 0 // off-screen margin, px

  const build = () => {
    const { vw, vh } = viewport()
    w = vw
    h = vh
    // Big screens: widen the particles rather than multiply them
    H = H_SCALE * h
    const lay = () => {
      M = WIDE * SPACING * H
      return layInk(w, h, SPACING * H, seed)
    }
    let homes = lay()
    for (let k = 0; k < 4 && homes.length / 2 > MAX_PARTICLES; k++) {
      H *= Math.sqrt(homes.length / 2 / MAX_PARTICLES) * 1.02
      homes = lay()
    }
    n = homes.length / 2
    x = new Float32Array(n)
    y = new Float32Array(n)
    vx = new Float32Array(n)
    vy = new Float32Array(n)
    px = new Float32Array(n)
    py = new Float32Array(n)
    hx = new Float32Array(n)
    hy = new Float32Array(n)
    rest = new Float32Array(n).fill(HOME_DELAY[1])
    for (let i = 0; i < n; i++) {
      hx[i] = x[i] = homes[i * 2]
      hy[i] = y[i] = homes[i * 2 + 1]
    }
    cols = Math.ceil((w + 2 * M) / H) + 1
    rows = Math.ceil((h + 2 * M) / H) + 1
    cellOf = new Int32Array(n)
    cellStart = new Int32Array(cols * rows + 1)
    sorted = new Int32Array(n)
    posData = new Float32Array(n * 2)
    gl.bindBuffer(gl.ARRAY_BUFFER, points)
    gl.bufferData(gl.ARRAY_BUFFER, Math.max(8, posData.byteLength), gl.DYNAMIC_DRAW)
  }

  const buildGrid = () => {
    cellStart.fill(0)
    for (let i = 0; i < n; i++) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor((x[i] + M) / H)))
      const cy = Math.min(rows - 1, Math.max(0, Math.floor((y[i] + M) / H)))
      const c = cy * cols + cx
      cellOf[i] = c
      cellStart[c + 1]++
    }
    for (let c = 0; c < cols * rows; c++) cellStart[c + 1] += cellStart[c]
    const fill = cellStart.slice(0, cols * rows)
    for (let i = 0; i < n; i++) sorted[fill[cellOf[i]]++] = i
  }

  // Double density relaxation: pressure pushes crowded ink apart, the negative pressure
  // at the surface pulls it together (surface tension), near-pressure keeps spacing
  const relax = () => {
    const H2 = H * H
    for (let i = 0; i < n; i++) {
      const c = cellOf[i]
      const cx = c % cols
      const cy = (c - cx) / cols
      const x0 = Math.max(0, cx - 1)
      const x1 = Math.min(cols - 1, cx + 1)
      const y0 = Math.max(0, cy - 1)
      const y1 = Math.min(rows - 1, cy + 1)
      const xi = x[i]
      const yi = y[i]

      let rho = 0
      let rhoNear = 0
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const cell = gy * cols + gx
          for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
            const j = sorted[k]
            if (j === i) continue
            const dx = x[j] - xi
            const dy = y[j] - yi
            const d2 = dx * dx + dy * dy
            if (d2 >= H2) continue
            const q = 1 - Math.sqrt(d2) / H
            rho += q * q
            rhoNear += q * q * q
          }
        }
      }

      const P = STIFFNESS * (rho - REST_DENSITY)
      const PNear = NEAR_STIFFNESS * rhoNear
      let mx = 0
      let my = 0
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const cell = gy * cols + gx
          for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
            const j = sorted[k]
            if (j === i) continue
            const dx = x[j] - xi
            const dy = y[j] - yi
            const d2 = dx * dx + dy * dy
            if (d2 >= H2 || d2 < 1e-6) continue
            const d = Math.sqrt(d2)
            const q = 1 - d / H
            const D = (P * q + PNear * q * q) * H * 0.5
            const ux = (dx / d) * D
            const uy = (dy / d) * D
            x[j] += ux
            y[j] += uy
            mx -= ux
            my -= uy
          }
        }
      }
      x[i] += mx
      y[i] += my
    }
  }

  // ── Pointer ──
  const pointer = { x: 0, y: 0, active: false, vx: 0, vy: 0 }
  let lastPointer = null

  const step = () => {
    // Pointer velocity in px per step, smoothed (events come in bursts)
    if (pointer.active && lastPointer) {
      pointer.vx += (pointer.x - lastPointer.x - pointer.vx) * 0.4
      pointer.vy += (pointer.y - lastPointer.y - pointer.vy) * 0.4
    } else {
      pointer.vx = 0
      pointer.vy = 0
    }
    lastPointer = pointer.active ? { x: pointer.x, y: pointer.y } : null

    const R = PUSH_RADIUS * h
    const R2 = R * R
    const maxSpeed = MAX_SPEED * H
    for (let i = 0; i < n; i++) {
      let ax = HOME * (hx[i] - x[i])
      let ay = HOME * (hy[i] - y[i])
      let ivx = vx[i]
      let ivy = vy[i]
      if (pointer.active) {
        const dx = x[i] - pointer.x
        const dy = y[i] - pointer.y
        const d2 = dx * dx + dy * dy
        if (d2 < R2 && d2 > 1e-6) {
          rest[i] = 0
          const d = Math.sqrt(d2)
          const f = 1 - d / R
          ax += (PUSH * H * f * dx) / d
          ay += (PUSH * H * f * dy) / d
          ivx += (pointer.vx - ivx) * DRAG * f
          ivy += (pointer.vy - ivy) * DRAG * f
        }
      }
      ivx = (ivx + ax) * DAMPING
      ivy = (ivy + ay) * DAMPING
      const sp = Math.hypot(ivx, ivy)
      if (sp > maxSpeed) {
        ivx *= maxSpeed / sp
        ivy *= maxSpeed / sp
      }
      px[i] = x[i]
      py[i] = y[i]
      x[i] += ivx
      y[i] += ivy
    }

    buildGrid()
    relax()

    const [d0, d1] = HOME_DELAY
    for (let i = 0; i < n; i++) {
      if (rest[i] < d1) rest[i]++
      const r = Math.min(1, Math.max(0, (rest[i] - d0) / (d1 - d0)))
      const k = HOME_PULL * r * r * (3 - 2 * r)
      x[i] += (hx[i] - x[i]) * k
      y[i] += (hy[i] - y[i]) * k
      x[i] = Math.min(w + M - 1, Math.max(1 - M, x[i]))
      y[i] = Math.min(h + M - 1, Math.max(1 - M, y[i]))
      vx[i] = x[i] - px[i]
      vy[i] = y[i] - py[i]
    }
  }

  // ── Render ──
  let dark = isDark() ? 1 : 0

  const draw = (t) => {
    for (let i = 0; i < n; i++) {
      posData[i * 2] = x[i]
      posData[i * 2 + 1] = y[i]
    }
    const spacingTex = SPACING * H * (fieldH / h)
    const size = Math.min(2 * WIDE * spacingTex, maxPoint)

    // 1. Splat the particles into the field
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.viewport(0, 0, fieldW, fieldH)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(splat)
    gl.bindBuffer(gl.ARRAY_BUFFER, points)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, posData)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.uniform2f(su.view, w, h)
    gl.uniform1f(su.size, size)
    gl.uniform1f(su.inner, Math.min(1, (NARROW * spacingTex) / (size / 2)))
    gl.drawArrays(gl.POINTS, 0, n)
    gl.disable(gl.BLEND)

    // 2. Shade the field as liquid chrome
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(screen)
    gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, fieldTex)
    gl.uniform1i(u.field, 0)
    gl.uniform2f(u.fieldRes, fieldW, fieldH)
    gl.uniform2f(u.res, canvas.width, canvas.height)
    gl.uniform1f(u.time, t)
    gl.uniform1f(u.dark, dark)
    gl.uniform1f(u.spacing, spacingTex)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  let sized = false
  /** Returns false when nothing changed (resizing the canvas would clear it) */
  const resize = () => {
    const { vw, vh } = viewport()
    const scale = Math.min(window.devicePixelRatio || 1, 1.5) * resolutionScale
    const cw = Math.max(1, Math.floor(vw * scale))
    const ch = Math.max(1, Math.floor(vh * scale))
    if (sized && cw === canvas.width && ch === canvas.height) return false
    sized = true
    const prevW = w
    const prevH = h
    canvas.width = cw
    canvas.height = ch
    allocateField()
    // Lay the ink out again on a real layout change; a small height change only nudges it
    if (vw !== prevW || Math.abs(vh - prevH) > prevH * 0.15) build()
    else h = vh
    return true
  }

  const onPointerMove = (e) => {
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.active = true
  }
  const onPointerEnd = (e) => {
    // A finger lifted no longer touches the ink; a mouse still hovers
    if (e.pointerType !== 'mouse') pointer.active = false
  }
  const onPointerLeave = () => {
    pointer.active = false
  }

  // ── Loop: fixed 60 Hz physics (at most 2 steps per frame), one render per frame ──
  const STEP = 1000 / 60
  const startT = 12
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
    window.addEventListener('pointerdown', onPointerMove, { passive: true })
    window.addEventListener('pointerup', onPointerEnd, { passive: true })
    window.addEventListener('pointercancel', onPointerEnd, { passive: true })
    window.addEventListener('blur', onPointerLeave)
    root.addEventListener('pointerleave', onPointerLeave)
    frame = requestAnimationFrame(loop)
  }

  return {
    // Exposed for tests / tuning
    get count() { return n },
    get H() { return H },
    pointer,
    stats,
    step,
    kineticEnergy() {
      let e = 0
      for (let i = 0; i < n; i++) e += vx[i] * vx[i] + vy[i] * vy[i]
      return e / Math.max(1, n)
    },
    /** Mean distance of the ink from where it was laid down, in px */
    displacement() {
      let s = 0
      for (let i = 0; i < n; i++) s += Math.hypot(x[i] - hx[i], y[i] - hy[i])
      return s / Math.max(1, n)
    },
    /** Ink within `r` px of (cx, cy) */
    inkNear(cx, cy, r) {
      let k = 0
      for (let i = 0; i < n; i++) if ((x[i] - cx) ** 2 + (y[i] - cy) ** 2 < r * r) k++
      return k
    },
    destroy() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerMove)
      window.removeEventListener('pointerup', onPointerEnd)
      window.removeEventListener('pointercancel', onPointerEnd)
      window.removeEventListener('blur', onPointerLeave)
      root.removeEventListener('pointerleave', onPointerLeave)
      gl.deleteProgram(splat)
      gl.deleteProgram(screen)
      gl.deleteBuffer(triangle)
      gl.deleteBuffer(points)
      gl.deleteTexture(fieldTex)
      gl.deleteFramebuffer(fbo)
    },
  }
}
