"use client"
import { useEffect, useRef } from 'react'

// 💿 Y2K liquid chrome background. The engine (matter.js physics + one WebGL
// shader) lives in src/lib/chrome/chromeEngine.js; matter.js is loaded on demand,
// only when this theme is shown. Falls back to a static gradient on failure.

const FALLBACK = {
  light: 'linear-gradient(160deg, #eef0f6 0%, #c9cfdf 55%, #b4bbd0 100%)',
  dark: 'linear-gradient(160deg, #121029 0%, #07070f 60%, #040409 100%)',
}

const ChromeBackground = ({ className = '' }) => {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = document.documentElement
    let cancelled = false
    let cleanup = () => {}

    const showFallback = () => {
      const paint = () => {
        canvas.style.background = root.classList.contains('dark') ? FALLBACK.dark : FALLBACK.light
      }
      paint()
      const observer = new MutationObserver(paint)
      observer.observe(root, { attributes: true, attributeFilter: ['class'] })
      cleanup = () => observer.disconnect()
    }

    Promise.all([import('matter-js'), import('@/lib/chrome/chromeEngine')])
      .then(([matterModule, { startChromeEngine }]) => {
        if (cancelled) return
        const chrome = startChromeEngine(canvas, matterModule.default ?? matterModule, {
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        })
        cleanup = () => chrome.destroy()
      })
      .catch((error) => {
        console.error('🔴 Chrome background:', error)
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
