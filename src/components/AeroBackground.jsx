"use client"
import { useEffect, useRef } from 'react'

// 🫧 Frutiger Aero background: XXL glass bubbles over a glossy sky, pushed, popped and
// blown with the pointer. The engine (physics + WebGL) lives in src/lib/aero/aeroEngine.js
// and is loaded on demand, only when this theme is shown. The canvas fades in on its
// first frame. Falls back to a static sky gradient on failure.

const FALLBACK = {
  light: 'linear-gradient(180deg, #0857db 0%, #39a3ff 45%, #dbf6ff 82%, #8ee04a 86%, #1c8f2c 100%)',
  dark: 'linear-gradient(180deg, #01051a 0%, #05204d 45%, #08607a 82%, #1e6b2a 86%, #04210f 100%)',
}

// 🔊 Soft "plop" for a popped bubble, deeper for big ones (Web Audio, no asset)
let audio = null
const plop = (radius) => {
  try {
    if (!audio) audio = new AudioContext()
    if (audio.state === 'suspended') audio.resume()
    const now = audio.currentTime
    const size = Math.min(1, radius / 150)
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(900 - size * 550, now)
    osc.frequency.exponentialRampToValueAtTime(1900 - size * 900, now + 0.06)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12)
    osc.connect(gain).connect(audio.destination)
    osc.start(now)
    osc.stop(now + 0.13)
  } catch {}
}

const AeroBackground = ({ className = '', sound = false }) => {
  const canvasRef = useRef(null)
  const soundRef = useRef(sound)
  soundRef.current = sound

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = document.documentElement
    let cancelled = false
    let cleanup = () => {}

    const reveal = () => {
      canvas.style.opacity = '1'
    }

    const showFallback = () => {
      reveal()
      const paint = () => {
        canvas.style.background = root.classList.contains('dark') ? FALLBACK.dark : FALLBACK.light
      }
      paint()
      const observer = new MutationObserver(paint)
      observer.observe(root, { attributes: true, attributeFilter: ['class'] })
      cleanup = () => observer.disconnect()
    }

    import('@/lib/aero/aeroEngine')
      .then(({ startAeroEngine }) => {
        if (cancelled) return
        const aero = startAeroEngine(canvas, {
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onFirstFrame: reveal,
          onPop: (radius) => {
            if (soundRef.current) plop(radius)
          },
        })
        cleanup = () => aero.destroy()
      })
      .catch((error) => {
        console.error('🔴 Aero background:', error)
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
      className={`h-full w-full overflow-hidden fixed pointer-events-none transition-opacity duration-500 ${className}`}
      // 100lvh: sized for the viewport with the mobile toolbars hidden, so it stays put
      // while they slide (browsers without lvh keep h-full). Hidden until the first frame.
      style={{ height: '100lvh', opacity: 0 }}
    />
  )
}

export default AeroBackground
