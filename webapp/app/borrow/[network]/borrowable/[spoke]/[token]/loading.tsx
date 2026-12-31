import { DetailPageSkeleton } from "@/app/components/loading-states"
import { PageTransition } from "@/app/components/page-transition"
import { DetailLoadingTitle } from "@/app/components/detail-loading-title"

export default function Loading() {
  return (
    <PageTransition>
      <DetailLoadingTitle product="asset" />
      <DetailPageSkeleton product="asset" />
    </PageTransition>
  )
}
