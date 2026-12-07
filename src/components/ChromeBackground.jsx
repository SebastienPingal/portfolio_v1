"use client"
import { useEffect, useRef } from 'react'

// 💿 Y2K liquid chrome background (raw WebGL, no dependency).
//
// Physics (JS, simple spring/damper sim in "uv" units, height = 1):
//   - each blob is pulled towards its own wandering target, so the mass keeps
//     splitting up…
//   - …while a short-range cohesion force pulls blobs together, so they keep
//     merging again (and push back when they overlap too much)
//   - the pointer attracts nearby blobs; a click/tap splashes them apart
//   - every blob drags a tail of droplets attached by damped springs: they lag
//     behind when it accelerates and snap back when it slows down
// Rendering (fragment shader):
//   - metaball field with analytic gradient; fast blobs are stretched along
//     their velocity
//   - surface height h = sqrt(1 - 1/field) gives true hemispheres and smooth
//     liquid bridges; normals reflect a fake studio environment (sky, hard
//     horizon, ground, two softboxes) with a holographic tint
//   - prismatic four-point Y2K sparkles in the background and glints that
//     twinkle on the chrome
// Falls back to a static CSS gradient when WebGL is unavailable.

const N = 7
const TRAIL = 3
const TRAIL_SCALE = [0.62, 0.45, 0.3]

