"use client"
import { useState, useEffect } from 'react'
import PerlinBackground from './perlinBackground.jsx'
import DitheredPerlinBackground from './DitheredPerlinBackground.jsx'
import AquaBackground from './AquaBackground.jsx'
import ChromeBackground from './ChromeBackground.jsx'
import SynthwaveBackground from './SynthwaveBackground.jsx'
import { usePalette } from './PaletteProvider'
import { useAquaEffects } from './AquaEffectsProvider'

const AdaptiveBackground = ({ className = '', defaultType = 'perlin' }) => {
  const [backgroundType, setBackgroundType] = useState(defaultType)
  const { palette } = usePalette()
  const { isOn } = useAquaEffects()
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

  if (!mounted) return null

  // 💿 Y2K chrome palette: liquid metal shader background
  if (palette === 'chrome') return <ChromeBackground className={className} />

  // 🌅 Synthwave palette: neon ocean under a striped sun, rippled by clicks
  if (palette === 'synthwave') return <SynthwaveBackground className={className} />

  // 🎯 Aqua palette: dedicated waves + bubbles background
  if (palette === 'aqua') return (
    <AquaBackground
      className={className}
      ribbons={isOn('ribbons')}
      sparkles={isOn('sparkles')}
      bokeh={isOn('bokeh')}
      rays={isOn('rays')}
      daycycle={isOn('daycycle')}
    />
  )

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