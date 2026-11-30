import type { Metadata } from "next"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { UmbrellaProvider } from "@/app/lib/umbrella/session"
import { UmbrellaWorkspace } from "./umbrella-workspace"

export const metadata: Metadata = {
  title: "Umbrella",
  description: "Review Aave V4 deficit coverage and Avana Umbrella staking.",
  robots: { index: false },
}

export default function UmbrellaPage() {
  let deployments: UmbrellaDeployment[] = []
  let message = "Umbrella has no configured markets on this deployment."
  try {
    deployments = umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    message = "Umbrella deployment data is unavailable."
  }

  return deployments.length ? (
    <UmbrellaProvider deployments={deployments}>
      <UmbrellaWorkspace />
    </UmbrellaProvider>
  ) : (
    <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
      <div className="mx-auto max-w-[1152px]">
        <h1 className="text-2xl">Umbrella</h1>
        <p className="mt-8 text-muted-foreground" role="status">
          {message}
        </p>
      </div>
    </main>
  )
}
