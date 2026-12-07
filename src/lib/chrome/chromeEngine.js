// 💿 Y2K liquid chrome background engine (framework-agnostic, testable on its own).
//
// Physics: matter.js. Each blob is a circle body whose collision radius is a bit
// smaller than its visual radius, so touching blobs fuse into a liquid bridge but
// never collapse into each other. Tails are chains of collision-less nodes on soft
// constraints: they lag behind with their own inertia and are drawn as one tapered
// stream of liquid. We only add a few bounded forces: wandering, short-range
// cohesion, and the pointer (hover = slight pull, held button = magnet that springs
// to the pointer and matches its velocity, so the drop sticks to the mouse).
//
// Melty shapes: each blob also carries two bent arms (a neck thinning down to a
// small bulb) that slowly circle it, curl and stretch, and small free droplets
// drift around, melting into the shapes and pulling away again. The relief is
// flattened like poured metal. Under the magnet everything is drawn back in.
//
// Rendering: one full-screen WebGL fragment shader (no 3D library):
//   - real 3D spheres, tapered capsules (tails, necks) fused by a smooth union
//   - the silhouette costs one distance evaluation per pixel; inside it the surface
//     height is found by bisection (the distance is monotonic in z) → exact normals
//   - liquid-chrome look as in the usual raymarched liquid-metal demos: a contrasted,
//     slowly turning photo studio (razor horizon over a dark band, strip lights, dark
//     back wall for black contours), Fresnel rim, and a per-channel reflection split
//     for the oily holographic fringe
//   - prismatic four-point Y2K sparkles on a plain white / black studio background
//
// Usage: const chrome = startChromeEngine(canvas, Matter); … chrome.destroy()

export const N = 7
export const TRAIL_SCALE = [0.78, 0.62, 0.47, 0.33, 0.2] // tail radius / blob radius, head → tip
export const LOBES = 2
export const DROPS = 8
const T = N * TRAIL_SCALE.length

const SMOOTH = 0.014            // smooth-union radius (uv): how far apart blobs start to bridge
const SMOOTH_HELD = 0.034       // wider while gathered: valleys fill in, one drop
const COLLISION_SCALE = 0.8     // collision radius / visual radius
const COLLISION_SCALE_HELD = 0.4 // blobs sink into each other under the magnet
const GRIP_RATE = 5             // 1/s: how fast the grip eases in and out

// 🎯 Forces in px/s² (scaled by viewport height h where noted)
const WANDER = 0.9              // spring towards each blob's wandering target (1/s²)
const COHESION = 0.25           // × h, pull between blobs closer than COHESION_RANGE × (r1 + r2)
const COHESION_RANGE = 1.6
const COHESION_RECOVERY = 2   // s: cohesion fades back in after a release, so the drop relaxes apart
const HOVER = 0.5               // × h
const HOVER_RANGE = 0.3         // × h
const MAGNET_K = 110            // 1/s²: spring from each blob to the held pointer
const MAGNET_MATCH = 12         // 1/s: pulls each blob's velocity towards the pointer's
const MAGNET_MAX = 9            // × h px/s²: cap, so far blobs fly in without exploding
const MAX_SPEED = 45            // px per 1/60 s step
const AIR = 0.018               // matter.js frictionAir: drift, low so motion carries
const AIR_HELD = 0.01           // damping under the magnet comes from MAGNET_MATCH
const TRAIL_MASS = 0.05         // each tail node's mass / its blob's: heavy, lagging liquid
const TRAIL_STIFFNESS = 0.03
const TRAIL_DAMPING = 0.08
const TRAIL_AIR = 0.06
const LOBE_SCALE = [0.42, 0.3]  // arm tip bulb radius / blob radius
const LOBE_REACH = [2.4, 5.2]   // arm length, × blob radius (breathes in this range)
const LOBE_SPRING = 12          // 1/s²: arm mid point towards its moving target around the blob
const TIP_SPRING = 7            // 1/s²: softer for the tip, so it trails behind and the arm bends
const LOBE_MATCH = 5            // 1/s: arm velocity towards its blob's (no sloshing forever)
const NECK_RADIUS = 0.4         // arm radius where it leaves its blob, × blob radius (shader: NECK)
const DROP_RADIUS = [0.012, 0.026] // free droplets, uv
const DROP_REACH = [0.6, 4.2]   // droplet distance from its host blob, × host radius

