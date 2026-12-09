// 📄 Papercraft interface motion (framework-agnostic, no dependency).
//
// The pointer is the light of the whole page, like in the 3D background:
//   - it sets the extrusion direction on <html> (--paper-ex / --paper-ey, a unit
//     vector pointing away from the pointer): title layers, card edges and cast
//     shadows all swing with it (CSS transitions smooth the change, see globals.css);
//   - the card under the pointer lifts and tilts away from it (--paper-rx / --paper-ry
//     on that card only, non-inherited registered properties).
//
// One rAF-batched pointermove listener, nothing runs while the pointer is still.
// Off on touch screens and under reduced motion (CSS keeps a fixed light).
//
// Usage: const ui = startPaperUi({ reduceMotion }); … ui.destroy()

// Same exclusions as the CSS motion rules: pills, fixed bars, sticky asides, tooltips
const TILT_SELECTOR = '.glassPanel:not(.rounded-full, .fixed, .sticky, [data-side])'

// Light slightly above the middle of the screen by default: extrusion down-right
const BIAS_X = 0.35
const BIAS_Y = 0.6

// Max tilt (deg): big panels tilt less than small cards
const tiltFor = (size) => Math.min(9, Math.max(3, 3200 / size))

export function startPaperUi({ reduceMotion = false } = {}) {
  const root = document.documentElement
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches
  if (reduceMotion || !finePointer) return { destroy() {} }

  let frame = 0
  let lastEvent = null
  let hot = null

  const release = () => {
    if (!hot) return
    hot.removeAttribute('data-paper-hot')
    hot.style.removeProperty('--paper-rx')
    hot.style.removeProperty('--paper-ry')
    hot = null
  }

  const apply = () => {
    frame = 0
    const event = lastEvent
    if (!event) return

    // Extrusion: away from the pointer
    const nx = (event.clientX / window.innerWidth) * 2 - 1
    const ny = (event.clientY / window.innerHeight) * 2 - 1
    let ex = BIAS_X - nx
    let ey = BIAS_Y - ny
    const length = Math.hypot(ex, ey) || 1
    ex /= length
    ey /= length
    root.style.setProperty('--paper-ex', ex.toFixed(3))
    root.style.setProperty('--paper-ey', ey.toFixed(3))

    // Tilt: the card under the pointer
    const target = event.target instanceof Element ? event.target.closest(TILT_SELECTOR) : null
    if (target !== hot) {
      release()
      if (target) {
        hot = target
        hot.setAttribute('data-paper-hot', '')
      }
    }
    if (!hot) return

    // Keep still while typing in it
    const typing = hot.contains(document.activeElement) && document.activeElement?.matches('input, textarea, select, [contenteditable]')
    const rect = hot.getBoundingClientRect()
    const max = typing ? 0 : tiltFor(Math.max(rect.width, rect.height))
    const x = (event.clientX - rect.left) / rect.width - 0.5
    const y = (event.clientY - rect.top) / rect.height - 0.5
    // Pressed away from the pointer: the edge under it sinks
    hot.style.setProperty('--paper-rx', `${(-y * 2 * max).toFixed(2)}deg`)
    hot.style.setProperty('--paper-ry', `${(x * 2 * max).toFixed(2)}deg`)
  }

  const onPointerMove = (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    lastEvent = event
    if (!frame) frame = requestAnimationFrame(apply)
  }

  const onPointerOut = (event) => {
    if (!event.relatedTarget) release()
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerout', onPointerOut, { passive: true })

  return {
    destroy() {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerout', onPointerOut)
      release()
      root.style.removeProperty('--paper-ex')
      root.style.removeProperty('--paper-ey')
    },
  }
}
