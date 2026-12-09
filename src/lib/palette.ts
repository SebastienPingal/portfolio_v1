// 🎨 Colour palettes layered on top of light/dark (next-themes keeps owning that axis).
// The active palette is mirrored on <html data-palette="...">, which globals.css keys on.
// Kept out of the 'use client' provider so the server layout can import real values.

export const PALETTES = ['aero', 'chrome', 'synthwave', 'classic'] as const
export type Palette = (typeof PALETTES)[number]

export const DEFAULT_PALETTE: Palette = 'chrome'
export const PALETTE_STORAGE_KEY = 'theme-palette'

export const isPalette = (value: unknown): value is Palette =>
  typeof value === 'string' && (PALETTES as readonly string[]).includes(value)

// The Aero palette used to be called 'aqua': visitors who picked it keep it
export const migratePalette = (value: string | null) => (value === 'aqua' ? 'aero' : value)

// 🎯 Inline script run before paint so a stored palette doesn't flash the default one
// (left out while a shared link imposes a palette)
export const paletteInitScript = `(function(){try{var p=localStorage.getItem('${PALETTE_STORAGE_KEY}');if(p==='aqua')p='aero';if(${JSON.stringify(PALETTES)}.indexOf(p)>-1)document.documentElement.setAttribute('data-palette',p)}catch(e){}})()`

// 🔗 Shared links: ?theme=<palette> and/or ?mode=light|dark impose a look for the visit,
// without touching the visitor's saved choices. The middleware keeps them in session
// cookies (gone when the browser closes) and hands them to the layout as headers.
// Choosing a palette or a mode by hand drops the link's one.
export const MODES = ['light', 'dark'] as const
export type Mode = (typeof MODES)[number]
export const isMode = (value: unknown): value is Mode =>
  typeof value === 'string' && (MODES as readonly string[]).includes(value)

export const LINK_PALETTE_COOKIE = 'link-palette'
export const LINK_MODE_COOKIE = 'link-mode'
export const LINK_PALETTE_HEADER = 'x-link-palette'
export const LINK_MODE_HEADER = 'x-link-mode'
// next-themes stores the mode under this key while a link imposes one, so the
// visitor's own 'theme' entry is left alone
export const LINK_MODE_STORAGE_KEY = 'theme-link'

// 🎯 A freshly opened link with ?mode starts from the link's mode, not from a mode
// toggled during an earlier linked visit (runs before next-themes' own script)
export const linkModeResetScript = `(function(){try{if(/[?&]mode=/.test(location.search))localStorage.removeItem('${LINK_MODE_STORAGE_KEY}')}catch(e){}})()`

/** Forgets the link's palette or mode for the rest of the visit (client only) */
export const dropLinkCookie = (name: string) => {
  document.cookie = `${name}=; Max-Age=0; path=/`
}

export const hasLinkCookie = (name: string) =>
  document.cookie.split('; ').some((c) => c.startsWith(`${name}=`))
