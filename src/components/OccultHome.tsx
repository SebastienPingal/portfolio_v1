'use client'
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'
import { useTheme } from 'next-themes'
import { ChevronLeft, ChevronRight, Download, MoveUpRight } from 'lucide-react'

import { usePalette } from './PaletteProvider'
import ContactForm from './ContactForm'
import { EXCLUDED_PLACES, shortTitle } from './ExperienceSection'
import { frenchCV } from '../../public/json/my-cv-fr'
import { englishCV } from '../../public/json/my-cv-en'
import { getTranslatedContent } from '@/lib/translations'
import { SCHEDULE_URL } from '@/lib/contact'
import { PORTFOLIO_IMAGES } from '@/lib/portfolio'
import { stackGroups } from '@/lib/stackGroups'
import { STOP_SCROLL } from '@/lib/occult/constants'
import type { ProjectWithTranslations } from '@/types/project'

// 🕯️ Candlelit table home page. With the "occult" palette, the home page becomes a 3D
// scene (src/lib/occult/occultEngine.js, loaded on demand) holding the whole site: the
// career and projects as cards, the portfolio as prints, the stack as tokens, the CV as
// sheets of parchment, and the tools in grimoires that open on their real page (an
// iframe laid over the open book). The page's HTML stays in the DOM for screen readers
// and search engines but is visually hidden (html.occult-scene, see globals.css); a
// spacer gives the page its scroll length (one stop per section).
//
// Deep links: /?at=<section> scrolls to a section, /?open=<tool> opens a grimoire (the
// other pages send here under this palette, see OccultRedirect). An open grimoire is
// a history entry: Back closes it.

type Inspected = {
  kind: string
  id?: string
  title?: string
  link?: string | null
  href?: string
  cv?: boolean
  // place in its gallery (cards, prints, tokens, CV sheets)
  index?: number
  count?: number
} | null
type Action = { action: 'contact' | 'open'; href?: string }
type Rect = { left: number; top: number; width: number; height: number } | null
type Engine = { release: () => void; step: (dir: number) => void; openTool: (id: string) => void; destroy: () => void }

const LINKEDIN = 'https://www.linkedin.com/in/s%C3%A9bastien-pingal-582795b3/'
const GITHUB = 'https://github.com/SebastienPingal'

export default function OccultHome({ projects }: { projects: ProjectWithTranslations[] }) {
  const { palette } = usePalette()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || palette !== 'occult') return null
  return <OccultScene projects={projects} />
}

