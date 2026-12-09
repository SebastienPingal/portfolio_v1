'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { MoveUpRight } from 'lucide-react'

import { usePalette } from './PaletteProvider'
import ContactForm from './ContactForm'
import { EXCLUDED_PLACES, shortTitle } from './ExperienceSection'
import { frenchCV } from '../../public/json/my-cv-fr'
import { englishCV } from '../../public/json/my-cv-en'
import { getTranslatedContent } from '@/lib/translations'
import { SCHEDULE_URL } from '@/lib/contact'
import { STOP_SCROLL } from '@/lib/occult/constants'
import type { ProjectWithTranslations } from '@/types/project'
import type { StackExtended } from '@/types/stack'

// 🕯️ Candlelit table home page. With the "occult" palette, the home page becomes a 3D
// scene (src/lib/occult/occultEngine.js, loaded on demand): the page's HTML stays in the
// DOM for screen readers and search engines but is visually hidden (html.occult-scene,
// see globals.css), a spacer gives the page its scroll length (one stop per section),
// and the wax seals, cards and books call back here for the contact form, links and
// navigation.

// Same picks as the landing page's stack section
const FRONT = ['tailwind', 'react', 'vue', 'typescript']
const BACK = ['next.js', 'nuxt.js', 'typescript', 'node.js', 'postgressql', 'docker', 'aws']
const SHINE = ['next.js', 'nuxt.js', 'vue', 'react', 'node.js', 'postgressql']

type Inspected = { kind: string; title?: string; link?: string | null } | null
type Action = { action: 'contact' | 'open' | 'navigate'; href?: string }
type Engine = { release: () => void; destroy: () => void }

export default function OccultHome({ projects, stacks }: { projects: ProjectWithTranslations[]; stacks: StackExtended[] }) {
  const { palette } = usePalette()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || palette !== 'occult') return null
  return <OccultScene projects={projects} stacks={stacks} />
}