const blobRadius = (i) => 0.06 + 0.025 * Math.sin(i * 3.1 + 1.0)

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const FRAGMENT = `
precision highp float;
#define N ${N}
#define T ${N * TRAIL}
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform vec4 u_blobs[N];   // x, y, vx, vy
uniform vec3 u_trail[T];   // x, y, r
uniform vec3 u_mouse;      // x, y, r

const float PI = 3.14159265;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float blobR(float fi) { return 0.06 + 0.025 * sin(fi * 3.1 + 1.0); }
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

void addBall(vec2 uv, vec2 c, float r, inout float f, inout vec2 g) {
  vec2 d = uv - c;
  float dd = dot(d, d) + 1e-4;
  f += r * r / dd;
  g += -2.0 * r * r * d / (dd * dd);
}

// Fake studio environment reflected by the chrome
vec3 env(vec3 r, float dark) {
  float y = r.y;
  vec3 skyL = mix(vec3(0.78, 0.83, 0.95), vec3(1.0), smoothstep(0.05, 0.7, y));
  vec3 groundL = mix(vec3(0.14, 0.14, 0.2), vec3(0.6, 0.56, 0.64), smoothstep(-0.05, -0.75, y));
  vec3 skyD = mix(vec3(0.08, 0.12, 0.3), vec3(0.72, 0.88, 1.0), smoothstep(0.1, 0.85, y));
  vec3 groundD = mix(vec3(0.01, 0.01, 0.04), vec3(0.3, 0.12, 0.4), smoothstep(-0.05, -0.8, y));
  vec3 col = mix(mix(groundL, groundD, dark), mix(skyL, skyD, dark), smoothstep(-0.015, 0.015, y));
  col += (1.0 - smoothstep(0.0, 0.06, abs(y - 0.03))) * mix(0.25, 0.5, dark) * mix(vec3(1.0), vec3(0.4, 0.95, 1.0), dark);
  // Two softboxes: the bright rectangles that make metal read as metal
  float box1 = 1.0 - smoothstep(0.0, 0.07, max(abs(r.x + 0.42) - 0.13, abs(r.y - 0.5) - 0.24));
  float box2 = 1.0 - smoothstep(0.0, 0.07, max(abs(r.x - 0.55) - 0.05, abs(r.y - 0.32) - 0.3));
  col += (box1 + box2 * 0.6) * mix(vec3(1.0), vec3(0.75, 0.95, 1.0), dark);
  return col;
}

// Y2K sparkle: concave four-point body, long thin spikes, short diagonals, core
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

// Slightly different size per channel = prismatic fringe
vec3 prism(vec2 d, float size) {
  return vec3(sparkle(d, size * 1.08), sparkle(d, size), sparkle(d, size * 0.92));
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res.y;
  float t = u_time;

  // ── Metaball field ──
  float f = 0.0;
  vec2 g = vec2(0.0);
  for (int i = 0; i < N; i++) {
    float r = blobR(float(i));
    vec2 v = u_blobs[i].zw;
    float sp = length(v);
    vec2 dir = sp > 1e-4 ? v / sp : vec2(1.0, 0.0);
    vec2 perp = vec2(-dir.y, dir.x);
    float s = 1.0 + min(sp * 1.2, 0.55);
    vec2 d = uv - u_blobs[i].xy;
    vec2 dl = vec2(dot(d, dir) / s, dot(d, perp) * s);
    float dd = dot(dl, dl) + 1e-4;
    f += r * r / dd;
    vec2 gLocal = -2.0 * r * r * dl / (dd * dd);
    g += dir * (gLocal.x / s) + perp * (gLocal.y * s);
  }
  for (int i = 0; i < T; i++) addBall(uv, u_trail[i].xy, u_trail[i].z, f, g);
  if (u_mouse.z > 0.001) addBall(uv, u_mouse.xy, u_mouse.z, f, g);

  // ── Background ──
  vec3 bgL = mix(vec3(0.72, 0.76, 0.86), vec3(0.93, 0.94, 0.97), uv.y);
  vec3 bgD = mix(vec3(0.02, 0.02, 0.05), vec3(0.07, 0.06, 0.16), uv.y);
  vec3 bg = mix(bgL, bgD, u_dark);
  vec3 holoBg = 0.5 + 0.5 * cos(6.2831 * (uv.x * 0.35 - uv.y * 0.2 + t * 0.02 + vec3(0.0, 0.33, 0.67)));
  bg = mix(bg, bg * (0.75 + 0.5 * holoBg), mix(0.18, 0.25, u_dark));

  // Sparkles: one candidate per grid cell, checked in the 3x3 neighbourhood
  vec3 stars = vec3(0.0);
  vec2 base = floor(uv * 6.0);
  for (int yy = -1; yy <= 1; yy++) {
    for (int xx = -1; xx <= 1; xx++) {
      vec2 cell = base + vec2(float(xx), float(yy));
      float h = hash(cell);
      if (h < 0.55) continue;
      vec2 sp = (cell + 0.25 + 0.5 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 6.0;
      float period = 3.0 + 4.0 * hash(cell + 5.3);
      float life = fract(t / period + h * 7.0);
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
  vec3 starL = mix(bg, vec3(0.42, 0.34, 0.92), stars);
  vec3 starD = mix(bg, vec3(1.0), stars) + stars * vec3(0.1, 0.3, 0.4);
  bg = mix(starL, starD, u_dark);

  // Soft contact shadow (light) / neon halo (dark)
  float aa = length(g) * 1.5 / u_res.y + 0.002;
  float alpha = smoothstep(1.0 - aa, 1.0 + aa, f);
  float halo = smoothstep(0.35, 1.0, f) * (1.0 - alpha);
  bg = mix(bg, bg * 0.8, halo * 0.6 * (1.0 - u_dark));
  bg += halo * 0.35 * u_dark * vec3(0.3, 0.85, 1.0);

  // ── Chrome surface ──
  float fs = max(f, 1.0);
  float H = sqrt(max(1.0 - 1.0 / fs, 1e-4));
  vec2 gH = g / (2.0 * H * fs * fs);
  vec3 n = normalize(vec3(-gH * 0.075, 1.0));
  vec3 rdir = reflect(vec3(0.0, 0.0, -1.0), n);
  vec3 chrome = env(rdir, u_dark);
  vec3 irid = 0.5 + 0.5 * cos(6.2831 * (rdir.x * 0.9 + rdir.y * 0.4 + t * 0.03 + vec3(0.0, 0.33, 0.67)));
  chrome = mix(chrome, chrome * (0.55 + 0.75 * irid), mix(0.25, 0.38, u_dark));
  chrome += pow(max(dot(rdir, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 60.0) * 0.8;
  chrome *= 0.8 + 0.2 * n.z;

  vec3 col = mix(bg, chrome, alpha);

  // Glints twinkling on each chrome ball, near its highlight
  vec3 glint = vec3(0.0);
  for (int i = 0; i < N; i++) {
    float fi = float(i);
    float r = blobR(fi);
    float life = fract(t / (2.6 + fi * 0.37) + fi * 0.13);
    float e = sin(PI * life);
    e = e * e * e;
    if (e < 0.02) continue;
    vec2 d = rot(life * 0.9) * (uv - (u_blobs[i].xy + vec2(-0.3, 0.36) * r));
    float size = r * 0.3 * (0.6 + 0.4 * e);
    if (dot(d, d) > size * size * 9.0) continue;
    glint += prism(d, size) * e;
  }
  col = mix(col, vec3(1.0), clamp(glint, 0.0, 1.0));

  gl_FragColor = vec4(col, 1.0);
}
`