function OccultScene({ projects }: { projects: ProjectWithTranslations[] }) {
  const locale = useLocale()
  const { resolvedTheme } = useTheme()
  const t = useTranslations('OccultTable')
  const tLanding = useTranslations('LandingPage')
  const tHero = useTranslations('LandingPage.hero')
  const tProjects = useTranslations('ProjectSection')
  const tContact = useTranslations('Contact')
  const tNav = useTranslations('NavBar.sections')
  const tPortfolio = useTranslations('Portfolio')
  const tStack = useTranslations('Stack')
  const tCV = useTranslations('CV.sections')

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const [sections, setSections] = useState<string[]>(['hero'])
  const [inspected, setInspected] = useState<Inspected>(null)
  const [bookRect, setBookRect] = useState<Rect>(null)
  const [toolLoaded, setToolLoaded] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [hint, setHint] = useState(true)

  const cv = locale === 'en' ? englishCV : frenchCV

  const content = useMemo(() => {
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
        portfolio: tNav('portfolio'),
        stack: tLanding('myStacks.title'),
        cv: tNav('cv'),
        tools: t('tools'),
        usedAt: tStack('usedAt'),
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
      portfolio: PORTFOLIO_IMAGES.map(({ id, image }) => ({
        id,
        image,
        title: tPortfolio(`items.${id}.title`),
        summary: tPortfolio(`items.${id}.summary`),
      })),
      stack: stackGroups(cv, tStack('personalProjects')).map((group) => ({
        key: group.key,
        label: tStack(`groups.${group.key}`),
        skills: group.skills.map(({ name, usedAt, isCore }) => ({ name, usedAt, isCore })),
      })),
      cv: {
        data: cv,
        labels: {
          cv: tNav('cv'),
          profile: tCV('aboutMe'),
          coreSkills: t('cvCoreSkills'),
          experience: tCV('experience'),
          education: tCV('education'),
          languages: t('cvLanguages'),
          activities: t('cvActivities'),
        },
      },
      tools: [
        { id: 'cv', label: t('atelier'), href: '/cv' },
        { id: 'cv-sebifyer', label: tNav('cvSebifyer'), href: '/cv-sebifyer' },
        { id: 'date-planner', label: tNav('datePlanner'), href: '/date-planner' },
        { id: 'visualizations', label: tNav('visualizations'), href: '/visualizations' },
        { id: 'linkedin', label: 'LinkedIn', href: LINKEDIN, external: true },
        { id: 'github', label: 'GitHub', href: GITHUB, external: true },
      ],
    }
  }, [cv, locale, projects, t, tLanding, tHero, tProjects, tContact, tNav, tPortfolio, tStack, tCV])

  // Callbacks read through a ref so the engine isn't restarted when they change
  const onAction = useRef<(action: Action) => void>(() => {})
  onAction.current = (action) => {
    if (action.action === 'contact') setContactOpen(true)
    else if (action.action === 'open' && action.href) window.open(action.href, '_blank', 'noopener,noreferrer')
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
          onStops: setSections,
          onInspect: setInspected,
          onAction: (action: Action) => onAction.current(action),
          onBookRect: setBookRect,
        })
      })
      .catch((error) => console.error('🔴 Candlelit table:', error))
    return () => {
      cancelled = true
      engineRef.current?.destroy()
      engineRef.current = null
    }
  }, [content])

  // ─── Deep links ────────────────────────────────────────────────────────────
  const scrollToSection = useCallback(
    (section: string) => {
      const index = sections.indexOf(section)
      if (index < 0) return false
      window.scrollTo({ top: index * window.innerHeight * STOP_SCROLL, behavior: 'instant' })
      return true
    },
    [sections],
  )

  const deepLink = useRef<{ at: string | null; open: string | null } | null>(null)
  if (deepLink.current === null && typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search)
    deepLink.current = { at: params.get('at'), open: params.get('open') }
  }
  useEffect(() => {
    const link = deepLink.current
    if (!link || (!link.at && !link.open) || sections.length < 2) return
    // the stops are known (the spacer is sized): go there once
    if (link.open) {
      scrollToSection('tools')
      engineRef.current?.openTool(link.open)
    } else if (link.at) scrollToSection(link.at)
    deepLink.current = { at: null, open: null }
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [sections, scrollToSection])

  // ─── An open grimoire is a history entry ───────────────────────────────────
  const toolId = inspected?.kind === 'tool' ? inspected.id : null
  useEffect(() => {
    if (!toolId) return
    setToolLoaded(false)
    window.history.pushState({ ...window.history.state, occultTool: toolId }, '', `/?open=${toolId}`)
    const onPop = () => engineRef.current?.release()
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      // closed from the page (not by Back): drop the entry it pushed
      if (window.history.state?.occultTool === toolId) window.history.back()
    }
  }, [toolId])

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

  // ─── The CV as a PDF (same document as the CV page's export) ───────────────
  const downloadPdf = async () => {
    setDownloading(true)
    try {
      const [{ pdf }, { PDFDocumentRenderer }, { saveAs }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('@/components/PDFRenderer'),
        import('file-saver'),
      ])
      const document = createElement(PDFDocumentRenderer, {
        data: cv,
        language: locale,
        theme: resolvedTheme === 'dark' ? 'dark' : 'light',
        variant: 'classic',
      })
      // react-pdf types its argument as a <Document> element: PDFDocumentRenderer renders one
      const blob = await pdf(document as Parameters<typeof pdf>[0]).toBlob()
      saveAs(blob, `${cv.name?.replace(/\s+/g, '_').toLowerCase() || 'cv'}.pdf`)
    } catch (error) {
      console.error('🔴 CV PDF:', error)
    } finally {
      setDownloading(false)
    }
  }

  // ─── The tool on the open grimoire ─────────────────────────────────────────
  // On a phone the spread is too small to use a page on: it takes the screen instead
  const toolFrame = (() => {
    if (!toolId || !bookRect || !inspected?.href) return null
    const compact = window.innerWidth < 768
    const inset = compact ? null : { x: bookRect.width * 0.035, y: bookRect.height * 0.05 }
    const style = inset
      ? {
          left: bookRect.left + inset.x,
          top: bookRect.top + inset.y,
          width: bookRect.width - inset.x * 2,
          height: bookRect.height - inset.y * 2,
        }
      : undefined
    return (
      <div className={`occult-tool ${compact ? 'occult-tool-compact' : ''}`} style={style}>
        {!toolLoaded && <p className="occult-tool-loading">{t('opening')}</p>}
        <iframe
          key={toolId}
          src={inspected.href}
          title={inspected.title ?? toolId}
          onLoad={() => setToolLoaded(true)}
          style={{ opacity: toolLoaded ? 1 : 0 }}
        />
      </div>
    )
  })()

  const stops = sections.length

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
          {toolFrame}
          {inspected && (
            <div className="occult-inspect-bar">
              {inspected.count !== undefined && inspected.index !== undefined && inspected.count > 1 && (
                <div className="occult-pager">
                  <button
                    type="button"
                    className="occult-bar-button"
                    onClick={() => engineRef.current?.step(-1)}
                    disabled={inspected.index === 0}
                    aria-label={t('previous')}
                    title={t('previous')}
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <span className="occult-pager-count" aria-live="polite">
                    {inspected.index + 1} / {inspected.count}
                  </span>
                  <button
                    type="button"
                    className="occult-bar-button"
                    onClick={() => engineRef.current?.step(1)}
                    disabled={inspected.index === inspected.count - 1}
                    aria-label={t('next')}
                    title={t('next')}
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>
              )}
              {inspected.kind === 'sheet' && <span className="occult-bar-note">{t('read')}</span>}
              {inspected.cv && (
                <>
                  <button type="button" className="occult-bar-button" onClick={downloadPdf} disabled={downloading}>
                    <Download className="h-4 w-4" />
                    {t('downloadPdf')}
                  </button>
                  <button type="button" className="occult-bar-button" onClick={() => engineRef.current?.openTool('cv')}>
                    {t('atelier')}
                  </button>
                </>
              )}
              {inspected.link && (
                <a href={inspected.link} target="_blank" rel="noopener noreferrer" className="occult-bar-button">
                  {inspected.kind === 'project' ? t('openProject') : t('openLink')}
                  <MoveUpRight className="h-4 w-4" />
                </a>
              )}
              {inspected.kind === 'tool' && inspected.href && (
                <a href={inspected.href} target="_blank" rel="noopener noreferrer" className="occult-bar-button">
                  {t('openTab')}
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
