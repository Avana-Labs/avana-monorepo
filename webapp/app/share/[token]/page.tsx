import type { Metadata } from "next"
import { ConvexHttpClient } from "convex/browser"
import { notFound } from "next/navigation"
import { connection } from "next/server"
import { cache } from "react"
import { api } from "@/convex/_generated/api"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import { SharedChat, type SharedChatMessage } from "./shared-chat"

type PageProps = { params: Promise<{ token: string }> }

/**
 * Reads the shared chat fresh on every visit (never the app's cached server reader): a link its owner stopped must be
 * dead at once. Null for a link that opens nothing. Shared by the page and nothing else, once per request.
 */
const readSharedChat = cache(async (token: string) => {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!url || !/^[0-9a-f]{48}$/.test(token)) return null
  const client = new ConvexHttpClient(url, { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) })
  const messages: SharedChatMessage[] = []
  let cursor: string | null = null
  for (;;) {
    let page
    try {
      page = await client.query(api.askAIChats.shared, { token, cursor })
    } catch (error) {
      // A backend from before share links has none to open.
      if (String(error).includes("Could not find public function")) return null
      throw error
    }
    if (!page) return null
    messages.push(...page.messages)
    if (!page.cursor) return { title: page.title, sharedAt: page.sharedAt, messages }
    cursor = page.cursor
  }
})

export async function generateMetadata(): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  return {
    // Never the chat's own title: a pasted link would show it in every preview.
    title: await localizedTitle("Shared chat"),
    description: "A read-only copy of an Ask AI chat.",
    robots: { index: false, follow: false, noarchive: true },
    // The address is the only key to the chat: no link on the page passes it on.
    referrer: "no-referrer",
    alternates: { canonical: null },
  }
}

export default async function SharedChatPage({ params }: PageProps) {
  await connection()
  const chat = await readSharedChat((await params).token)
  if (!chat) notFound()
  return <SharedChat {...chat} />
}
