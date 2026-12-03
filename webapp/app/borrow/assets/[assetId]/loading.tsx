import { DetailPageSkeleton } from "@/app/components/loading-states"
import { PageTransition } from "@/app/components/page-transition"

/**
 * Hero-first loading for a detail page: the pressed row's icons and title paint as the real hero
 * at once (the row morphs into them) while the rest of the page streams in. The shell draws the
 * page's own frame (DetailPageFrame) and layout, so the page replaces it in place. It enters like
 * the page would (the same page transition), so a list → detail navigation looks the same whether
 * the page or its shell comes first. List pages keep no loading state, so going back keeps this
 * page until the list is ready and the hero can shrink straight into its row.
 */
export default function Loading() {
  return (
    <PageTransition>
      <DetailPageSkeleton product="asset" />
    </PageTransition>
  )
}
