// 🫧 Optional Frutiger Aero upgrades for the Aero palette, each one toggleable from
// the hidden effects panel (Alt+Shift+A, or ?fx in the URL).
// Active effects are mirrored on <html data-aqua-fx="id id ..."> so CSS can key on
// [data-aqua-fx~="id"]; the sound flag is also read by AeroBackground (bubble pops).

export const AQUA_EFFECTS = [
  { id: 'gel', group: 'Interface', label: 'Boutons gel', hint: 'Dégradé coupé au milieu + reflet' },
  { id: 'cards', group: 'Interface', label: 'Cartes brillantes', hint: 'Reflet en haut, ombre, balayage au survol' },
  { id: 'pills', group: 'Interface', label: 'Pastilles gel', hint: 'Badges et menu actif' },
  { id: 'beads', group: 'Interface', label: 'Frise en perles', hint: 'Points de la timeline en billes de verre' },
  { id: 'glowtype', group: 'Typo & détails', label: 'Titres lumineux', hint: 'Lueur blanche + police arrondie' },
  { id: 'orb', group: 'Typo & détails', label: 'Avatar orbe', hint: 'Reflet de verre sur la photo' },
  { id: 'lime', group: 'Typo & détails', label: 'Accent vert lime', hint: 'Le duo bleu + vert du style' },
  { id: 'scrollbar', group: 'Typo & détails', label: 'Barre de défilement Aero', hint: 'Poignée en gel bleu' },
  { id: 'sound', group: 'Gadgets', label: 'Son XMB', hint: '« Tic » sur la navigation, « plop » des bulles' },
] as const

export type AquaEffectId = (typeof AQUA_EFFECTS)[number]['id']

export const AQUA_EFFECT_IDS = AQUA_EFFECTS.map((e) => e.id) as AquaEffectId[]

// v3: the background became the Frutiger Aero bubble engine and the interface effects
// are all on by default, so earlier stored choices are reset to the new defaults
export const AQUA_FX_STORAGE_KEY = 'aqua-fx-v3'

// 🎯 What a visitor gets before touching the panel
export const DEFAULT_AQUA_EFFECTS: AquaEffectId[] = ['gel', 'cards', 'pills', 'beads', 'glowtype', 'orb', 'lime', 'scrollbar', 'sound']
export const DEFAULT_AQUA_FX_ATTR = DEFAULT_AQUA_EFFECTS.join(' ')

export const parseAquaEffects = (raw: string | null): AquaEffectId[] =>
  (raw ?? '').split(/\s+/).filter((id): id is AquaEffectId => (AQUA_EFFECT_IDS as string[]).includes(id))

// 🎯 Inline script run before paint so stored choices replace the defaults without a flash
// (null = never touched, keep defaults; "" = everything switched off)
export const aquaEffectsInitScript = `(function(){try{var v=localStorage.getItem('${AQUA_FX_STORAGE_KEY}');if(v===null)return;if(v)document.documentElement.setAttribute('data-aqua-fx',v);else document.documentElement.removeAttribute('data-aqua-fx')}catch(e){}})()`
