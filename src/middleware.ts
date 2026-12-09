import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import {
  LINK_MODE_COOKIE,
  LINK_MODE_HEADER,
  LINK_PALETTE_COOKIE,
  LINK_PALETTE_HEADER,
  isMode,
  isPalette,
  migratePalette,
} from "@/lib/palette"

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-pathname", request.nextUrl.pathname)

  // 🔗 Shared link look: from the URL (?theme=, ?mode=), else from this visit's cookies
  const params = request.nextUrl.searchParams
  const fromUrlPalette = migratePalette(params.get("theme"))
  const fromUrlMode = params.get("mode")
  const palette = isPalette(fromUrlPalette) ? fromUrlPalette : request.cookies.get(LINK_PALETTE_COOKIE)?.value
  const mode = isMode(fromUrlMode) ? fromUrlMode : request.cookies.get(LINK_MODE_COOKIE)?.value
  // Always set, so a client can't slip its own value in
  requestHeaders.set(LINK_PALETTE_HEADER, isPalette(palette) ? palette : "")
  requestHeaders.set(LINK_MODE_HEADER, isMode(mode) ? mode : "")

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })
  // Session cookies (no expiry): the look holds for the visit, then the visitor's own returns
  if (isPalette(fromUrlPalette)) response.cookies.set(LINK_PALETTE_COOKIE, fromUrlPalette, { path: "/", sameSite: "lax" })
  if (isMode(fromUrlMode)) response.cookies.set(LINK_MODE_COOKIE, fromUrlMode, { path: "/", sameSite: "lax" })
  return response
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
}
