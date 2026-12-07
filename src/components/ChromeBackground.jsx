"use client"
import { useEffect, useRef } from 'react'

// 💿 Y2K liquid chrome background.
//
// three.js renders real 3D liquid metal: a MarchingCubes surface filled from our
// own metaball field, with an iridescent fully-metallic material reflecting a
// holographic "studio" (sky, hard horizon, softboxes, pink/cyan panels).
// matter.js runs the 2D physics: blobs are circle bodies whose collision radius
// is smaller than their visual radius, so they overlap and merge visually without
// ever collapsing into each other. Each blob drags a tail of collision-less
// droplets on soft constraints. We only add a few forces: wandering, gentle
// cohesion, and the pointer (hover = slight pull, hold = magnet).
// Both libraries are loaded on demand, only when this theme is shown.

const N = 7
const TRAIL_SCALE = [0.6, 0.45, 0.3]
const KERNEL = 2.2                                    // field support radius / visual radius
const ISOLATION = (1 - 1 / (KERNEL * KERNEL)) ** 2    // surface sits exactly at the visual radius
const COLLISION_SCALE = 0.72                          // collision radius / visual radius

// 🎯 Forces, in px/s², scaled by the viewport height
const WANDER = 0.9          // spring towards each blob's wandering target (per second²)
const COHESION = 0.35       // pull between nearby blobs
const HOVER = 0.6           // pointer pull while hovering
const HOVER_RANGE = 0.35
const MAGNET = 3.0          // pointer pull while the button is held
const MAGNET_SOFT = 0.25    // below this distance the magnet pull fades out (no overshoot)
const AIR = 0.035           // matter.js air friction, calm drift
const AIR_HELD = 0.09       // thicker "liquid" while gathered under the magnet

const FALLBACK = {
  light: 'linear-gradient(160deg, #eef0f6 0%, #c9cfdf 55%, #b4bbd0 100%)',
  dark: 'linear-gradient(160deg, #121029 0%, #07070f 60%, #040409 100%)',
}

const blobRadius = (i, h) => h * (0.06 + 0.025 * Math.sin(i * 3.1 + 1.0))

const wanderTarget = (i, t, w, h) => ({
  x: w * (0.5 + 0.4 * Math.sin(t * (0.1 + 0.027 * i) + i * 1.7)),
  y: h * (0.5 + 0.38 * Math.cos(t * (0.083 + 0.021 * i) + i * 2.3)),
})

// ── Textures drawn once with the 2D canvas ──

const makeBackgroundCanvas = (dark) => {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')
  const base = g.createLinearGradient(0, 0, 0, 512)
  if (dark) {
    base.addColorStop(0, '#121029')
    base.addColorStop(1, '#040409')
  } else {
    base.addColorStop(0, '#eef0f6')
    base.addColorStop(1, '#b4bbd0')
  }
  g.fillStyle = base
  g.fillRect(0, 0, 512, 512)
  // Holographic wash
  const holo = g.createLinearGradient(0, 512, 512, 0)
  const a = dark ? 0.1 : 0.16
  holo.addColorStop(0, `rgba(255,120,210,${a})`)
  holo.addColorStop(0.35, `rgba(120,220,255,${a})`)
  holo.addColorStop(0.6, `rgba(255,240,150,${a * 0.7})`)
  holo.addColorStop(1, `rgba(180,140,255,${a})`)
  g.fillStyle = holo
  g.fillRect(0, 0, 512, 512)
  return c
}

