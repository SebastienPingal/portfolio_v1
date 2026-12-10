import { useTranslations } from "next-intl"
import { Gallery6 } from "@/components/gallery6"
import { PORTFOLIO_IMAGES } from "@/lib/portfolio"

export default function Portfolio() {
  const t = useTranslations('Portfolio')

  const portfolioItems = PORTFOLIO_IMAGES.map(({ id, image }) => ({
    id,
    image,
    url: "#",
    title: t(`items.${id}.title`),
    summary: t(`items.${id}.summary`),
  }))

  return (
    <div>
      <h1>{t('title')}</h1>
      <Gallery6 items={portfolioItems} />
    </div>
  )
}
