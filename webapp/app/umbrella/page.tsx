import { connection } from "next/server"
import type { Metadata } from "next"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { UmbrellaProvider } from "@/app/lib/umbrella/session"
import { parseUmbrellaTab, UMBRELLA_TAB_PARAM } from "@/app/lib/umbrella/tab-param"
import { UmbrellaWorkspace } from "./umbrella-workspace"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { PageTransition } from "@/app/components/page-transition"
import { SandboxUmbrellaBoundary } from "./sandbox-umbrella-boundary"
import { PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"

export const metadata: Metadata = {
  title: "Umbrella",
  description: "Review Aave V4 deficit coverage and Avana Umbrella staking.",
  robots: { index: false },
}

export default async function UmbrellaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  // `?tab=cooldown` (the header's "+" menu) opens the action sidebar on that tab; anything else opens on Stake.
  const initialAction = parseUmbrellaTab((await searchParams)[UMBRELLA_TAB_PARAM])
  // Sandbox: the Sandbox's Umbrella markets and the simulated wallet's stakes.
  if (await isSandboxRequest()) {
    return (
      <PageTransition>
        <SandboxUmbrellaBoundary>
          <UmbrellaWorkspace initialAction={initialAction} />
        </SandboxUmbrellaBoundary>
      </PageTransition>
    )
  }
  let deployments: UmbrellaDeployment[] = []
  let message = "Umbrella has no configured markets on this deployment."
  try {
    deployments = umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    message = "Umbrella deployment data is unavailable."
  }

  return (
    <PageTransition>
      {deployments.length ? (
        <UmbrellaProvider deployments={deployments}>
          <UmbrellaWorkspace initialAction={initialAction} />
        </UmbrellaProvider>
      ) : (
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1120px]">
            <h1 className={PAGE_TITLE_CLASS}>Umbrella</h1>
            <p className="mt-8 text-muted-foreground" role="status">
              {message}
            </p>
          </div>
        </main>
      )}
    </PageTransition>
  )
}
