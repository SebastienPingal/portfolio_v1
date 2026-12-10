'use client'
import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { usePalette } from './PaletteProvider'
import { isEmbedded } from '@/lib/embed'

// 🕯️ With the candlelit table palette, everything lives on the table: the pages it
// shows as objects (stack, portfolio, CV) or opens in a grimoire (the tools) send
// back to it, at the right place. Not inside the grimoire itself (an iframe).
const ON_THE_TABLE: Record<string, string> = {
  '/stack': '/?at=stack',
  '/portfolio': '/?at=portfolio',
  '/cv': '/?at=cv',
  '/cv-sebifyer': '/?open=cv-sebifyer',
  '/visualizations': '/?open=visualizations',
}

export default function OccultRedirect() {
  const { palette } = usePalette()
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (palette !== 'occult' || isEmbedded()) return
    const target = ON_THE_TABLE[pathname]
    if (target) router.replace(target)
  }, [palette, pathname, router])

  return null
}
