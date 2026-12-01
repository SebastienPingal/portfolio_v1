export interface CVPatch {
  title?: string
  subtitle?: string
  about?: string
  coreSkills?: string[]
  skillsPriority?: string[]
  otherSkillsPriority?: string[]
  experienceTweaks?: Array<{
    place: string
    addBullets?: string[]
  }>
}

// JSON schema sent to the model as its structured output format.
// Length/count limits are not supported by structured outputs, so they stay
// in the prompt and are enforced by parseAndValidateCVPatch.
export const CV_PATCH_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    about: { type: "string" },
    coreSkills: { type: "array", items: { type: "string" } },
    skillsPriority: { type: "array", items: { type: "string" } },
    otherSkillsPriority: { type: "array", items: { type: "string" } },
    experienceTweaks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          place: { type: "string" },
          addBullets: { type: "array", items: { type: "string" } },
        },
        required: ["place"],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
} as const satisfies Record<string, unknown>

function normalizeSkillName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\.js\b/g, "")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\//g, " ")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim()
}

function getSkillPriorityIndex(
  skillName: string,
  priority: Map<string, number>,
): number | undefined {
  const normalized = normalizeSkillName(skillName)
  if (priority.has(normalized)) return priority.get(normalized)

  const compact = normalized.replace(/\s+/g, "")
  if (priority.has(compact)) return priority.get(compact)

  const normalizedTokens = normalized.split(/\s+/).filter(Boolean)
  if (normalizedTokens.length > 0) {
    for (const [candidate, index] of priority.entries()) {
      const candidateTokens = candidate.split(/\s+/).filter(Boolean)
      if (candidateTokens.length === 0) continue

      const candidateFitsSkill = candidateTokens.every((token) =>
        normalizedTokens.includes(token),
      )
      const skillFitsCandidate = normalizedTokens.every((token) =>
        candidateTokens.includes(token),
      )

      if (candidateFitsSkill || skillFitsCandidate) {
        return index
      }
    }
  }

  return undefined
}

function sortSkillsByPriority<T extends { name: string }>(
  skills: T[],
  priority: Map<string, number>,
): T[] {
  return [...skills].sort((a, b) => {
    const ai = getSkillPriorityIndex(String(a.name), priority)
    const bi = getSkillPriorityIndex(String(b.name), priority)
    if (ai == null && bi == null) return 0
    if (ai == null) return 1
    if (bi == null) return -1
    return ai - bi
  })
}

function buildSubtitleFromPrioritizedSkills(
  skillGroups: Array<Array<{ name: string }>>,
  skillsPriority: string[],
  fallbackSubtitle?: string,
): string | undefined {
  const existingSkills = skillGroups.flatMap((group) => group.map((skill) => skill.name))
  const existingByNormalized = new Map<string, string>()

  for (const skill of existingSkills) {
    const normalized = normalizeSkillName(skill)
    if (!existingByNormalized.has(normalized)) {
      existingByNormalized.set(normalized, skill)
    }
  }

  const picked: string[] = []
  const seen = new Set<string>()

  for (const wantedSkill of skillsPriority) {
    const normalized = normalizeSkillName(wantedSkill)
    const existing = existingByNormalized.get(normalized)
    if (!existing) continue
    if (seen.has(normalized)) continue
    seen.add(normalized)
    picked.push(existing)
    if (picked.length >= 6) break
  }

  if (picked.length < 4) {
    for (const skill of existingSkills) {
      const normalized = normalizeSkillName(skill)
      if (seen.has(normalized)) continue
      seen.add(normalized)
      picked.push(skill)
      if (picked.length >= 6) break
    }
  }

  if (picked.length > 0) {
    return picked.join(" · ")
  }

  return fallbackSubtitle
}

function countWords(value: string): number {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .length
}

const ABOUT_MAX_CHARS = 320
const ABOUT_MAX_WORDS = 60
const ABOUT_MIN_CHARS = 80

function fitsAboutLimits(value: string): boolean {
  return value.length <= ABOUT_MAX_CHARS && countWords(value) <= ABOUT_MAX_WORDS
}