// Y2K sparkle: glow, long thin spikes, short diagonals, concave four-point body.
// Drawn three times (red/green/blue, slightly different sizes, additive) so the
// centre is white and the edges get a prismatic fringe.
const makeSparkleCanvas = () => {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')
  g.globalCompositeOperation = 'lighter'

  const layer = (rgb, scale) => {
    const col = (alpha) => `rgba(${rgb},${alpha})`
    g.save()
    g.translate(128, 128)
    g.scale(scale, scale)

    const glow = g.createRadialGradient(0, 0, 0, 0, 0, 64)
    glow.addColorStop(0, col(0.5))
    glow.addColorStop(1, col(0))
    g.fillStyle = glow
    g.beginPath()
    g.arc(0, 0, 64, 0, Math.PI * 2)
    g.fill()

    const spike = (len, width, angle, alpha) => {
      g.save()
      g.rotate(angle)
      const grad = g.createLinearGradient(-len, 0, len, 0)
      grad.addColorStop(0, col(0))
      grad.addColorStop(0.5, col(alpha))
      grad.addColorStop(1, col(0))
      g.fillStyle = grad
      g.beginPath()
      g.moveTo(-len, 0)
      g.quadraticCurveTo(0, -width, len, 0)
      g.quadraticCurveTo(0, width, -len, 0)
      g.fill()
      g.restore()
    }
    spike(120, 5, 0, 1)
    spike(120, 5, Math.PI / 2, 1)
    spike(58, 3, Math.PI / 4, 0.6)
    spike(58, 3, -Math.PI / 4, 0.6)

    g.beginPath()
    for (let k = 0; k <= 72; k++) {
      const a = (k / 72) * Math.PI * 2
      const x = 32 * Math.cos(a) ** 3
      const y = 32 * Math.sin(a) ** 3
      if (k === 0) g.moveTo(x, y)
      else g.lineTo(x, y)
    }
    g.fillStyle = col(1)
    g.fill()
    g.restore()
  }

  layer('255,60,90', 1.06)
  layer('60,255,120', 1)
  layer('70,110,255', 0.94)
  return c
}

