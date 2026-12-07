"use client"
import { useEffect, useRef } from 'react'

// 💿 Y2K liquid chrome background (raw WebGL, no dependency).
// Metaballs merge into one liquid metal surface; each pixel reflects a fake
// "chrome horizon" environment with a holographic tint, one blob follows the
// pointer, and four-point Y2K stars twinkle in the empty space.
// Falls back to a static CSS gradient when WebGL is unavailable.

const BLOBS = 7

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

const FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_mouseOn;
uniform float u_dark;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Fake environment the chrome reflects: bright sky, hard dark horizon, warm ground
vec3 env(vec3 r, float dark) {
  float y = r.y;
  vec3 skyL = mix(vec3(0.78, 0.83, 0.95), vec3(1.0), smoothstep(0.05, 0.7, y));
  vec3 groundL = mix(vec3(0.16, 0.16, 0.22), vec3(0.62, 0.58, 0.66), smoothstep(-0.05, -0.75, y));
  vec3 skyD = mix(vec3(0.10, 0.14, 0.32), vec3(0.75, 0.9, 1.0), smoothstep(0.1, 0.85, y));
  vec3 groundD = mix(vec3(0.01, 0.01, 0.04), vec3(0.28, 0.12, 0.38), smoothstep(-0.05, -0.8, y));
  vec3 sky = mix(skyL, skyD, dark);
  vec3 ground = mix(groundL, groundD, dark);
  vec3 col = mix(ground, sky, smoothstep(-0.015, 0.015, y));
  // Thin bright rim right above the horizon line
  col += (1.0 - smoothstep(0.0, 0.06, abs(y - 0.03))) * mix(0.25, 0.5, dark) * mix(vec3(1.0), vec3(0.4, 0.95, 1.0), dark);
  return col;
}

