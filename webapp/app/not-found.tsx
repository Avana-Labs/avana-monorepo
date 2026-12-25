import type { Metadata } from "next"
import { NotFoundContent } from "./not-found-content"
import { localizedTitle } from "@/app/lib/i18n/server-title"

// The 404 route otherwise inherits the generic root title.
// and any shared/bookmarked 404 legible. Metadata can only be exported from a Server
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await localizedTitle("Page not found"),
  }
}

export default function NotFound() {
  return <NotFoundContent />
}
