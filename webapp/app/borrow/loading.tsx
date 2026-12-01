import { RouteContentSkeleton } from "@/app/components/loading-states"

/**
 * Instant navigation: a client navigation into this segment paints the route's skeleton at once
 * (the segment's prefetch stops here), then streams the page in.
 */
export default function Loading() {
  return <RouteContentSkeleton />
}
