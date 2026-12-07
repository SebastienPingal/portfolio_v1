"use client"
import { useEffect, useRef } from 'react'

// 🌅 Synthwave neon ocean background. The engine (wave simulation + WebGL) lives in
// src/lib/synthwave/synthwaveEngine.js and is loaded on demand, only when this theme
// is shown. Until its first frame, a still poster of the same scene (globals.css,
// body::before) is on screen from the very first paint; the canvas then fades in over
// it. Falls back to a static sunset gradient on failure.

const FALLBACK = {
  light: 'linear-gradient(180deg, #e6dcff 0%, #ffcce8 51%, #d4009e 52%, #f2dcf2 53%, #f2dcf2 100%)',
  dark: 'linear-gradient(180deg, #05010f 0%, #2b0840 51%, #ff2bd6 52%, #12031f 53%, #06020f 100%)',
}

const SynthwaveBackground = ({ className = '' }) => {
  const canvasRef = useRef(null)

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

    import('@/lib/synthwave/synthwaveEngine')
      .then(({ startSynthwaveEngine }) => {
        if (cancelled) return
        const sea = startSynthwaveEngine(canvas, {
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onFirstFrame: reveal,
        })
        cleanup = () => sea.destroy()
      })
      .catch((error) => {
        console.error('🔴 Synthwave background:', error)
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

export default SynthwaveBackground
