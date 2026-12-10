"use client"
import { useState, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import PerlinBackground from './perlinBackground.jsx'
import DitheredPerlinBackground from './DitheredPerlinBackground.jsx'
import AeroBackground from './AeroBackground.jsx'
import ChromeBackground from './ChromeBackground.jsx'
import SynthwaveBackground from './SynthwaveBackground.jsx'
import OccultBackground from './OccultBackground.jsx'
import { usePalette } from './PaletteProvider'
import { useAquaEffects } from './AquaEffectsProvider'
import { isEmbedded } from '@/lib/embed'

const AdaptiveBackground = ({ className = '', defaultType = 'perlin' }) => {
  const [backgroundType, setBackgroundType] = useState(defaultType)
  const { palette } = usePalette()
  const { isOn } = useAquaEffects()
  const pathname = usePathname()
  // Server render and hydration only know the default palette: wait for the stored one
  // (read in the same commit) so the default background is not booted then thrown away
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // 🎯 Keyboard shortcut to switch background types
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.ctrlKey && e.key === 'b') {
        e.preventDefault()
        setBackgroundType(prev => prev === 'perlin' ? 'dithered' : 'perlin')
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Inside the occult table's grimoire: the page sits on the book, no background of its own
  if (!mounted || isEmbedded()) return null

  // 💿 Y2K chrome palette: liquid metal shader background
  if (palette === 'chrome') return <ChromeBackground className={className} />

  // 🌅 Synthwave palette: neon ocean under a striped sun, rippled by clicks
  if (palette === 'synthwave') return <SynthwaveBackground className={className} />

  // 🕯️ Candlelit table: the home page is the 3D table itself (OccultHome), the other
  // pages are read over an ambient view of it
  if (palette === 'occult') return pathname === '/' ? null : <OccultBackground className={className} />

  // 🫧 Aero palette: Frutiger Aero sky with XXL glass bubbles to push, pop and blow
  if (palette === 'aero') return <AeroBackground className={className} sound={isOn('sound')} />

  return (
      <>
        {backgroundType === 'perlin' ? (
          <PerlinBackground className={className} />
        ) : (
          <DitheredPerlinBackground className={className} />
        )}
      </>
  )
}

export default AdaptiveBackground 