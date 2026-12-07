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
// Rendering: one full-screen WebGL fragment shader (no 3D library):
//   - real 3D spheres (stretched along their velocity) fused by a smooth union, so a
//     lone blob is an exact sphere and gathered blobs become one round drop
//   - the silhouette costs one distance evaluation per pixel; inside it the surface
//     height is found by bisection (the distance is monotonic in z) → exact normals
//   - normals reflect a fake studio (sky, hard horizon, softboxes) + holographic tint
//   - prismatic four-point Y2K sparkles and glints on the chrome
//
// Usage: const chrome = startChromeEngine(canvas, Matter); … chrome.destroy()

export const N = 7
export const TRAIL_SCALE = [0.8, 0.66, 0.53, 0.41, 0.3, 0.2] // tail radius / blob radius, head → tip
const T = N * TRAIL_SCALE.length

const SMOOTH = 0.019            // smooth-union radius (uv): how far apart blobs start to bridge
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

export const blobRadiusUv = (i) => 0.06 + 0.025 * Math.sin(i * 3.1 + 1.0)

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
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform vec4 u_blobs[N];   // x, y, r, stretch   (uv: height = 1, y up)
uniform vec2 u_dir[N];     // unit direction of motion
uniform vec3 u_trail[T];   // x, y, r   (K nodes per blob, head → tip)
uniform float u_smooth;    // smooth-union radius

const float PI = 3.14159265;
#define SK u_smooth
const float ZMAX = 0.22;   // above every possible surface point

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

// Smooth union (log-sum-exp) of all spheres: d = -SK * log(sum exp(-d_i / SK)).
// Each blob is an ellipsoid stretched by s along its motion and squeezed across it.
void addSphere(vec3 p, vec2 c, float r, vec2 dir, float s, inout float sum, inout vec3 gsum, bool wantGrad) {
  vec2 d = p.xy - c;
  vec2 perp = vec2(-dir.y, dir.x);
  vec3 l = vec3(dot(d, dir) / s, dot(d, perp) * s, p.z);
  float len = length(l);
  float w = exp((r - len) / SK);
  sum += w;
  if (wantGrad) {
    vec3 u = l / max(len, 1e-6);
    gsum += w * vec3(dir * (u.x / s) + perp * (u.y * s), u.z);
  }
}