const ChromeBackground = ({ className = '' }) => {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = document.documentElement
    const isDark = () => root.classList.contains('dark')
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let cancelled = false
    let cleanup = () => {}

    const showFallback = () => {
      const paint = () => { canvas.style.background = isDark() ? FALLBACK.dark : FALLBACK.light }
      paint()
      const observer = new MutationObserver(paint)
      observer.observe(root, { attributes: true, attributeFilter: ['class'] })
      cleanup = () => observer.disconnect()
    }

    Promise.all([
      import('three'),
      import('three/addons/objects/MarchingCubes.js'),
      import('matter-js'),
    ]).then(([THREE, { MarchingCubes }, matterModule]) => {
      if (cancelled) return
      const Matter = matterModule.default ?? matterModule

      // ── Renderer ──
      let renderer
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
      } catch (error) {
        console.error('🔴 Chrome background: WebGL unavailable', error)
        showFallback()
        return
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))

      const scene = new THREE.Scene()
      // Pixel-space orthographic camera: x right, y up, origin top-left
      const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -4000, 4000)
      camera.position.z = 2000

      // ── Holographic studio reflected by the chrome ──
      const pmrem = new THREE.PMREMGenerator(renderer)
      const buildEnvironment = (dark) => {
        const env = new THREE.Scene()
        const sky = new THREE.Mesh(
          new THREE.SphereGeometry(10, 48, 24),
          new THREE.ShaderMaterial({
            side: THREE.BackSide,
            uniforms: { uDark: { value: dark ? 1 : 0 } },
            vertexShader: `
              varying vec3 vDir;
              void main() {
                vDir = normalize(position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              }
            `,
            fragmentShader: `
              uniform float uDark;
              varying vec3 vDir;
              void main() {
                float y = vDir.y;
                vec3 skyL = mix(vec3(0.78, 0.83, 0.95), vec3(1.0), smoothstep(0.05, 0.7, y));
                vec3 groundL = mix(vec3(0.14, 0.14, 0.2), vec3(0.6, 0.56, 0.64), smoothstep(-0.05, -0.75, y));
                vec3 skyD = mix(vec3(0.08, 0.12, 0.3), vec3(0.72, 0.88, 1.0), smoothstep(0.1, 0.85, y));
                vec3 groundD = mix(vec3(0.01, 0.01, 0.04), vec3(0.3, 0.12, 0.4), smoothstep(-0.05, -0.8, y));
                vec3 col = mix(mix(groundL, groundD, uDark), mix(skyL, skyD, uDark), smoothstep(-0.015, 0.015, y));
                col += (1.0 - smoothstep(0.0, 0.06, abs(y - 0.03))) * mix(0.25, 0.5, uDark) * mix(vec3(1.0), vec3(0.4, 0.95, 1.0), uDark);
                gl_FragColor = vec4(pow(col, vec3(2.2)), 1.0);
              }
            `,
          })
        )
        env.add(sky)

        const panel = (w, h, x, y, z, color, intensity) => {
          const mesh = new THREE.Mesh(
            new THREE.PlaneGeometry(w, h),
            new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
          )
          mesh.position.set(x, y, z)
          mesh.lookAt(0, 0, 0)
          env.add(mesh)
        }
        // Softboxes (what makes metal read as metal) + holographic coloured panels
        panel(3, 2.2, -3, 3.5, 4, 0xffffff, dark ? 2.2 : 3)
        panel(0.8, 4, 4.5, 0.5, 3, 0xffffff, dark ? 1.4 : 2)
        panel(2.2, 2.2, -4.5, -1.5, 2.5, dark ? 0xff4fd8 : 0xff8ad8, dark ? 2.2 : 1.6)
        panel(2.2, 2.2, 3.5, -3, 3, dark ? 0x3ff0ff : 0x7ff3ff, dark ? 2.2 : 1.6)
        panel(3, 1.2, 0, -5, 1, 0xb48cff, dark ? 1.6 : 1.2)

        const texture = pmrem.fromScene(env, 0.02).texture
        env.traverse((o) => {
          o.geometry?.dispose()
          o.material?.dispose()
        })
        return texture
      }

      // ── Liquid metal ──
      const material = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        metalness: 1,
        roughness: 0.06,
        iridescence: 0.8,
        iridescenceIOR: 1.3,
        iridescenceThicknessRange: [120, 420],
      })
      const resolution = window.innerWidth < 700 ? 34 : 48
      const mc = new MarchingCubes(resolution, material, false, false, 40000)
      mc.isolation = ISOLATION
      mc.frustumCulled = false
      scene.add(mc)

      // ── Sparkles: prismatic sprites behind the metal, glints on top of it ──
      const sparkleTexture = new THREE.CanvasTexture(makeSparkleCanvas())
      sparkleTexture.colorSpace = THREE.SRGBColorSpace
      const makeSprite = (front) => {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: sparkleTexture,
          transparent: true,
          depthWrite: false,
          depthTest: !front,
        }))
        sprite.renderOrder = front ? 2 : 0
        scene.add(sprite)
        return sprite
      }
      const stars = Array.from({ length: 16 }, () => ({
        sprite: makeSprite(false),
        x: 0, y: 0,
        size: 0,
        period: 3 + Math.random() * 4,
        phase: Math.random(),
        seed: Math.random() * Math.PI * 2,
        lastLife: 1,
      }))
      const glints = Array.from({ length: N }, (_, i) => ({
        sprite: makeSprite(true),
        period: 2.6 + i * 0.37,
        phase: i * 0.13,
      }))

      // ── Theme ──
      let envTexture = null
      let backgroundTexture = null
      const applyTheme = () => {
        const dark = isDark()
        envTexture?.dispose()
        backgroundTexture?.dispose()
        envTexture = buildEnvironment(dark)
        backgroundTexture = new THREE.CanvasTexture(makeBackgroundCanvas(dark))
        backgroundTexture.colorSpace = THREE.SRGBColorSpace
        scene.environment = envTexture
        scene.background = backgroundTexture
        material.color.set(dark ? 0xffffff : 0xdfe3ec)
        material.iridescence = dark ? 0.9 : 0.7
        ;[...stars, ...glints].forEach(({ sprite }) => {
          // Light mode: violet sparkles on silver; dark mode: additive white light
          sprite.material.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending
          sprite.material.color.set(dark ? 0xffffff : 0x6b55ea)
          sprite.material.needsUpdate = true
        })
        glints.forEach(({ sprite }) => {
          sprite.material.blending = THREE.AdditiveBlending
          sprite.material.color.set(0xffffff)
        })
      }

      // ── Physics ──
      const { Engine, Bodies, Body, Composite, Constraint } = Matter
      const engine = Engine.create({ gravity: { x: 0, y: 0, scale: 0 }, positionIterations: 8, velocityIterations: 6 })

      let w = window.innerWidth
      let h = window.innerHeight
      const startT = 12

      const blobs = Array.from({ length: N }, (_, i) => {
        const r = blobRadius(i, h)
        const p = wanderTarget(i, startT, w, h)
        const body = Bodies.circle(p.x, p.y, r * COLLISION_SCALE, {
          frictionAir: AIR,
          friction: 0,
          frictionStatic: 0,
          restitution: 0.2,
        })
        return { body, r }
      })

      // Tails: droplets that collide with nothing, chained by soft constraints
      const trails = blobs.map(({ body }) => {
        let prev = body
        return TRAIL_SCALE.map(() => {
          const node = Bodies.circle(body.position.x, body.position.y, 2, {
            frictionAir: 0.12,
            density: 0.0002,
            collisionFilter: { group: -1, category: 0x0002, mask: 0 },
          })
          const link = Constraint.create({ bodyA: prev, bodyB: node, length: 1, stiffness: 0.06, damping: 0.08 })
          Composite.add(engine.world, [node, link])
          prev = node
          return node
        })
      })
      Composite.add(engine.world, blobs.map((b) => b.body))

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

      // Acceleration in px/s² → matter.js force (velocity += force / mass * dt², dt in ms)
      const accelerate = (body, ax, ay) => {
        Body.applyForce(body, body.position, { x: body.mass * ax * 1e-6, y: body.mass * ay * 1e-6 })
      }

      const pointer = { x: 0, y: 0, hover: false, held: false }

      const applyForces = (t) => {
        blobs.forEach(({ body, r }, i) => {
          const p = body.position

          // Wandering keeps the mass splitting up (switched off under the magnet)
          if (!pointer.held) {
            const target = wanderTarget(i, t, w, h)
            accelerate(body, (target.x - p.x) * WANDER, (target.y - p.y) * WANDER)
          }

          // Gentle, bounded cohesion keeps it merging again
          for (let j = i + 1; j < N; j++) {
            const o = blobs[j]
            const dx = o.body.position.x - p.x
            const dy = o.body.position.y - p.y
            const d = Math.hypot(dx, dy) || 1
            const range = (r + o.r) * 3.2
            if (d > range) continue
            const a = COHESION * h * (1 - d / range)
            accelerate(body, (dx / d) * a, (dy / d) * a)
            accelerate(o.body, (-dx / d) * a, (-dy / d) * a)
          }

          // Pointer: slight pull on hover, strong saturating magnet while held
          if (pointer.held || pointer.hover) {
            const dx = pointer.x - p.x
            const dy = pointer.y - p.y
            const d = Math.hypot(dx, dy) || 1
            let a = 0
            if (pointer.held) a = MAGNET * h * Math.min(1, d / (MAGNET_SOFT * h))
            else if (d < HOVER_RANGE * h) a = HOVER * h * (1 - d / (HOVER_RANGE * h))
            accelerate(body, (dx / d) * a, (dy / d) * a)
          }

          body.frictionAir = pointer.held ? AIR_HELD : AIR
        })
      }

      // ── Metaball field → MarchingCubes ──
      let gx = new Float32Array(0)
      let gy = new Float32Array(0)
      let gz = new Float32Array(0)
      let sx = 1
      let sy = 1
      let sz = 1

      const layoutGrid = () => {
        sx = (w / 2) * 1.02
        sy = (h / 2) * 1.02
        sz = h * 0.32
        mc.position.set(w / 2, -h / 2, 0)
        mc.scale.set(sx, sy, sz)
        const size = mc.size
        gx = new Float32Array(size)
        gy = new Float32Array(size)
        gz = new Float32Array(size)
        for (let i = 0; i < size; i++) {
          const local = i * mc.delta - 1
          gx[i] = w / 2 + local * sx      // matter.js x
          gy[i] = h / 2 - local * sy      // matter.js y (down)
          gz[i] = local * sz
        }
      }

      const idx = (value, center, scale, flip = false) =>
        ((flip ? center - value : value - center) / scale + 1) / mc.delta

      const addBlob = (cx, cy, r, vx, vy) => {
        const R = r * KERNEL
        const R2 = R * R
        const speed = Math.hypot(vx, vy)
        const s = 1 + Math.min(speed / (h * 1.2), 0.45)
        const dirX = speed > 1e-3 ? vx / speed : 1
        const dirY = speed > 1e-3 ? vy / speed : 0
        const reach = R * s
        const last = mc.size - 2
        const i0 = Math.max(1, Math.floor(idx(cx - reach, w / 2, sx)))
        const i1 = Math.min(last, Math.ceil(idx(cx + reach, w / 2, sx)))
        const j0 = Math.max(1, Math.floor(idx(cy + reach, h / 2, sy, true)))
        const j1 = Math.min(last, Math.ceil(idx(cy - reach, h / 2, sy, true)))
        const k0 = Math.max(1, Math.floor(idx(-R, 0, sz)))
        const k1 = Math.min(last, Math.ceil(idx(R, 0, sz)))
        const { field, size, size2 } = mc

        for (let k = k0; k <= k1; k++) {
          const dz2 = gz[k] * gz[k]
          if (dz2 >= R2) continue
          const zOff = k * size2
          for (let j = j0; j <= j1; j++) {
            const dy = gy[j] - cy
            const yOff = zOff + j * size
            for (let i = i0; i <= i1; i++) {
              const dx = gx[i] - cx
              // Stretch along the velocity: longer in the direction of motion
              const along = (dx * dirX + dy * dirY) / s
              const across = (-dx * dirY + dy * dirX) * s
              const d2 = along * along + across * across + dz2
              if (d2 >= R2) continue
              const q = 1 - d2 / R2
              field[yOff + i] += q * q
            }
          }
        }
      }

      const rebuildSurface = () => {
        mc.reset()
        blobs.forEach(({ body, r }, i) => {
          addBlob(body.position.x, body.position.y, r, body.velocity.x * 60, body.velocity.y * 60)
          trails[i].forEach((node, k) => addBlob(node.position.x, node.position.y, r * TRAIL_SCALE[k], 0, 0))
        })
        mc.update()
      }

      // ── Sparkle animation ──
      const animateSparkles = (t) => {
        stars.forEach((star) => {
          const life = (t / star.period + star.phase) % 1
          if (life < star.lastLife) {
            star.x = Math.random() * w
            star.y = Math.random() * h
            star.size = h * (0.035 + Math.random() * 0.05)
          }
          star.lastLife = life
          const e = Math.sin(Math.PI * life) ** 2
          star.sprite.position.set(star.x, -star.y, -sz * 1.5)
          star.sprite.scale.setScalar(star.size * (0.5 + 0.5 * e))
          star.sprite.material.rotation = life * 1.2 + star.seed
          star.sprite.material.opacity = e
        })
        glints.forEach((glint, i) => {
          const { body, r } = blobs[i]
          const life = (t / glint.period + glint.phase) % 1
          const e = Math.sin(Math.PI * life) ** 3
          glint.sprite.position.set(body.position.x - r * 0.3, -(body.position.y - r * 0.36), sz * 1.5)
          glint.sprite.scale.setScalar(r * 1.1 * (0.6 + 0.4 * e))
          glint.sprite.material.rotation = life * 0.9
          glint.sprite.material.opacity = e
        })
      }

      // ── Layout ──
      const resize = () => {
        w = window.innerWidth
        h = window.innerHeight
        renderer.setSize(w, h, false)
        camera.left = 0
        camera.right = w
        camera.top = 0
        camera.bottom = -h
        camera.updateProjectionMatrix()
        layoutGrid()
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

      // ── Loop: fixed 60 Hz physics steps, render once per frame ──
      const STEP = 1000 / 60
      const startNow = performance.now()
      let last = startNow
      let acc = 0
      let frame

      const render = (t) => {
        rebuildSurface()
        animateSparkles(t)
        renderer.render(scene, camera)
      }

      const loop = (now) => {
        acc += Math.min(100, now - last)
        last = now
        const t = startT + (now - startNow) / 1000
        while (acc >= STEP) {
          applyForces(t)
          Engine.update(engine, STEP)
          acc -= STEP
        }
        render(t)
        frame = requestAnimationFrame(loop)
      }

      applyTheme()
      resize()

      const observer = new MutationObserver(() => {
        applyTheme()
        if (reduceMotion) render(startT)
      })
      observer.observe(root, { attributes: true, attributeFilter: ['class'] })

      const onResize = () => {
        resize()
        if (reduceMotion) render(startT)
      }
      window.addEventListener('resize', onResize)

      if (reduceMotion) {
        render(startT)
      } else {
        window.addEventListener('pointermove', onPointerMove)
        window.addEventListener('pointerdown', onPointerDown)
        window.addEventListener('pointerup', onPointerUp)
        window.addEventListener('pointercancel', onPointerUp)
        window.addEventListener('blur', onPointerUp)
        document.documentElement.addEventListener('pointerleave', onPointerLeave)
        frame = requestAnimationFrame(loop)
      }

      cleanup = () => {
        cancelAnimationFrame(frame)
        observer.disconnect()
        window.removeEventListener('resize', onResize)
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerdown', onPointerDown)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
        window.removeEventListener('blur', onPointerUp)
        document.documentElement.removeEventListener('pointerleave', onPointerLeave)
        Engine.clear(engine)
        Composite.clear(engine.world, false)
        ;[...stars, ...glints].forEach(({ sprite }) => sprite.material.dispose())
        sparkleTexture.dispose()
        envTexture?.dispose()
        backgroundTexture?.dispose()
        mc.geometry.dispose()
        material.dispose()
        pmrem.dispose()
        renderer.dispose()
      }
    }).catch((error) => {
      console.error('🔴 Chrome background failed to load', error)
      if (!cancelled) showFallback()
    })

    return () => {
      cancelled = true
      cleanup()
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