function OccultScene({ projects, stacks }: { projects: ProjectWithTranslations[]; stacks: StackExtended[] }) {
  const locale = useLocale()
  const router = useRouter()
  const t = useTranslations('OccultTable')
  const tLanding = useTranslations('LandingPage')
  const tHero = useTranslations('LandingPage.hero')
  const tProjects = useTranslations('ProjectSection')
  const tContact = useTranslations('Contact')
  const tNav = useTranslations('NavBar.sections')

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const [stops, setStops] = useState(1)
  const [inspected, setInspected] = useState<Inspected>(null)
  const [contactOpen, setContactOpen] = useState(false)
  const [hint, setHint] = useState(true)

  const content = useMemo(() => {
    const cv = locale === 'en' ? englishCV : frenchCV
    const experiences = (cv.experience ?? [])
      .filter((exp) => !EXCLUDED_PLACES.includes(exp.place?.toLowerCase() ?? ''))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((exp) => ({
        place: exp.place ?? '',
        title: shortTitle(exp.title),
        period: exp.period ?? '',
        summary: exp.description?.[0] ?? '',
        link: exp.link ?? null,
        current: /^(depuis|since)/i.test(exp.period ?? ''),
      }))
    const pickStacks = (names: string[]) =>
      stacks
        .filter((stack) => names.includes(stack.title.toLowerCase()))
        .map((stack) => ({ title: stack.title, shine: SHINE.includes(stack.title.toLowerCase()) }))

    return {
      hero: {
        name: 'Sébastien Pingal',
        tagline: tHero('tagline'),
        availability: tHero('availability'),
        photo: '/img/seb8.jpg',
        scheduleUrl: SCHEDULE_URL,
      },
      labels: {
        current: tLanding('experience.current'),
        isNew: tProjects('new'),
        parcours: tLanding('experience.title'),
        projects: tLanding('projects'),
        stack: tLanding('myStacks.title'),
        explore: t('explore'),
        frontend: 'Frontend',
        backend: 'Backend',
        contact: tContact('contact'),
        schedule: tContact('schedule'),
      },
      experiences,
      projects: projects
        .slice()
        .sort((a, b) => (b.new ? 1 : 0) - (a.new ? 1 : 0))
        .map((project) => ({
          title: getTranslatedContent(project.title, locale),
          description: getTranslatedContent(project.description, locale),
          link: project.link,
          isNew: project.new,
        })),
      stack: { front: pickStacks(FRONT), back: pickStacks(BACK) },
      books: [
        { label: tNav('cv'), href: '/cv' },
        { label: tNav('portfolio'), href: '/portfolio' },
        { label: tNav('stack'), href: '/stack' },
        { label: tNav('visualizations'), href: '/visualizations' },
        { label: tNav('cvSebifyer'), href: '/cv-sebifyer' },
        { label: tNav('datePlanner'), href: '/date-planner' },
        { label: 'LinkedIn', href: 'https://www.linkedin.com/in/s%C3%A9bastien-pingal-582795b3/', external: true },
        { label: 'GitHub', href: 'https://github.com/SebastienPingal', external: true },
      ],
    }
  }, [locale, projects, stacks, t, tLanding, tHero, tProjects, tContact, tNav])

  // Callbacks read through a ref so the engine isn't restarted when they change
  const onAction = useRef<(action: Action) => void>(() => {})
  onAction.current = (action) => {
    if (action.action === 'contact') setContactOpen(true)
    else if (action.action === 'open' && action.href) window.open(action.href, '_blank', 'noopener,noreferrer')
    else if (action.action === 'navigate' && action.href) router.push(action.href)
  }

  // The page's own HTML is hidden while the scene is up
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('occult-scene')
    return () => root.classList.remove('occult-scene')
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    import('@/lib/occult/occultEngine')
      .then((module) => {
        if (cancelled) return
        // The engine is plain JS: its options are typed here
        const startOccultEngine = module.startOccultEngine as (canvas: HTMLCanvasElement, options: Record<string, unknown>) => Engine
        engineRef.current = startOccultEngine(canvas, {
          mode: 'home',
          content,
          reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onFirstFrame: () => {
            canvas.style.opacity = '1'
          },
          onStops: setStops,
          onInspect: setInspected,
          onAction: (action: Action) => onAction.current(action),
        })
      })
      .catch((error) => console.error('🔴 Candlelit table:', error))
    return () => {
      cancelled = true
      engineRef.current?.destroy()
      engineRef.current = null
    }
  }, [content])

  // No scrolling away while an object is held up to the light
  useEffect(() => {
    if (!inspected) return
    const root = document.documentElement
    root.style.overflow = 'hidden'
    root.classList.add('occult-inspecting')
    return () => {
      root.style.overflow = ''
      root.classList.remove('occult-inspecting')
    }
  }, [inspected])

  useEffect(() => {
    const onScroll = () => setHint(window.scrollY < 40)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <>
      {createPortal(
        <>
          <canvas ref={canvasRef} className="occult-stage" aria-hidden="true" />
          {/* The page shell is one screen tall already: this adds the run between stops */}
          <div aria-hidden="true" style={{ height: `${(stops - 1) * STOP_SCROLL * 100}vh` }} />
          <p className={`occult-hint ${hint && !inspected ? '' : 'occult-hint-hidden'}`} aria-hidden="true">
            {t('hint')}
          </p>
          {inspected && (
            <div className="occult-inspect-bar">
              {inspected.link && (
                <a href={inspected.link} target="_blank" rel="noopener noreferrer" className="occult-bar-button">
                  {inspected.kind === 'project' ? t('openProject') : t('openLink')}
                  <MoveUpRight className="h-4 w-4" />
                </a>
              )}
              <button type="button" className="occult-bar-button" onClick={() => engineRef.current?.release()}>
                {t('close')} <kbd>Esc</kbd>
              </button>
            </div>
          )}
        </>,
        document.body,
      )}
      <ContactForm isOpen={contactOpen} onClose={() => setContactOpen(false)} />
    </>
  )
}