const FALLBACK = {
  light: 'linear-gradient(160deg, #eef0f6 0%, #c9cfdf 55%, #b4bbd0 100%)',
  dark: 'linear-gradient(160deg, #121029 0%, #07070f 60%, #040409 100%)',
}

// 🎯 Physics tuning
const K_WANDER = 1.1      // pull towards each blob's wandering target
const K_COHESION = 5      // pull between nearby blobs
const K_REPEL = 16        // push when blobs overlap too much
const K_MOUSE = 7         // pointer attraction
const MOUSE_RANGE = 0.4
const DAMPING = 1.6
const K_TRAIL = 38        // tail spring stiffness
const TRAIL_DAMPING = 6
const SPLASH = 1.5        // click impulse
const SPLASH_RANGE = 0.45
const BOUNCE = 0.6

const wanderTarget = (i, t, aspect) => ({
  x: aspect * (0.5 + 0.4 * Math.sin(t * (0.1 + 0.027 * i) + i * 1.7)),
  y: 0.5 + 0.38 * Math.cos(t * (0.083 + 0.021 * i) + i * 2.3),
})

const compile = (gl, type, source) => {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('🔴 Chrome shader:', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}

const ChromeBackground = ({ className = '' }) => {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = document.documentElement
    const isDark = () => root.classList.contains('dark')
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' })
    const vs = gl && compile(gl, gl.VERTEX_SHADER, VERTEX)
    const fs = gl && compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
    const program = gl && vs && fs && gl.createProgram()
    if (program) {
      gl.attachShader(program, vs)
      gl.attachShader(program, fs)
      gl.linkProgram(program)
    }

    // 🎯 No WebGL (or shader failure): static gradient instead
    if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const paint = () => { canvas.style.background = isDark() ? FALLBACK.dark : FALLBACK.light }
      paint()
      const observer = new MutationObserver(paint)
      observer.observe(root, { attributes: true, attributeFilter: ['class'] })
      return () => observer.disconnect()
    }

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
      trail: gl.getUniformLocation(program, 'u_trail'),
      mouse: gl.getUniformLocation(program, 'u_mouse'),
    }

    // 🎯 Render below native resolution: the surface is smooth, it scales up fine
    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 1.5) * 0.75
      canvas.width = Math.floor(window.innerWidth * scale)
      canvas.height = Math.floor(window.innerHeight * scale)
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
    const aspect = () => window.innerWidth / window.innerHeight

    // ── Simulation state ──
    const startT = 12
    const blobs = Array.from({ length: N }, (_, i) => {
      const p = wanderTarget(i, startT, aspect())
      return { x: p.x, y: p.y, vx: 0, vy: 0, r: blobRadius(i) }
    })
    const trails = blobs.map((b) => Array.from({ length: TRAIL }, () => ({ x: b.x, y: b.y, vx: 0, vy: 0 })))
    const pointer = { x: 0.5, y: 0.5, on: 0, targetOn: 0, tx: 0.5, ty: 0.5 }

    const toUv = (clientX, clientY) => {
      const h = window.innerHeight
      return { x: clientX / h, y: (h - clientY) / h }
    }

    const onPointerMove = (e) => {
      const p = toUv(e.clientX, e.clientY)
      pointer.tx = p.x
      pointer.ty = p.y
      pointer.targetOn = e.pointerType === 'mouse' ? 1 : 0
    }
    const onPointerLeave = () => { pointer.targetOn = 0 }
    const onPointerDown = (e) => {
      const c = toUv(e.clientX, e.clientY)
      blobs.forEach((b) => {
        const dx = b.x - c.x
        const dy = b.y - c.y
        const d = Math.hypot(dx, dy) || 1e-3
        if (d > SPLASH_RANGE) return
        const imp = SPLASH * (1 - d / SPLASH_RANGE)
        b.vx += (dx / d) * imp
        b.vy += (dy / d) * imp
      })
    }

    const step = (dt, t) => {
      const ar = aspect()
      pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 12)
      pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 12)
      pointer.on += (pointer.targetOn - pointer.on) * Math.min(1, dt * 4)

      const ax = new Array(N).fill(0)
      const ay = new Array(N).fill(0)

      for (let i = 0; i < N; i++) {
        const b = blobs[i]
        const target = wanderTarget(i, t, ar)
        ax[i] += (target.x - b.x) * K_WANDER
        ay[i] += (target.y - b.y) * K_WANDER

        for (let j = i + 1; j < N; j++) {
          const o = blobs[j]
          const dx = o.x - b.x
          const dy = o.y - b.y
          const d = Math.hypot(dx, dy) || 1e-3
          const rest = (b.r + o.r) * 1.05
          if (d > (b.r + o.r) * 3.2) continue
          const k = d < rest ? K_REPEL : K_COHESION
          const s = (d - rest) * k
          ax[i] += (dx / d) * s
          ay[i] += (dy / d) * s
          ax[j] -= (dx / d) * s
          ay[j] -= (dy / d) * s
        }

        if (pointer.on > 0.05) {
          const dx = pointer.x - b.x
          const dy = pointer.y - b.y
          const d = Math.hypot(dx, dy) || 1e-3
          if (d < MOUSE_RANGE) {
            const pull = K_MOUSE * (1 - d / MOUSE_RANGE) * pointer.on
            ax[i] += (dx / d) * pull
            ay[i] += (dy / d) * pull
          }
        }
      }

      const damp = Math.exp(-DAMPING * dt)
      blobs.forEach((b, i) => {
        b.vx = (b.vx + ax[i] * dt) * damp
        b.vy = (b.vy + ay[i] * dt) * damp
        b.x += b.vx * dt
        b.y += b.vy * dt
        // 🎯 Bounce on the screen edges
        if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * BOUNCE }
        if (b.x > ar - b.r) { b.x = ar - b.r; b.vx = -Math.abs(b.vx) * BOUNCE }
        if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * BOUNCE }
        if (b.y > 1 - b.r) { b.y = 1 - b.r; b.vy = -Math.abs(b.vy) * BOUNCE }
      })

      // 🎯 Tails: chain of damped springs, each droplet chasing the previous one
      const trailDamp = Math.exp(-TRAIL_DAMPING * dt)
      trails.forEach((chain, i) => {
        let prev = blobs[i]
        chain.forEach((node) => {
          node.vx = (node.vx + (prev.x - node.x) * K_TRAIL * dt) * trailDamp
          node.vy = (node.vy + (prev.y - node.y) * K_TRAIL * dt) * trailDamp
          node.x += node.vx * dt
          node.y += node.vy * dt
          prev = node
        })
      })
    }

    const blobData = new Float32Array(N * 4)
    const trailData = new Float32Array(N * TRAIL * 3)

    let dark = isDark() ? 1 : 0
    const draw = (t) => {
      blobs.forEach((b, i) => {
        blobData.set([b.x, b.y, b.vx, b.vy], i * 4)
        trails[i].forEach((node, k) => {
          trailData.set([node.x, node.y, b.r * TRAIL_SCALE[k]], (i * TRAIL + k) * 3)
        })
      })
      gl.uniform2f(u.res, canvas.width, canvas.height)
      gl.uniform1f(u.time, t)
      gl.uniform1f(u.dark, dark)
      gl.uniform4fv(u.blobs, blobData)
      gl.uniform3fv(u.trail, trailData)
      gl.uniform3f(u.mouse, pointer.x, pointer.y, 0.055 * pointer.on)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    const observer = new MutationObserver(() => {
      dark = isDark() ? 1 : 0
      if (reduceMotion) draw(startT)
    })
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })

    // 🎯 Fixed sub-steps keep the springs stable whatever the frame rate
    const SUB = 1 / 120
    const startNow = performance.now()
    let last = startNow
    let acc = 0
    let frame
    const loop = (now) => {
      acc += Math.min(0.1, (now - last) / 1000)
      last = now
      const t = startT + (now - startNow) / 1000
      while (acc >= SUB) {
        step(SUB, t)
        acc -= SUB
      }
      draw(t)
      frame = requestAnimationFrame(loop)
    }

    const onResize = () => {
      resize()
      if (reduceMotion) draw(startT)
    }

    resize()
    if (reduceMotion) {
      draw(startT)
    } else {
      frame = requestAnimationFrame(loop)
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerdown', onPointerDown)
      document.documentElement.addEventListener('pointerleave', onPointerLeave)
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      document.documentElement.removeEventListener('pointerleave', onPointerLeave)
      gl.deleteProgram(program)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      gl.deleteBuffer(buffer)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`h-full w-full overflow-hidden fixed pointer-events-none ${className}`}
    />
  )
}

export default ChromeBackground
