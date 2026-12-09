'use client'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

import { DEFAULT_PALETTE, LINK_PALETTE_COOKIE, PALETTE_STORAGE_KEY, dropLinkCookie, isPalette, migratePalette, type Palette } from '@/lib/palette'

type PaletteContextValue = {
  palette: Palette
  setPalette: (palette: Palette) => void
}

const PaletteContext = createContext<PaletteContextValue>({
  palette: DEFAULT_PALETTE,
  setPalette: () => {},
})

// linkPalette: imposed by a shared link (?theme=) for this visit; the saved choice is
// neither read nor overwritten until the visitor picks a palette themselves
export function PaletteProvider({ children, linkPalette = null }: { children: React.ReactNode; linkPalette?: Palette | null }) {
  const [palette, setPaletteState] = useState<Palette>(linkPalette ?? DEFAULT_PALETTE)

  useEffect(() => {
    if (linkPalette) return
    try {
      const stored = migratePalette(localStorage.getItem(PALETTE_STORAGE_KEY))
      if (isPalette(stored)) setPaletteState(stored)
    } catch {}
  }, [linkPalette])

  useEffect(() => {
    document.documentElement.setAttribute('data-palette', palette)
  }, [palette])

  const setPalette = useCallback((next: Palette) => {
    setPaletteState(next)
    dropLinkCookie(LINK_PALETTE_COOKIE)
    try {
      localStorage.setItem(PALETTE_STORAGE_KEY, next)
    } catch {}
  }, [])

  return (
    <PaletteContext.Provider value={{ palette, setPalette }}>
      {children}
    </PaletteContext.Provider>
  )
}

export const usePalette = () => useContext(PaletteContext)
