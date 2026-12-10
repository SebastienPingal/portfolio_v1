// Groups the CV's `skills.stack` and finds, for each tech, where it was used.
// Shared by the /stack page and the occult table's tokens.

import type { CVData } from '@/types/CV'

// Same order as the groups of `skills.stack` in the CV data files
export const GROUP_KEYS = ['languages', 'frontend', 'backend', 'devops', 'tools', 'practices'] as const

const PERSONAL_PLACES = ['mon bureau', 'my office']
const NON_TECH_PLACES = ['expérience antérieure (hors tech)', 'prior experience (non-tech)']

// A tech used in at least this many positions is shown as a core skill
const CORE_MIN_POSITIONS = 2

// "Vue.js" -> "vue", "Tailwind CSS" -> "tailwindcss", "AWS Lambda" -> "awslambda"
const normalize = (value: string) => value.toLowerCase().replace(/\.?js$/, '').replace(/[^a-z0-9]/g, '')

const matches = (skill: string, used: string) => {
  const a = normalize(skill)
  const b = normalize(used)
  if (a === b) return true
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.length >= 3 && long.includes(short)
}

export type StackSkill = { name: string; usedAt: string[]; isCore: boolean; positions: number }
export type StackGroup = { key: string; skills: StackSkill[] }

export const stackGroups = (cv: CVData, personalLabel: string): StackGroup[] => {
  const experiences = (cv.experience ?? [])
    .filter(exp => !NON_TECH_PLACES.includes(exp.place?.toLowerCase() ?? ''))
    .map(exp => {
      const isPersonal = PERSONAL_PLACES.includes(exp.place?.toLowerCase() ?? '')
      return { label: isPersonal ? personalLabel : exp.place ?? '', isPersonal, skills: exp.skills ?? [] }
    })

  return (cv.skills?.stack ?? []).map((group, index) => ({
    key: GROUP_KEYS[index] ?? `group${index}`,
    skills: group
      .map(skill => {
        const usedAt = experiences.filter(exp => exp.skills.some(used => matches(skill.name, used)))
        const positions = usedAt.filter(exp => !exp.isPersonal).length
        return { name: skill.name, usedAt: usedAt.map(exp => exp.label), isCore: positions >= CORE_MIN_POSITIONS, positions }
      })
      .sort((a, b) => Number(b.isCore) - Number(a.isCore) || b.positions - a.positions),
  }))
}
