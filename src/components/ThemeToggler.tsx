'use client'
import { Button } from "@/components/ui/button"
import { useTheme } from "next-themes"
import { MoonIcon, SunIcon } from "lucide-react"
import { useState, useEffect } from "react"
import { LINK_MODE_COOKIE, dropLinkCookie, hasLinkCookie } from "@/lib/palette"

const ThemeToggler = ({ className }: { className?: string }) => {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => setMounted(true), [])

  if (!mounted) return null

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    // A shared link imposed the mode: from now on the visitor's own choice wins
    if (hasLinkCookie(LINK_MODE_COOKIE)) {
      dropLinkCookie(LINK_MODE_COOKIE)
      try {
        localStorage.setItem('theme', next)
      } catch {}
    }
  }

  return (
    <Button onClick={toggle} variant='ghost' size='icon' className={className + ' rounded-full'}>
      {theme === 'dark' ? (
        <MoonIcon className="h-6" />
      ) : (
        <SunIcon className="h-6" />
      )}
    </Button>
  )
}

export default ThemeToggler