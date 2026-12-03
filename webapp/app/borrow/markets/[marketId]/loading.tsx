import { RouteContentSkeleton } from "@/app/components/loading-states"

/**
 * Hero-first loading for a detail page: the pressed row's icons and title paint as the real hero
 * at once (the row morphs into them) while the rest of the page streams in. List pages keep no
 * loading state, so going back keeps this page until the list is ready and the hero can shrink
 * straight into its row.
 */
export default function Loading() {
  return <RouteContentSkeleton />
}