export const blobRadiusUv = (i) => 0.042 + 0.014 * Math.sin(i * 3.1 + 1.0)

const wanderTarget = (i, t, w, h) => ({
  x: w * (0.5 + 0.4 * Math.sin(t * (0.1 + 0.027 * i) + i * 1.7)),
  y: h * (0.5 + 0.38 * Math.cos(t * (0.083 + 0.021 * i) + i * 2.3)),
})

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const FRAGMENT = `
precision highp float;
#define N ${N}
#define T ${T}
#define K ${TRAIL_SCALE.length}
#define L ${LOBES}
#define D ${DROPS}
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform vec4 u_blobs[N];     // x, y, r, stretch   (uv: height = 1, y up)
uniform vec2 u_dir[N];       // unit direction of motion
uniform vec3 u_trail[T];     // x, y, r   (K nodes per blob, head → tip)
uniform vec4 u_lobes[N * L]; // tip x, y, mid x, y
uniform vec3 u_drops[D];     // x, y, r
uniform float u_reach[N];    // radius around each blob centre that holds its tail and lobes
uniform float u_smooth;      // smooth-union radius

const float PI = 3.14159265;
#define SK u_smooth
const float ZMAX = 0.24;   // above every possible surface point
const float ZS = 1.6;      // relief flattening: heights are divided by this
const float NECK = ${NECK_RADIUS.toFixed(2)};
const float MID = 0.15;    // arm radius at its bend, × blob radius

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

// Smooth union (log-sum-exp): d = -SK * log(sum exp(-d_i / SK)); far terms are skipped
void addTerm(float d, vec3 gdir, inout float sum, inout vec3 gsum, bool wantGrad) {
  if (d > 10.0 * SK) return;
  float w = exp(-d / SK);
  sum += w;
  if (wantGrad) gsum += w * gdir;
}

// Ellipsoid stretched by s along its motion and squeezed across it
void addSphere(vec3 p, vec2 c, float r, vec2 dir, float s, inout float sum, inout vec3 gsum, bool wantGrad) {
  vec2 d = p.xy - c;
  vec2 perp = vec2(-dir.y, dir.x);
  vec3 l = vec3(dot(d, dir) / s, dot(d, perp) * s, p.z * ZS);
  float len = length(l);
  vec3 u = l / max(len, 1e-6);
  addTerm(len - r, vec3(dir * (u.x / s) + perp * (u.y * s), u.z * ZS), sum, gsum, wantGrad);
}

// Tapered capsule lying in the z = 0 plane: tail segments and lobe necks
void addCone(vec3 p, vec2 a, float ra, vec2 b, float rb, inout float sum, inout vec3 gsum, bool wantGrad) {
  vec2 ba = b - a;
  float h = clamp(dot(p.xy - a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  vec3 q = vec3(p.xy - a - ba * h, p.z * ZS);
  float len = length(q);
  vec3 u = q / max(len, 1e-6);
  addTerm(len - mix(ra, rb, h), vec3(u.xy, u.z * ZS), sum, gsum, wantGrad);
}

float scene(vec3 p, bool wantGrad, out vec3 grad) {
  float sum = 0.0;
  vec3 gsum = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec4 b = u_blobs[i];
    // Skip a whole blob (body, tail, lobes) when this point is clearly out of its reach
    if (length(p.xy - b.xy) - u_reach[i] > 10.0 * SK) continue;
    addSphere(p, b.xy, b.z, u_dir[i], b.w, sum, gsum, wantGrad);
    vec3 prev = vec3(b.xy, u_trail[i * K].z);
    for (int k = 0; k < K; k++) {
      vec3 node = u_trail[i * K + k];
      addCone(p, prev.xy, prev.z, node.xy, node.z, sum, gsum, wantGrad);
      prev = node;
    }
    for (int j = 0; j < L; j++) {
      vec4 arm = u_lobes[i * L + j];
      float tipR = b.z * (j == 0 ? ${LOBE_SCALE[0].toFixed(3)} : ${LOBE_SCALE[1].toFixed(3)});
      addCone(p, b.xy, b.z * NECK, arm.zw, b.z * MID, sum, gsum, wantGrad);
      addCone(p, arm.zw, b.z * MID, arm.xy, tipR * 0.5, sum, gsum, wantGrad);
      addSphere(p, arm.xy, tipR, vec2(1.0, 0.0), 1.0, sum, gsum, wantGrad);
    }
  }
  for (int i = 0; i < D; i++) {
    vec3 drop = u_drops[i];
    if (length(p.xy - drop.xy) - drop.z > 10.0 * SK) continue;
    addSphere(p, drop.xy, drop.z, vec2(1.0, 0.0), 1.0, sum, gsum, wantGrad);
  }
  grad = gsum / max(sum, 1e-30);
  return -SK * log(max(sum, 1e-30));
}

// Photo studio reflected by the chrome. r: reflected direction in view space
// (z towards the viewer). The studio turns slowly so the reflections slide.
float band(float x, float c, float w) { return 1.0 - smoothstep(w * 0.4, w, abs(x - c)); }

float studio(vec3 r, float t) {
  // Back wall (behind the object, seen near its edges) is dark: black contours
  float back = mix(0.08, 1.0, smoothstep(-0.9, -0.35, r.z));
  vec2 xz = rot(t * 0.11) * r.xz;
  float x = xz.x;
  float y = r.y + 0.14 * x + 0.24; // horizon low on the ball, slightly tilted
  // Bright ceiling, light floor, both crossed by dark bands that follow the curvature
  float v = mix(mix(0.5, 0.2, smoothstep(-0.05, -0.3, y)), mix(0.72, 1.0, smoothstep(0.1, 0.9, y)), smoothstep(-0.01, 0.01, y));
  v = mix(v, 0.72, band(y, -0.55, 0.22));       // light floor reflection
  v -= band(y, 0.38, 0.1) * 0.62;               // dark band across the ceiling
  v -= band(y, -0.85, 0.2) * 0.3;               // dark band low down
  v += band(y, 0.025, 0.035) * 0.3;             // razor horizon
  v += band(x, 0.55, 0.18) * smoothstep(-0.35, -0.1, y) * 0.55; // soft vertical strip light
  v += band(y, 0.64, 0.14) * 0.35;              // soft horizontal strip light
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

void main() {
  vec2 uv = gl_FragCoord.xy / u_res.y;
  float t = u_time;
  float px = 1.0 / u_res.y;
  vec3 grad;

  // ── Silhouette: distance in the z = 0 plane (all centres lie on it) ──
  float d0 = scene(vec3(uv, 0.0), false, grad);
  float alpha = 1.0 - smoothstep(-px, px, d0);

  // ── Background: plain studio white / black with a soft vignette ──
  vec2 c = uv - vec2(0.5 * u_res.x / u_res.y, 0.55);
  float vig = smoothstep(0.2, 1.1, length(c));
  vec3 bgL = mix(vec3(0.965, 0.965, 0.972), vec3(0.86, 0.865, 0.885), vig);
  vec3 bgD = mix(vec3(0.045, 0.045, 0.058), vec3(0.008, 0.008, 0.012), vig);
  vec3 bg = mix(bgL, bgD, u_dark);

  vec3 stars = vec3(0.0);
  vec2 base = floor(uv * 6.0);
  for (int yy = -1; yy <= 1; yy++) {
    for (int xx = -1; xx <= 1; xx++) {
      vec2 cell = base + vec2(float(xx), float(yy));
      float h = hash(cell);
      if (h < 0.6) continue;
      vec2 sp = (cell + 0.25 + 0.5 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 6.0;
      float life = fract(t / (3.0 + 4.0 * hash(cell + 5.3)) + h * 7.0);
      float e = sin(PI * life);
      e *= e;
      if (e < 0.01) continue;
      float size = (0.012 + 0.022 * hash(cell + 1.3)) * (0.5 + 0.5 * e);
      vec2 d = rot(life * 1.2 + h * 6.28) * (uv - sp);
      if (dot(d, d) > size * size * 9.0) continue;
      stars += prism(d, size) * e;
    }
  }
  stars = clamp(stars, 0.0, 1.0);
  bg = mix(mix(bg, vec3(0.32, 0.33, 0.38), stars), mix(bg, vec3(1.0), stars), u_dark);

  // Soft contact shadow in light mode, faint silver glow in dark mode
  float halo = (1.0 - smoothstep(0.0, 0.04, d0)) * (1.0 - alpha);
  bg = mix(bg, bg * 0.86, halo * (1.0 - u_dark));
  bg += halo * 0.05 * u_dark;

  // ── Surface ──
  vec3 col = bg;
  if (d0 < px) {
    // Bisection between the centre plane (inside) and ZMAX (outside)
    float lo = 0.0;
    float hi = ZMAX;
    for (int k = 0; k < 12; k++) {
      float mid = 0.5 * (lo + hi);
      if (scene(vec3(uv, mid), false, grad) < 0.0) lo = mid; else hi = mid;
    }
    scene(vec3(uv, lo), true, grad);
    vec3 n = normalize(grad);
    // On a sphere or a neck, the height is at least the distance to the silhouette
    // edge. Much lower means a pit (e.g. a tail curled back into its drop): fill it
    // with liquid instead of showing a dark hole
    float pit = 0.8 * (1.0 - smoothstep(0.35, 0.85, lo / max(-d0, 1e-4)));
    n = normalize(mix(n, vec3(0.0, 0.0, 1.0), pit * smoothstep(px, 4.0 * px, -d0)));
    col = mix(bg, chrome(n, t, u_dark), alpha);
  }

  // Glints on the chrome, near each ball's highlight
  vec3 glint = vec3(0.0);
  for (int i = 0; i < N; i++) {
    float fi = float(i);
    float r = u_blobs[i].z;
    float life = fract(t / (2.6 + fi * 0.37) + fi * 0.13);
    float e = sin(PI * life);
    e = e * e * e;
    if (e < 0.02) continue;
    vec2 d = rot(life * 0.9) * (uv - (u_blobs[i].xy + vec2(-0.32, 0.38) * r));
    float size = r * 0.28 * (0.6 + 0.4 * e);
    if (dot(d, d) > size * size * 9.0) continue;
    glint += prism(d, size) * e;
  }
  col = mix(col, vec3(1.0), clamp(glint, 0.0, 1.0));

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

/**
 * Starts the background on `canvas`. Throws if WebGL is unavailable.
 * @param {HTMLCanvasElement} canvas
 * @param {typeof import('matter-js')} Matter
 * @param {{ reduceMotion?: boolean, resolutionScale?: number }} [options]
 */
export function startChromeEngine(canvas, Matter, options = {}) {
  const { reduceMotion = false, resolutionScale = 0.75 } = options
  const root = document.documentElement
  const isDark = () => root.classList.contains('dark')

  // ── WebGL ──
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' })
  if (!gl) throw new Error('WebGL unavailable')
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram()
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Chrome program: ${gl.getProgramInfoLog(program)}`)
  gl.useProgram(program)

  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(program, 'a_pos')
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

  const u = {
    res: gl.getUniformLocation(program, 'u_res'),
    time: gl.getUniformLocation(program, 'u_time'),
    dark: gl.getUniformLocation(program, 'u_dark'),
    blobs: gl.getUniformLocation(program, 'u_blobs'),
    dir: gl.getUniformLocation(program, 'u_dir'),
    trail: gl.getUniformLocation(program, 'u_trail'),
    lobes: gl.getUniformLocation(program, 'u_lobes'),
    reach: gl.getUniformLocation(program, 'u_reach'),
    drops: gl.getUniformLocation(program, 'u_drops'),
    smooth: gl.getUniformLocation(program, 'u_smooth'),
  }

  // ── Physics ──
  const { Engine, Bodies, Body, Composite, Constraint } = Matter
  const engine = Engine.create({ gravity: { x: 0, y: 0, scale: 0 }, positionIterations: 8, velocityIterations: 6 })

  let w = window.innerWidth
  let h = window.innerHeight
  const startT = 12

  const blobs = Array.from({ length: N }, (_, i) => {
    const r = blobRadiusUv(i) * h
    const p = wanderTarget(i, startT, w, h)
    const body = Bodies.circle(p.x, p.y, r * COLLISION_SCALE, {
      frictionAir: AIR,
      friction: 0,
      frictionStatic: 0,
      restitution: 0.3,
    })
    return { body, r }
  })
  Composite.add(engine.world, blobs.map((b) => b.body))

  const trails = blobs.map(({ body }) => {
    let prev = body
    return TRAIL_SCALE.map(() => {
      const node = Bodies.circle(body.position.x, body.position.y + 1, 2, {
        frictionAir: TRAIL_AIR,
        collisionFilter: { group: -1, category: 0x0002, mask: 0 },
      })
      Body.setMass(node, body.mass * TRAIL_MASS)
      // Rest length ~0: at rest the tail folds back into its blob, speed stretches it out
      const link = Constraint.create({ bodyA: prev, bodyB: node, length: 1, stiffness: TRAIL_STIFFNESS, damping: TRAIL_DAMPING })
      Composite.add(engine.world, [node, link])
      prev = node
      return node
    })
  })

  const ghost = (x, y) => {
    const node = Bodies.circle(x, y, 2, { frictionAir: 0.01, collisionFilter: { group: -1, category: 0x0002, mask: 0 } })
    Composite.add(engine.world, node)
    return node
  }

  // Arms: a mid point and a tip per arm, each springing to a point that circles the blob
  const lobes = blobs.map(({ body, r }, i) =>
    LOBE_SCALE.map((scale, j) => {
      const phase = i * 2.4 + j * Math.PI * 0.9
      const x = body.position.x + r * 2 * Math.cos(phase)
      const y = body.position.y + r * 2 * Math.sin(phase)
      // Each arm circles at its own pace, some one way, some the other
      return { mid: ghost(x, y), body: ghost(x, y), scale, phase, spin: (j ? -1 : 1) * (0.16 + 0.05 * (i % 3)) }
    }),
  )

  // Free droplets: each drifts around a host blob, melting into it and pulling away
  const drops = Array.from({ length: DROPS }, (_, k) => {
    const host = blobs[(k * 3) % N]
    const phase = k * 2.1 + 0.7
    return {
      host,
      body: ghost(host.body.position.x + host.r * 3 * Math.cos(phase), host.body.position.y + host.r * 3 * Math.sin(phase)),
      radius: DROP_RADIUS[0] + (DROP_RADIUS[1] - DROP_RADIUS[0]) * (0.5 + 0.5 * Math.sin(k * 4.3)),
      phase,
      spin: (k % 2 ? -1 : 1) * (0.12 + 0.03 * (k % 4)),
    }
  })

  let walls = []
  const buildWalls = () => {
    if (walls.length) Composite.remove(engine.world, walls)
    const t = 400
    walls = [
      Bodies.rectangle(w / 2, -t / 2, w + t * 2, t, { isStatic: true }),
      Bodies.rectangle(w / 2, h + t / 2, w + t * 2, t, { isStatic: true }),
      Bodies.rectangle(-t / 2, h / 2, t, h + t * 2, { isStatic: true }),
      Bodies.rectangle(w + t / 2, h / 2, t, h + t * 2, { isStatic: true }),
    ]
    Composite.add(engine.world, walls)
  }

  // px/s² → matter.js force (velocity += force / mass × dt², dt in ms)
  const accelerate = (body, ax, ay) => {
    Body.applyForce(body, body.position, { x: body.mass * ax * 1e-6, y: body.mass * ay * 1e-6 })
  }

  const pointer = { x: 0, y: 0, hover: false, held: false, vx: 0, vy: 0 }
  let lastPointer = null
  // 0 = free, 1 = fully gathered; eased so blobs sink into / come out of each other gently
  let grip = 0
  let sinceRelease = Infinity // s
  const collisionScale = blobs.map(() => COLLISION_SCALE)

  const updateGrip = (dt) => {
    // Pointer velocity in px/s, smoothed over a few steps (pointer events come in bursts)
    if (lastPointer) {
      pointer.vx += ((pointer.x - lastPointer.x) / dt - pointer.vx) * 0.3
      pointer.vy += ((pointer.y - lastPointer.y) / dt - pointer.vy) * 0.3
    }
    lastPointer = { x: pointer.x, y: pointer.y }

    sinceRelease = pointer.held ? 0 : sinceRelease + dt
    grip += ((pointer.held ? 1 : 0) - grip) * (1 - Math.exp(-dt * GRIP_RATE))
    const target = COLLISION_SCALE + (COLLISION_SCALE_HELD - COLLISION_SCALE) * grip
    blobs.forEach(({ body }, i) => {
      const k = target / collisionScale[i]
      if (Math.abs(k - 1) < 0.004) return
      Body.scale(body, k, k)
      collisionScale[i] = target
    })
  }

  // Spring a ghost node to (x, y) and damp its velocity towards its owner's
  const pullTo = (node, owner, x, y, k) => {
    accelerate(
      node,
      k * (x - node.position.x) + LOBE_MATCH * (owner.velocity.x - node.velocity.x) * 60,
      k * (y - node.position.y) + LOBE_MATCH * (owner.velocity.y - node.velocity.y) * 60,
    )
  }

  const applyForces = (t) => {
    drops.forEach((drop) => {
      const { body, r } = drop.host
      const angle = drop.phase + t * drop.spin
      const breath = 0.5 + 0.5 * Math.sin(t * 0.23 + drop.phase * 2.3)
      const reach = r * (DROP_REACH[0] + (DROP_REACH[1] - DROP_REACH[0]) * breath) * (1 - 0.8 * grip)
      pullTo(drop.body, body, body.position.x + reach * Math.cos(angle), body.position.y + reach * Math.sin(angle), 5)
    })

    blobs.forEach(({ body, r }, i) => {
      const p = body.position

      // Arms: circle the blob, curl and breathe; drawn back in under the magnet
      lobes[i].forEach((lobe, j) => {
        const angle = lobe.phase + t * lobe.spin
        const breath = 0.5 + 0.5 * Math.sin(t * (0.29 + 0.07 * j) + lobe.phase * 1.7)
        const reach = r * (LOBE_REACH[0] + (LOBE_REACH[1] - LOBE_REACH[0]) * breath) * (1 - 0.85 * grip)
        const curl = 0.7 * Math.sin(t * 0.37 + lobe.phase)
        pullTo(lobe.mid, body, p.x + reach * 0.55 * Math.cos(angle - curl), p.y + reach * 0.55 * Math.sin(angle - curl), LOBE_SPRING)
        pullTo(lobe.body, body, p.x + reach * Math.cos(angle), p.y + reach * Math.sin(angle), TIP_SPRING)
      })

      if (!pointer.held) {
        const target = wanderTarget(i, t, w, h)
        accelerate(body, (target.x - p.x) * WANDER, (target.y - p.y) * WANDER)
      }

      for (let j = i + 1; j < N; j++) {
        const o = blobs[j]
        const dx = o.body.position.x - p.x
        const dy = o.body.position.y - p.y
        const d = Math.hypot(dx, dy) || 1
        const range = (r + o.r) * COHESION_RANGE
        if (d > range) continue
        const a = COHESION * h * (1 - d / range) * Math.min(1, sinceRelease / COHESION_RECOVERY)
        accelerate(body, (dx / d) * a, (dy / d) * a)
        accelerate(o.body, (-dx / d) * a, (-dy / d) * a)
      }

      const dx = pointer.x - p.x
      const dy = pointer.y - p.y
      if (pointer.held) {
        // Spring to the pointer + velocity matching: follows the mouse closely, no wobble
        let ax = MAGNET_K * dx + MAGNET_MATCH * (pointer.vx - body.velocity.x * 60)
        let ay = MAGNET_K * dy + MAGNET_MATCH * (pointer.vy - body.velocity.y * 60)
        const a = Math.hypot(ax, ay)
        const max = MAGNET_MAX * h
        if (a > max) {
          ax *= max / a
          ay *= max / a
        }
        accelerate(body, ax, ay)
      } else if (pointer.hover) {
        const d = Math.hypot(dx, dy) || 1
        if (d < HOVER_RANGE * h) {
          const a = HOVER * h * (1 - d / (HOVER_RANGE * h))
          accelerate(body, (dx / d) * a, (dy / d) * a)
        }
      }

      if (body.speed > MAX_SPEED) Body.setVelocity(body, { x: (body.velocity.x / body.speed) * MAX_SPEED, y: (body.velocity.y / body.speed) * MAX_SPEED })
      body.frictionAir = pointer.held ? AIR_HELD : AIR
    })
  }

  // ── Uniform upload ──
  const blobData = new Float32Array(N * 4)
  const dirData = new Float32Array(N * 2)
  const trailData = new Float32Array(T * 3)
  const lobeData = new Float32Array(N * LOBES * 4)
  const dropData = new Float32Array(DROPS * 3)
  const reachData = new Float32Array(N)
  let dark = isDark() ? 1 : 0

  const draw = (t) => {
    blobs.forEach(({ body, r }, i) => {
      // matter.js px (y down, velocity per 1/60 s) → uv (height = 1, y up, per second)
      const vx = (body.velocity.x * 60) / h
      const vy = (-body.velocity.y * 60) / h
      const speed = Math.hypot(vx, vy)
      blobData[i * 4] = body.position.x / h
      blobData[i * 4 + 1] = 1 - body.position.y / h
      blobData[i * 4 + 2] = r / h
      blobData[i * 4 + 3] = 1 + Math.min(speed * 0.6, 0.35)
      dirData[i * 2] = speed > 1e-4 ? vx / speed : 1
      dirData[i * 2 + 1] = speed > 1e-4 ? vy / speed : 0
      // Bounding radius (px) of everything drawn for this blob
      let reach = r * 1.4
      const grow = (q, rq) => {
        reach = Math.max(reach, Math.hypot(q.x - body.position.x, q.y - body.position.y) + rq)
      }
      trails[i].forEach((node, k) => grow(node.position, r * TRAIL_SCALE[k]))
      lobes[i].forEach((lobe) => {
        grow(lobe.body.position, r * lobe.scale)
        grow(lobe.mid.position, r * NECK_RADIUS)
      })
      reachData[i] = reach / h
      trails[i].forEach((node, k) => {
        const o = (i * TRAIL_SCALE.length + k) * 3
        trailData[o] = node.position.x / h
        trailData[o + 1] = 1 - node.position.y / h
        trailData[o + 2] = (r * TRAIL_SCALE[k]) / h
      })
      lobes[i].forEach((lobe, j) => {
        const o = (i * LOBES + j) * 4
        lobeData[o] = lobe.body.position.x / h
        lobeData[o + 1] = 1 - lobe.body.position.y / h
        lobeData[o + 2] = lobe.mid.position.x / h
        lobeData[o + 3] = 1 - lobe.mid.position.y / h
      })
    })
    gl.uniform2f(u.res, canvas.width, canvas.height)
    gl.uniform1f(u.time, t)
    gl.uniform1f(u.dark, dark)
    gl.uniform1f(u.smooth, SMOOTH + (SMOOTH_HELD - SMOOTH) * grip)
    gl.uniform4fv(u.blobs, blobData)
    gl.uniform2fv(u.dir, dirData)
    gl.uniform3fv(u.trail, trailData)
    gl.uniform4fv(u.lobes, lobeData)
    drops.forEach((drop, k) => {
      dropData[k * 3] = drop.body.position.x / h
      dropData[k * 3 + 1] = 1 - drop.body.position.y / h
      dropData[k * 3 + 2] = drop.radius
    })
    gl.uniform3fv(u.drops, dropData)
    gl.uniform1fv(u.reach, reachData)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const resize = () => {
    const prevH = h
    w = window.innerWidth
    h = window.innerHeight
    const scale = Math.min(window.devicePixelRatio || 1, 1.5) * resolutionScale
    canvas.width = Math.floor(w * scale)
    canvas.height = Math.floor(h * scale)
    gl.viewport(0, 0, canvas.width, canvas.height)
    // Radii follow the viewport height
    if (prevH !== h) {
      const k = h / prevH
      blobs.forEach((b) => {
        Body.scale(b.body, k, k)
        b.r *= k
      })
    }
    buildWalls()
  }

  // ── Pointer ──
  const onPointerMove = (e) => {
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.hover = e.pointerType === 'mouse'
  }
  const onPointerDown = (e) => {
    if (e.button !== 0) return
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.held = true
  }
  const onPointerUp = () => { pointer.held = false }
  const onPointerLeave = () => {
    pointer.hover = false
    pointer.held = false
  }

  // ── Loop: fixed 60 Hz physics, one render per frame ──
  const STEP = 1000 / 60
  const startNow = performance.now()
  let last = startNow
  let acc = 0
  let frame = 0
  const stats = { frames: 0, frameMs: 0 }

  const loop = (now) => {
    const elapsed = now - last
    acc += Math.min(100, elapsed)
    last = now
    const t = startT + (now - startNow) / 1000
    while (acc >= STEP) {
      updateGrip(STEP / 1000)
      applyForces(t)
      Engine.update(engine, STEP)
      acc -= STEP
    }
    draw(t)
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
    resize()
    if (reduceMotion) draw(startT)
  }
  window.addEventListener('resize', onResize)
  resize()

  if (reduceMotion) {
    draw(startT)
  } else {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('blur', onPointerUp)
    root.addEventListener('pointerleave', onPointerLeave)
    frame = requestAnimationFrame(loop)
  }

  return {
    // Exposed for tests / tuning
    engine,
    blobs,
    trails,
    lobes,
    drops,
    pointer,
    stats,
    kineticEnergy: () => blobs.reduce((sum, { body }) => sum + body.speed * body.speed, 0),
    destroy() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('blur', onPointerUp)
      root.removeEventListener('pointerleave', onPointerLeave)
      Engine.clear(engine)
      Composite.clear(engine.world, false)
      gl.deleteProgram(program)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      gl.deleteBuffer(buffer)
    },
  }
}
