"use client"
import { useEffect, useRef } from 'react'

// 💿 Y2K liquid chrome background. The engine (matter.js physics + one WebGL
// shader) lives in src/lib/chrome/chromeEngine.js; matter.js is loaded on demand,
// only when this theme is shown. Falls back to a static gradient on failure.

const FALLBACK = {
  light: 'radial-gradient(circle at 50% 45%, #f6f6f8 0%, #e9e9ee 60%, #dcdde3 100%)',
  dark: 'radial-gradient(circle at 50% 45%, #0c0c0f 0%, #060608 60%, #020203 100%)',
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