// Returns the paragraph if it fits, otherwise the longest run of complete
// sentences that fits. Never cuts mid-sentence: if no complete sentence fits,
// returns undefined so the CV keeps its original "about".
function sanitizeAbout(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined

  const singleParagraph = value.replace(/\s*\n+\s*/g, " ").replace(/\s+/g, " ").trim()
  if (singleParagraph.length < 8) return undefined

  if (fitsAboutLimits(singleParagraph)) return singleParagraph

  // Sentence ends: . ! ? or … followed by a space or the end of the text
  // (so "Node.js" or "Vue.js," are not treated as sentence ends).
  const sentenceEnds = [...singleParagraph.matchAll(/[.!?…](?=\s|$)/g)]
    .map((match) => (match.index ?? 0) + 1)
    .reverse()

  for (const end of sentenceEnds) {
    const candidate = singleParagraph.slice(0, end).trim()
    if (candidate.length >= ABOUT_MIN_CHARS && fitsAboutLimits(candidate)) {
      return candidate
    }
  }

  return undefined
}

export type CVLanguage = "fr" | "en"

const LANGUAGE_NAMES: Record<CVLanguage, string> = {
  fr: "French",
  en: "English",
}

// Fields the model never needs: contact details, photos, hobbies, name.
// Keeping them out of the request avoids sending personal data to the API.
const PROMPT_EXCLUDED_FIELDS = [
  "name",
  "contact",
  "activities",
  "profileImage",
  "profileImageDark",
  "profileImagePdf",
  "profileImageDarkPdf",
] as const

export function toPromptCV(cv: unknown): Record<string, unknown> {
  if (!cv || typeof cv !== "object" || Array.isArray(cv)) return {}
  const out: Record<string, unknown> = { ...(cv as Record<string, unknown>) }
  for (const field of PROMPT_EXCLUDED_FIELDS) delete out[field]
  return out
}

export function buildPrompt(args: {
  jobOfferText: string
  cvSnapshot: unknown
  language: CVLanguage
}) {
  const languageName = LANGUAGE_NAMES[args.language]
  const promptCV = toPromptCV(args.cvSnapshot)
  const rawYears = promptCV.yearsOfExperience
  const yearsOfExperience =
    typeof rawYears === "number" && Number.isFinite(rawYears) && rawYears > 0
      ? rawYears
      : null

  return [
    {
      role: "system",
      content:
        `You tailor a ${languageName} CV to a job offer so it scores as high as possible with ATS filters and recruiters, while staying true to the candidate's real background. ` +
        `Write every text field in ${languageName}. ` +
        "Be ambitious with wording: mirror the job offer's exact terms (job title, hard skills, responsibilities) wherever the CV gives real evidence for them. " +
        "Evidence can come from anywhere in currentCV: skills.stack, skills.other, coreSkills, experience[].skills, experience[].description, education, about. " +
        "Never invent employers, dates, diplomas, certifications, metrics, or skills with no evidence in currentCV. Reasonable synonyms and generalizations of real experience are fine (e.g. 'Vue.js' supports 'framework JavaScript moderne').",
    },
    {
      role: "user",
      content: JSON.stringify({
        jobOfferText: args.jobOfferText,
        currentCV: promptCV,
        fields: {
          title:
            "Job title shown at the top. Prefer the job offer's own title when the candidate's experience supports it; otherwise a common ATS title close to it.",
          subtitle:
            "One short line of the most relevant hard skills, separated by ' · '. Put the skills the job offer stresses most first, using the offer's spelling.",
          about: [
            `One paragraph in ${languageName}, 300 characters maximum including spaces (about 45 words); anything longer is cut at the last complete sentence.`,
            "Make it as strong as possible for this offer: role keywords, the most relevant stacks, business or domain context, and core responsibilities backed by currentCV. Concise, credible, no filler.",
            yearsOfExperience != null
              ? `Years of experience in software development: ${yearsOfExperience}. If you mention years of experience, use exactly this number.`
              : "Do not state a number of years of experience.",
          ].join(" "),
          coreSkills:
            "The 'key skills' section near the top: up to 12 short ATS keywords (hard skills or role keywords), most important for the offer first, using the offer's spelling when it matches the candidate's real experience. Leave out weakly related or soft-skill keywords.",
          skillsPriority:
            "Names of skills from currentCV.skills.stack, ordered by relevance to the offer (most relevant first). Only reorders that section; you may use the offer's spelling for a skill that clearly is the same thing.",
          otherSkillsPriority:
            "Same as skillsPriority, for currentCV.skills.other.",
          experienceTweaks:
            "Optional extra bullet points, at most 1 per experience and 4 in total, 160 characters maximum each. 'place' must be copied exactly from currentCV.experience[].place. Add one when it makes a requirement of the offer explicit that the experience genuinely covers but the current bullets do not show. Do not repeat what is already written.",
        },
      }),
    },
  ] as const
}

