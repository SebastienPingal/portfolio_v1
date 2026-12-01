import { NextResponse } from "next/server"
import Anthropic from "@anthropic-ai/sdk"
import { auth } from "@/app/api/auth/[...nextauth]/auth"
import {
  buildPrompt,
  CV_PATCH_JSON_SCHEMA,
  CVLanguage,
  parseAndValidateCVPatch,
  parseLLMJson,
} from "@/lib/cvPatch"

export const maxDuration = 60
export const runtime = "nodejs"

const MODEL = "claude-sonnet-5-5"
const MAX_JOB_OFFER_CHARS = 20_000
const MAX_CV_SNAPSHOT_CHARS = 60_000

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
})

export async function POST(req: Request) {
  try {
    // Only signed-in users can spend API credits.
    const session = await auth()
    if (!session?.user) {
      return NextResponse.json({ error: "Sign in to optimize a CV" }, { status: 401 })
    }

    const body = await req.json()
    const jobOfferText = String(body?.jobOfferText ?? "").trim()
    const cvSnapshot = body?.cvSnapshot
    const language: CVLanguage = body?.language === "en" ? "en" : "fr"

    if (!jobOfferText || jobOfferText.length < 20) {
      return NextResponse.json(
        { error: "jobOfferText must be at least 20 characters" },
        { status: 400 },
      )
    }

    if (jobOfferText.length > MAX_JOB_OFFER_CHARS) {
      return NextResponse.json(
        { error: `jobOfferText must be at most ${MAX_JOB_OFFER_CHARS} characters` },
        { status: 400 },
      )
    }

    if (!cvSnapshot || typeof cvSnapshot !== "object") {
      return NextResponse.json(
        { error: "cvSnapshot is required" },
        { status: 400 },
      )
    }

    if (JSON.stringify(cvSnapshot).length > MAX_CV_SNAPSHOT_CHARS) {
      return NextResponse.json({ error: "cvSnapshot is too large" }, { status: 400 })
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: "Missing API key" }, { status: 500 })
    }

    const [systemMessage, userMessage] = buildPrompt({
      jobOfferText,
      cvSnapshot,
      language,
    })

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: systemMessage.content,
      messages: [{ role: "user", content: userMessage.content }],
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: CV_PATCH_JSON_SCHEMA },
      },
    })

    if (response.stop_reason === "refusal") {
      return NextResponse.json(
        { error: "Model declined the request" },
        { status: 502 },
      )
    }

    if (response.stop_reason === "max_tokens") {
      return NextResponse.json(
        { error: "Model response was truncated" },
        { status: 502 },
      )
    }

    const raw = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("")
      .trim()

    if (!raw) {
      return NextResponse.json(
        { error: "Empty model response" },
        { status: 502 },
      )
    }

    const parsed = parseLLMJson(raw)
    const patch = parseAndValidateCVPatch(parsed)
    return NextResponse.json({ patch })
  } catch (error) {
    console.error("❌ Error generating CV patch:", error)

    const message =
      error instanceof Anthropic.APIError
        ? `${error.status ?? ""} ${error.message}`.trim()
        : error instanceof Error
          ? error.message
          : "Failed to generate CV patch"

    return NextResponse.json({ error: message }, { status: 500 })
  }
}
