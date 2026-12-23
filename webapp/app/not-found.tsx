import type { Metadata } from "next"
import { NotFoundContent } from "./not-found-content"
import { localizedTitle } from "@/app/lib/i18n/server-title"

// The 404 route otherwise inherits the generic root title. A route-specific title
// (rendered as "Page not found | Avana" via the root title template) makes the tab
// and any shared/bookmarked 404 legible. Metadata can only be exported from a Server
// Component, so the copy renders in a client component, in the viewer's language.
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await localizedTitle("Page not found"),
  }
}

export default function NotFound() {
  return <NotFoundContent />
}