function sanitizeStringList(
  value: unknown,
  options?: { max?: number; minLen?: number; maxLen?: number },
): string[] {
  if (!Array.isArray(value)) return []

  const seen = new Set<string>()
  const out: string[] = []

  for (const item of value) {
    if (typeof item !== "string") continue

    const cleaned = item.replace(/\s+/g, " ").trim()
    if (!cleaned) continue
    if (options?.minLen != null && cleaned.length < options.minLen) continue
    if (options?.maxLen != null && cleaned.length > options.maxLen) continue

    const dedupeKey = cleaned.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    out.push(cleaned)

    if (options?.max != null && out.length >= options.max) break
  }

  return out
}

function sanitizeLine(value: unknown, minLen: number, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined
  const cleaned = value.replace(/\s+/g, " ").trim()
  if (cleaned.length < minLen || cleaned.length > maxLen) return undefined
  return cleaned
}

const MAX_EXPERIENCE_TWEAKS = 4

// Every field is optional: an invalid field is dropped (with a warning) and the
// rest of the patch is kept, so one bad value never fails the whole request.
export function parseAndValidateCVPatch(input: unknown): CVPatch {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Patch must be an object")
  }

  const patch = input as Record<string, unknown>
  const out: CVPatch = {}

  if (patch.title !== undefined) {
    const title = sanitizeLine(patch.title, 3, 80)
    if (title) out.title = title
    else console.warn("⚠️ Skipping invalid patch.title")
  }

  if (patch.subtitle !== undefined) {
    const subtitle = sanitizeLine(patch.subtitle, 3, 120)
    if (subtitle) out.subtitle = subtitle
    else console.warn("⚠️ Skipping invalid patch.subtitle")
  }

  if (patch.about !== undefined) {
    const about = sanitizeAbout(patch.about)
    if (about) out.about = about
    else console.warn("⚠️ Skipping patch.about: empty, or too long to keep a complete sentence")
  }

  if (patch.coreSkills !== undefined) {
    const coreSkills = sanitizeStringList(patch.coreSkills, { max: 12, minLen: 2, maxLen: 50 })
    if (coreSkills.length > 0) out.coreSkills = coreSkills
    else console.warn("⚠️ Skipping invalid patch.coreSkills")
  }

  if (patch.skillsPriority !== undefined) {
    const skillsPriority = sanitizeStringList(patch.skillsPriority, { max: 80, minLen: 2, maxLen: 60 })
    if (skillsPriority.length > 0) out.skillsPriority = skillsPriority
    else console.warn("⚠️ Skipping invalid patch.skillsPriority")
  }

  if (patch.otherSkillsPriority !== undefined) {
    const otherSkillsPriority = sanitizeStringList(patch.otherSkillsPriority, { max: 40, minLen: 2, maxLen: 60 })
    if (otherSkillsPriority.length > 0) out.otherSkillsPriority = otherSkillsPriority
    else console.warn("⚠️ Skipping invalid patch.otherSkillsPriority")
  }

  if (Array.isArray(patch.experienceTweaks)) {
    const tweaks: NonNullable<CVPatch["experienceTweaks"]> = []
    for (const tweak of patch.experienceTweaks) {
      if (tweaks.length >= MAX_EXPERIENCE_TWEAKS) break
      if (!tweak || typeof tweak !== "object" || Array.isArray(tweak)) continue

      const item = tweak as Record<string, unknown>
      const place = sanitizeLine(item.place, 1, 80)
      if (!place) continue

      const addBullets = sanitizeStringList(item.addBullets, { max: 1, minLen: 2, maxLen: 160 })
      if (addBullets.length === 0) continue

      tweaks.push({ place, addBullets })
    }
    if (tweaks.length > 0) out.experienceTweaks = tweaks
  } else if (patch.experienceTweaks != null) {
    console.warn("⚠️ Skipping invalid patch.experienceTweaks: expected an array")
  }

  return out
}

export function parseLLMJson(raw: string): unknown {
  const responseText = raw.trim()
  const jsonMatch = responseText.match(/```(?:json)?([\s\S]*?)```/)
  const textToParse = jsonMatch ? jsonMatch[1].trim() : responseText
  return JSON.parse(textToParse)
}

