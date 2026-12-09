"use client"
import { useEffect, useRef } from 'react'

// 📄 Papercraft world: a low-poly paper valley (three.js, src/lib/paper/paperEngine.js)
// plus the interface motion of this theme (src/lib/paper/paperUi.js: the pointer as a
// light for titles and cards, card tilt). Both are loaded on demand, only when this
// theme is shown. Until the first frame, a sky gradient (globals.css, body::before) is
// on screen; the canvas then fades in over it. Falls back to that gradient on failure.

const PaperBackground = ({ className = '' }) => {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    let cleanup = () => {}
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    Promise.all([import('@/lib/paper/paperEngine'), import('@/lib/paper/paperUi')])
      .then(([{ startPaperEngine }, { startPaperUi }]) => {
        if (cancelled) return
        const ui = startPaperUi({ reduceMotion })
        let world = null
        try {
          world = startPaperEngine(canvas, {
            reduceMotion,
            onFirstFrame: () => {
              canvas.style.opacity = '1'
            },
          })
        } catch (error) {
          // No WebGL: the interface keeps its motion, the sky gradient stays behind
          console.error('🔴 Papercraft background:', error)
        }
        cleanup = () => {
          ui.destroy()
          world?.destroy()
        }
      })
      .catch((error) => console.error('🔴 Papercraft background:', error))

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
      // 100lvh: sized for the viewport with the mobile toolbars hidden, so it stays put
      // while they slide (browsers without lvh keep h-full). Hidden until the first frame.
      style={{ height: '100lvh', opacity: 0 }}
    />
  )
}

export default PaperBackground