void main() {
  float aspect = u_res.x / u_res.y;
  vec2 uv = gl_FragCoord.xy / u_res.y;
  float t = u_time;

  // Metaball field and its analytic gradient
  float f = 0.0;
  vec2 g = vec2(0.0);
  for (int i = 0; i < ${BLOBS}; i++) {
    float fi = float(i);
    vec2 c = vec2(
      aspect * (0.5 + 0.4 * sin(t * (0.10 + 0.027 * fi) + fi * 1.7)),
      0.5 + 0.38 * cos(t * (0.083 + 0.021 * fi) + fi * 2.3)
    );
    float r = 0.07 + 0.035 * sin(fi * 3.1 + 1.0);
    vec2 d = uv - c;
    float dd = dot(d, d) + 1e-4;
    f += r * r / dd;
    g += -2.0 * r * r * d / (dd * dd);
  }
  {
    float r = 0.085 * u_mouseOn;
    vec2 d = uv - u_mouse;
    float dd = dot(d, d) + 1e-4;
    f += r * r / dd;
    g += -2.0 * r * r * d / (dd * dd);
  }

  // Background: silver (light) or deep space (dark), with a faint holographic wash
  vec3 bgL = mix(vec3(0.72, 0.76, 0.86), vec3(0.93, 0.94, 0.97), uv.y);
  vec3 bgD = mix(vec3(0.02, 0.02, 0.05), vec3(0.07, 0.06, 0.16), uv.y);
  vec3 bg = mix(bgL, bgD, u_dark);
  vec3 holoBg = 0.5 + 0.5 * cos(6.2831 * (uv.x * 0.35 - uv.y * 0.2 + t * 0.02 + vec3(0.0, 0.33, 0.67)));
  bg = mix(bg, bg * (0.75 + 0.5 * holoBg), mix(0.18, 0.25, u_dark));

  // Four-point Y2K stars in a sparse grid
  vec2 cell = floor(uv * 7.0);
  float h = hash(cell);
  if (h > 0.62) {
    vec2 sp = (cell + 0.2 + 0.6 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 7.0;
    vec2 d = uv - sp;
    float tw = pow(0.5 + 0.5 * sin(t * (0.8 + 2.0 * h) + h * 40.0), 3.0);
    float size = 0.6 + 0.8 * hash(cell + 1.3);
    float star = exp(-abs(d.x) * 420.0 / size) * exp(-abs(d.y) * 38.0 / size)
               + exp(-abs(d.y) * 420.0 / size) * exp(-abs(d.x) * 38.0 / size)
               + exp(-length(d) * 160.0 / size) * 0.8;
    vec3 starCol = mix(vec3(0.45, 0.4, 0.85), vec3(0.85, 0.95, 1.0), u_dark);
    bg = mix(bg, starCol, clamp(star * tw, 0.0, 1.0));
  }

  // Chrome surface
  float aa = length(g) * 1.5 / u_res.y + 0.002;
  float alpha = smoothstep(1.0 - aa, 1.0 + aa, f);
  vec3 n = normalize(vec3(-g / max(f, 1e-3) * 0.075, 1.0));
  vec3 rdir = reflect(vec3(0.0, 0.0, -1.0), n);
  vec3 chrome = env(rdir, u_dark);
  vec3 irid = 0.5 + 0.5 * cos(6.2831 * (rdir.x * 0.9 + rdir.y * 0.4 + t * 0.03 + vec3(0.0, 0.33, 0.67)));
  chrome = mix(chrome, chrome * (0.55 + 0.75 * irid), mix(0.28, 0.4, u_dark));
  float spec = pow(max(dot(rdir, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 60.0);
  chrome += spec * 0.9;

  // Soft contact shadow (light) / neon halo (dark) around the blobs
  float halo = smoothstep(0.35, 1.0, f) * (1.0 - alpha);
  bg = mix(bg, bg * 0.82, halo * 0.6 * (1.0 - u_dark));
  bg += halo * 0.35 * u_dark * vec3(0.3, 0.85, 1.0);

  gl_FragColor = vec4(mix(bg, chrome, alpha), 1.0);
}
`

const FALLBACK = {
  light: 'linear-gradient(160deg, #eef0f6 0%, #c9cfdf 55%, #b4bbd0 100%)',
  dark: 'linear-gradient(160deg, #121029 0%, #07070f 60%, #040409 100%)',
}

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
      mouse: gl.getUniformLocation(program, 'u_mouse'),
      mouseOn: gl.getUniformLocation(program, 'u_mouseOn'),
      dark: gl.getUniformLocation(program, 'u_dark'),
    }

    // 🎯 Render below native resolution: the surface is smooth, it scales up fine
    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 1.5) * 0.75
      canvas.width = Math.floor(window.innerWidth * scale)
      canvas.height = Math.floor(window.innerHeight * scale)
      gl.viewport(0, 0, canvas.width, canvas.height)
    }

    // 🎯 Pointer blob eases towards the cursor and fades in/out
    const target = { x: 0.5, y: 0.5, on: 0 }
    const mouse = { x: 0.5, y: 0.5, on: 0 }
    const onPointerMove = (e) => {
      const h = window.innerHeight
      target.x = e.clientX / h
      target.y = (h - e.clientY) / h
      target.on = e.pointerType === 'mouse' ? 1 : 0
    }
    const onPointerLeave = () => { target.on = 0 }

    let dark = isDark() ? 1 : 0
    const observer = new MutationObserver(() => {
      dark = isDark() ? 1 : 0
      if (reduceMotion) draw(performance.now())
    })
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })

    const start = performance.now()
    let frame
    const draw = (now) => {
      mouse.x += (target.x - mouse.x) * 0.06
      mouse.y += (target.y - mouse.y) * 0.06
      mouse.on += (target.on - mouse.on) * 0.05
      gl.uniform2f(u.res, canvas.width, canvas.height)
      gl.uniform1f(u.time, reduceMotion ? 12 : (now - start) / 1000)
      gl.uniform2f(u.mouse, mouse.x, mouse.y)
      gl.uniform1f(u.mouseOn, reduceMotion ? 0 : mouse.on)
      gl.uniform1f(u.dark, dark)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const loop = (now) => {
      draw(now)
      frame = requestAnimationFrame(loop)
    }

    const onResize = () => {
      resize()
      if (reduceMotion) draw(performance.now())
    }

    resize()
    if (reduceMotion) draw(performance.now())
    else frame = requestAnimationFrame(loop)

    window.addEventListener('resize', onResize)
    window.addEventListener('pointermove', onPointerMove)
    document.documentElement.addEventListener('pointerleave', onPointerLeave)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onPointerMove)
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