// Tapered capsule lying in the z = 0 plane: one segment of a liquid tail
void addCone(vec3 p, vec2 a, float ra, vec2 b, float rb, inout float sum, inout vec3 gsum, bool wantGrad) {
  vec2 ba = b - a;
  float h = clamp(dot(p.xy - a, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  vec3 q = vec3(p.xy - a - ba * h, p.z);
  float len = length(q);
  float w = exp((mix(ra, rb, h) - len) / SK);
  sum += w;
  if (wantGrad) gsum += w * q / max(len, 1e-6);
}

float scene(vec3 p, bool wantGrad, out vec3 grad) {
  float sum = 0.0;
  vec3 gsum = vec3(0.0);
  for (int i = 0; i < N; i++) {
    addSphere(p, u_blobs[i].xy, u_blobs[i].z, u_dir[i], u_blobs[i].w, sum, gsum, wantGrad);
    vec3 prev = vec3(u_blobs[i].xy, u_trail[i * K].z);
    for (int k = 0; k < K; k++) {
      vec3 node = u_trail[i * K + k];
      addCone(p, prev.xy, prev.z, node.xy, node.z, sum, gsum, wantGrad);
      prev = node;
    }
  }
  grad = gsum / max(sum, 1e-30);
  return -SK * log(max(sum, 1e-30));
}

vec3 env(vec3 r, float dark) {
  // Horizon sits a bit below the ball's centre, like a real chrome sphere photo
  float y = r.y + 0.22;
  vec3 skyL = mix(vec3(0.78, 0.83, 0.95), vec3(1.0), smoothstep(0.05, 0.7, y));
  vec3 groundL = mix(vec3(0.24, 0.23, 0.3), vec3(0.62, 0.58, 0.68), smoothstep(-0.05, -0.75, y));
  vec3 skyD = mix(vec3(0.08, 0.12, 0.3), vec3(0.72, 0.88, 1.0), smoothstep(0.1, 0.85, y));
  vec3 groundD = mix(vec3(0.1, 0.06, 0.2), vec3(0.36, 0.16, 0.48), smoothstep(-0.05, -0.8, y));
  vec3 col = mix(mix(groundL, groundD, dark), mix(skyL, skyD, dark), smoothstep(-0.02, 0.02, y));
  col += (1.0 - smoothstep(0.0, 0.06, abs(y - 0.03))) * mix(0.25, 0.5, dark) * mix(vec3(1.0), vec3(0.4, 0.95, 1.0), dark);
  float box1 = 1.0 - smoothstep(0.0, 0.08, max(abs(r.x + 0.42) - 0.13, abs(y - 0.5) - 0.22));
  float box2 = 1.0 - smoothstep(0.0, 0.08, max(abs(r.x - 0.55) - 0.05, abs(y - 0.3) - 0.28));
  col += (box1 * 0.9 + box2 * 0.5) * mix(vec3(1.0), vec3(0.75, 0.95, 1.0), dark);
  // Coloured panels low on the sides: pink left, cyan right
  col += (1.0 - smoothstep(0.0, 0.2, length(vec2(r.x, y) - vec2(-0.7, -0.35)) - 0.1)) * mix(vec3(1.0, 0.45, 0.8), vec3(1.0, 0.3, 0.9), dark) * 0.35;
  col += (1.0 - smoothstep(0.0, 0.2, length(vec2(r.x, y) - vec2(0.7, -0.45)) - 0.1)) * mix(vec3(0.4, 0.9, 1.0), vec3(0.2, 0.95, 1.0), dark) * 0.35;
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

  // ── Silhouette: distance in the z = 0 plane (all sphere centres lie on it) ──
  float d0 = scene(vec3(uv, 0.0), false, grad);
  float alpha = 1.0 - smoothstep(-px, px, d0);

  // ── Background ──
  vec3 bgL = mix(vec3(0.72, 0.76, 0.86), vec3(0.93, 0.94, 0.97), uv.y);
  vec3 bgD = mix(vec3(0.02, 0.02, 0.05), vec3(0.07, 0.06, 0.16), uv.y);
  vec3 bg = mix(bgL, bgD, u_dark);
  vec3 holoBg = 0.5 + 0.5 * cos(6.2831 * (uv.x * 0.35 - uv.y * 0.2 + t * 0.02 + vec3(0.0, 0.33, 0.67)));
  bg = mix(bg, bg * (0.75 + 0.5 * holoBg), mix(0.18, 0.25, u_dark));

  vec3 stars = vec3(0.0);
  vec2 base = floor(uv * 6.0);
  for (int yy = -1; yy <= 1; yy++) {
    for (int xx = -1; xx <= 1; xx++) {
      vec2 cell = base + vec2(float(xx), float(yy));
      float h = hash(cell);
      if (h < 0.55) continue;
      vec2 sp = (cell + 0.25 + 0.5 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 6.0;
      float life = fract(t / (3.0 + 4.0 * hash(cell + 5.3)) + h * 7.0);
      float e = sin(PI * life);
      e *= e;
      if (e < 0.01) continue;
      float size = (0.012 + 0.02 * hash(cell + 1.3)) * (0.5 + 0.5 * e);
      vec2 d = rot(life * 1.2 + h * 6.28) * (uv - sp);
      if (dot(d, d) > size * size * 9.0) continue;
      stars += prism(d, size) * e;
    }
  }
  stars = clamp(stars, 0.0, 1.0);
  bg = mix(mix(bg, vec3(0.42, 0.34, 0.92), stars), mix(bg, vec3(1.0), stars) + stars * vec3(0.1, 0.3, 0.4), u_dark);

  // Soft contact shadow (light) / neon glow (dark) around the liquid
  float halo = (1.0 - smoothstep(0.0, 0.045, d0)) * (1.0 - alpha);
  bg = mix(bg, bg * 0.82, halo * 0.6 * (1.0 - u_dark));
  bg += halo * 0.3 * u_dark * vec3(0.3, 0.85, 1.0);

  // ── Surface ──
  vec3 col = bg;
  if (d0 < px) {
    // Bisection between the centre plane (inside) and ZMAX (outside)
    float lo = 0.0;
    float hi = ZMAX;
    for (int k = 0; k < 13; k++) {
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
    vec3 rdir = reflect(vec3(0.0, 0.0, -1.0), n);
    vec3 chrome = env(rdir, u_dark);
    vec3 irid = 0.5 + 0.5 * cos(6.2831 * (rdir.x * 0.9 + rdir.y * 0.4 + t * 0.03 + vec3(0.0, 0.33, 0.67)));
    chrome = mix(chrome, chrome * (0.6 + 0.7 * irid), mix(0.22, 0.35, u_dark));
    chrome += pow(max(dot(rdir, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 80.0) * 0.8;
    chrome *= 0.78 + 0.22 * n.z;
    col = mix(bg, chrome, alpha);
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
    float size = r * 0.3 * (0.6 + 0.4 * e);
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

  const applyForces = (t) => {
    blobs.forEach(({ body, r }, i) => {
      const p = body.position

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
      trails[i].forEach((node, k) => {
        const o = (i * TRAIL_SCALE.length + k) * 3
        trailData[o] = node.position.x / h
        trailData[o + 1] = 1 - node.position.y / h
        trailData[o + 2] = (r * TRAIL_SCALE[k]) / h
      })
    })
    gl.uniform2f(u.res, canvas.width, canvas.height)
    gl.uniform1f(u.time, t)
    gl.uniform1f(u.dark, dark)
    gl.uniform1f(u.smooth, SMOOTH + (SMOOTH_HELD - SMOOTH) * grip)
    gl.uniform4fv(u.blobs, blobData)
    gl.uniform2fv(u.dir, dirData)
    gl.uniform3fv(u.trail, trailData)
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
