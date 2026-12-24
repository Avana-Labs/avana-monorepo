"use client"

import { Button } from "@/components/ui/button"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { useSwitchNetworkMode } from "@/app/lib/network-mode/use-switch-network-mode"

/** Network names as the header switch shows them. Untranslated. */
const SHORT_NAMES: Partial<Record<NetworkModeId, string>> = { "ethereum-sepolia": "Sepolia" }

/** Routes that need no deployment data and keep their page on a mode without it: Ask AI and the support center. */
const ROUTES_WITHOUT_DEPLOYMENT = ["/ask", "/share", "/support-center"]

/** Whether a route shows the "coming soon" panel on a mode with no deployment data (every product, detail and action route). */
export function routeNeedsDeployment(pathname: string): boolean {
  return !ROUTES_WITHOUT_DEPLOYMENT.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

/**
 * The page on a chain mode whose deployment data this build does not have yet (`useUnconnectedNetworkMode`): one
 * centered panel in place of the route's content, so no page shows empty tables, a 404 or a skeleton that never
 * resolves. Its one button switches the tab back to Sandbox. The header and the network selector stay as they are.
 */
export function NetworkNotConnected({ mode }: { mode: NetworkModeId }) {
  const { t } = useTranslation()
  const { switchTo } = useSwitchNetworkMode()
  const name = SHORT_NAMES[mode] ?? networkModeFor(mode).label
  return (
    <main
      data-testid="network-not-connected"
      className="flex min-h-[calc(100dvh-12rem)] items-center justify-center bg-background px-4 py-16 sm:px-6"
    >
      <section className="mx-auto w-full max-w-[440px] text-center">
        <h1 className="text-balance text-[1.5rem] font-semibold leading-8 tracking-[-0.02em] text-foreground">
          {t("{network} is coming soon").replace("{network}", name)}
        </h1>
        <p className="mx-auto mt-3 max-w-[360px] text-[15px] leading-6 text-muted-foreground">
          {t("This network isn't connected yet. Use Sandbox to try every feature.")}
        </p>
        <Button
          type="button"
          variant="brand"
          size="lg"
          className="mt-6 w-auto rounded-full px-5"
          onClick={() => switchTo("sandbox")}
        >
          {t("Use Sandbox")}
        </Button>
      </section>
    </main>
  )
}
