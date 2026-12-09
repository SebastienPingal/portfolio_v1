"use client"
import { useEffect, useRef } from 'react'

// 🕯️ Candlelit table, ambient version: the pages other than home are read over the same
// table (two candles, a burnt sigil), seen from above. The engine is shared with the 3D
// home page (src/lib/occult/occultEngine.js) and loaded on demand. Falls back to a warm
// gradient on failure.

const FALLBACK = {
  light: 'radial-gradient(ellipse at 50% 35%, #6b4a2e 0%, #3a2416 55%, #1c110a 100%)',
  dark: 'radial-gradient(ellipse at 50% 35%, #4a2a12 0%, #1d120a 50%, #080504 100%)',
}

const OccultBackground = ({ className = '' }) => {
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

    import('@/lib/occult/occultEngine')
      .then(({ startOccultEngine }) => {
        if (cancelled) return
        const table = startOccultEngine(canvas, {
          mode: 'ambient',
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onFirstFrame: reveal,
        })
        cleanup = () => table.destroy()
      })
      .catch((error) => {
        console.error('🔴 Candlelit table background:', error)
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
      className={`h-full w-full overflow-hidden fixed pointer-events-none transition-opacity duration-700 ${className}`}
      style={{ height: '100lvh', opacity: 0 }}
    />
  )
}

export default OccultBackground
