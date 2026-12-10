import localFont from 'next/font/local'
import { Germania_One, IM_Fell_English, IM_Fell_English_SC, Nunito, Orbitron } from 'next/font/google'

export const cereal = localFont({
  src: [
    {
      path: '../../public/fonts/AirbnbCereal_W_Blk.otf',
      weight: '900',
      style: 'normal',
    },
    {
      path: '../../public/fonts/AirbnbCereal_W_XBd.otf',
      weight: '800',
      style: 'normal',
    },
    {
      path: '../../public/fonts/AirbnbCereal_W_Bd.otf',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../../public/fonts/AirbnbCereal_W_Md.otf',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../../public/fonts/AirbnbCereal_W_Bk.otf',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../public/fonts/AirbnbCereal_W_Lt.otf',
      weight: '300',
      style: 'normal',
    },
  ],
  variable: '--font-cereal',
})

// 🫧 Rounded humanist face for the Aqua "glowing titles" effect (loaded on demand)
export const aquaRounded = Nunito({
  subsets: ['latin'],
  weight: ['700', '800', '900'],
  variable: '--font-aqua',
  display: 'swap',
  preload: false,
})

// 🌅 Wide futuristic face for the Synthwave chrome titles (loaded on demand)
export const synthwaveDisplay = Orbitron({
  subsets: ['latin'],
  weight: ['900'],
  variable: '--font-synthwave',
  display: 'swap',
  preload: false,
})


// 🕯️ Old printed faces for the candlelit table: text drawn on the 3D cards, plates and
// spines (canvas textures read the family from these variables), and the theme's HTML
export const occultSerif = IM_Fell_English({
  subsets: ['latin'],
  weight: ['400'],
  style: ['normal', 'italic'],
  variable: '--font-occult',
  display: 'swap',
  preload: false,
})

export const occultCaps = IM_Fell_English_SC({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-occult-caps',
  display: 'swap',
  preload: false,
})

// Heavy painted lettering for what is read from afar on the table (low resolution)
export const occultDisplay = Germania_One({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-occult-display',
  display: 'swap',
  preload: false,
})
