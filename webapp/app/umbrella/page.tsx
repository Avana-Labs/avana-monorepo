import { connection } from "next/server"
import { headers } from "next/headers"
import { openedFromApp } from "@/app/lib/action-system/opened-from-app"
import type { Metadata } from "next"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { UmbrellaProvider } from "@/app/lib/umbrella/session"
import {
  parseUmbrellaAmount,
  parseUmbrellaAsset,
  parseUmbrellaTab,
  UMBRELLA_AMOUNT_PARAM,
  UMBRELLA_ASSET_PARAM,
  UMBRELLA_TAB_PARAM,
} from "@/app/lib/umbrella/tab-param"
import { UmbrellaWorkspace } from "./umbrella-workspace"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { PageTransition } from "@/app/components/page-transition"
import { SandboxUmbrellaBoundary } from "./sandbox-umbrella-boundary"
import { PAGE_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await localizedTitle("Umbrella"),
    description: "Review Aave V4 deficit coverage and Avana Umbrella staking.",
    robots: { index: true, follow: true },
  }
}

export default async function UmbrellaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await connection()
  const params = await searchParams
  const initialAction = parseUmbrellaTab(params[UMBRELLA_TAB_PARAM])
  const initialAsset = parseUmbrellaAsset(params[UMBRELLA_ASSET_PARAM])
  // `&amount=100` (an Ask AI stake proposal) prefills the action's amount; an outside link never does.
  const initialAmount = openedFromApp(await headers()) ? parseUmbrellaAmount(params[UMBRELLA_AMOUNT_PARAM]) : undefined
  if (await isSandboxRequest()) {
    return (
      <PageTransition>
        <SandboxUmbrellaBoundary>
          <UmbrellaWorkspace initialAction={initialAction} initialAsset={initialAsset} initialAmount={initialAmount} />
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
          <UmbrellaWorkspace initialAction={initialAction} initialAsset={initialAsset} initialAmount={initialAmount} />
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