export function applyCVPatch<T extends Record<string, any>>(
  base: T,
  patch: CVPatch,
): T {
  const out: Record<string, any> = structuredClone(base)

  if (patch.title) out["title"] = patch.title
  if (patch.about) out["about"] = patch.about
  if (patch.coreSkills?.length) {
    out["coreSkills"] = Array.from(
      new Set(
        patch.coreSkills
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ).slice(0, 12)
  }

  // Reorder visible technical skills by job relevance.
  if (patch.skillsPriority?.length && out.skills?.stack) {
    const priority = new Map(
      patch.skillsPriority.map((s, i) => [normalizeSkillName(s), i]),
    )

    const sortedGroups = out.skills.stack.map((group: any[]) =>
      sortSkillsByPriority(group, priority),
    )

    sortedGroups.sort((a: any[], b: any[]) => {
      const aBest = a
        .map((skill) => getSkillPriorityIndex(String(skill.name), priority))
        .filter((value): value is number => value != null)
      const bBest = b
        .map((skill) => getSkillPriorityIndex(String(skill.name), priority))
        .filter((value): value is number => value != null)

      if (aBest.length === 0 && bBest.length === 0) return 0
      if (aBest.length === 0) return 1
      if (bBest.length === 0) return -1

      const aMin = Math.min(...aBest)
      const bMin = Math.min(...bBest)
      if (aMin !== bMin) return aMin - bMin

      return aBest.length - bBest.length
    })

    out.skills.stack = sortedGroups
  }

  if (patch.subtitle) {
    out["subtitle"] = patch.subtitle
  } else if (patch.skillsPriority?.length && out.skills?.stack) {
    const derivedSubtitle = buildSubtitleFromPrioritizedSkills(
      out.skills.stack,
      patch.skillsPriority,
      out.subtitle,
    )
    if (derivedSubtitle) out["subtitle"] = derivedSubtitle
  }

  if (patch.otherSkillsPriority?.length && out.skills?.other) {
    const priority = new Map(
      patch.otherSkillsPriority.map((s, i) => [normalizeSkillName(s), i]),
    )
    out.skills.other = sortSkillsByPriority(out.skills.other, priority)
  }

  if (!patch.otherSkillsPriority?.length && patch.skillsPriority?.length && out.skills?.other) {
    const priority = new Map(
      patch.skillsPriority.map((s, i) => [normalizeSkillName(s), i]),
    )
    out.skills.other = sortSkillsByPriority(out.skills.other, priority)
  }

  if (patch.skillsPriority?.length && out.skills?.stack) {
    const seen = new Set<string>()
    out.skills.stack = out.skills.stack.map((group: any[]) =>
      group.filter((skill) => {
        const key = normalizeSkillName(String(skill.name))
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    )
  }

  // Inject small bullets into matching experiences.
  if (patch.experienceTweaks?.length && Array.isArray(out.experience)) {
    for (const tweak of patch.experienceTweaks) {
      const exp = out.experience.find((e: any) => e.place === tweak.place)
      if (!exp || !tweak.addBullets?.length) continue

      const existing = new Set(
        (exp.description ?? []).map((s: string) => s.trim()),
      )

      for (const b of tweak.addBullets) {
        const clean = `* ${b}`.trim()
        if (!existing.has(clean)) {
          exp.description = [...(exp.description ?? []), clean]
        }
      }
    }
  }

  return out as T
}

/** Short, human-readable list of what a patch changes, for the UI. */
export function describeCVPatch(
  base: Record<string, any>,
  patch: CVPatch,
  language: CVLanguage,
): string[] {
  const fr = language === "fr"
  const changes: string[] = []

  if (patch.title && patch.title !== base.title) {
    changes.push(fr ? `Titre : « ${patch.title} »` : `Title: "${patch.title}"`)
  }
  if (patch.subtitle && patch.subtitle !== base.subtitle) {
    changes.push(fr ? "Sous-titre réécrit" : "Subtitle rewritten")
  }
  if (patch.about && patch.about !== base.about) {
    changes.push(fr ? "Profil réécrit" : "Profile rewritten")
  }
  if (patch.coreSkills?.length) {
    changes.push(
      fr
        ? `Compétences clés : ${patch.coreSkills.length} mots-clés`
        : `Key skills: ${patch.coreSkills.length} keywords`,
    )
  }
  if (patch.skillsPriority?.length || patch.otherSkillsPriority?.length) {
    changes.push(fr ? "Compétences réordonnées" : "Skills reordered")
  }

  const experiences: any[] = Array.isArray(base.experience) ? base.experience : []
  for (const tweak of patch.experienceTweaks ?? []) {
    if (!tweak.addBullets?.length) continue
    if (!experiences.some((exp) => exp?.place === tweak.place)) continue
    changes.push(fr ? `Puce ajoutée : ${tweak.place}` : `Bullet added: ${tweak.place}`)
  }

  return changes
}
