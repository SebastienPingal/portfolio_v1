import Link from 'next/link'
import { getLocale, getTranslations } from 'next-intl/server'
import { Plus } from 'lucide-react'
import { auth } from '@/app/api/auth/[...nextauth]/auth'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { frenchCV } from '../../../public/json/my-cv-fr'
import { englishCV } from '../../../public/json/my-cv-en'
import { stackGroups } from '@/lib/stackGroups'

const StackPage = async () => {
  const [session, t, locale] = await Promise.all([auth(), getTranslations('Stack'), getLocale()])
  const cv = locale === 'en' ? englishCV : frenchCV

  const groups = stackGroups(cv, t('personalProjects'))

  const isAdmin = session?.user?.email && session.user.email === process.env.NEXT_PUBLIC_ADMIN_EMAIL

  return (
    <div className="w-full flex flex-col gap-10 pt-4 sm:pt-12">
      <div className="glassPanel rounded-2xl p-5 sm:p-8 flex flex-col gap-3">
        <h1 className="text-5xl sm:text-7xl font-black">{t('title')}</h1>
        <p className="text-lg opacity-80 max-w-2xl">{t('intro')}</p>
        <div className="flex flex-wrap items-center gap-4 text-sm opacity-80">
          <span className="flex items-center gap-2">
            <Badge variant="shine" aria-hidden>&nbsp;&nbsp;</Badge> {t('legend.core')}
          </span>
          <span className="flex items-center gap-2">
            <Badge variant="outline" aria-hidden>&nbsp;&nbsp;</Badge> {t('legend.other')}
          </span>
        </div>
      </div>

      <TooltipProvider delayDuration={100}>
        <div className="glassPanel rounded-2xl divide-y divide-foreground/10">
          {groups.map(group => (
            <section key={group.key} className="flex flex-col sm:flex-row gap-3 sm:gap-6 p-5 sm:p-6">
              <h2 className="text-sm font-bold uppercase tracking-wider opacity-60 sm:w-44 sm:flex-shrink-0 sm:pt-2">
                {t(`groups.${group.key}`)}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {group.skills.map(skill => {
                  const chip = (
                    <Badge
                      variant={skill.isCore ? 'shine' : 'outline'}
                      className={`text-sm px-3 py-1 cursor-default ${skill.isCore ? '' : 'font-normal bg-background/50'}`}
                    >
                      {skill.name}
                    </Badge>
                  )

                  if (skill.usedAt.length === 0) return <span key={skill.name}>{chip}</span>

                  return (
                    <Tooltip key={skill.name}>
                      <TooltipTrigger asChild>{chip}</TooltipTrigger>
                      <TooltipContent className="max-w-xs bg-popover border border-foreground/10 px-3 py-2">
                        <p className="text-xs opacity-70 mb-1">{t('usedAt')}</p>
                        <p className="text-sm">{skill.usedAt.join(' · ')}</p>
                      </TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      </TooltipProvider>

      {isAdmin && (
        <Link href="/stack/new" className="self-start">
          <Button className="flex gap-2">
            <Plus className="h-4 w-4" />
            {t('addTech.button')}
          </Button>
        </Link>
      )}
    </div>
  )
}

export default StackPage
