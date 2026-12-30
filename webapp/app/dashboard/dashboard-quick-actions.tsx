"use client"

import Link from "next/link"
import { CircleArrowOutDownRight, EnteringGeoFence, Repeat2 } from "@/app/components/icons"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Button } from "@/components/ui/button"
import { SWAP_HREF } from "@/app/lib/action-system/swap-address"

const RETURN_HREF = "/portfolio"

/** Swap's own page reads its way back from its query; an action's link keeps it out of the address. */
function withReturn(href: string) {
  return `${href}${href.includes("?") ? "&" : "?"}return=${encodeURIComponent(RETURN_HREF)}`
}

export type DashboardQuickActionsTab = "wallet" | "lend" | "borrow" | "loop" | "rewards"

export function DashboardQuickActions(_: { activeTab?: DashboardQuickActionsTab }) {
  const { t } = useTranslation()

  const actions = [
    {
      id: "deposit",
      label: t("Deposit"),
      icon: EnteringGeoFence,
      href: actionPagePath("lend", "deposit", { return: RETURN_HREF }),
    },
    {
      id: "borrow",
      label: t("Borrow"),
      icon: CircleArrowOutDownRight,
      href: actionPagePath("borrow", "borrow", { return: RETURN_HREF }),
    },
    {
      id: "swap",
      label: t("Swap"),
      icon: Repeat2,
      href: withReturn(SWAP_HREF),
    },
  ]

  return (
    <div aria-label={t("Quick actions")} role="group" className="grid w-full grid-cols-2 gap-2 lg:flex lg:w-auto">
      {actions.map((action) => {
        const Icon = action.icon
        return (
          <Button
            key={action.id}
            asChild
            variant="outline"
            size="sm"
            className="w-full gap-2 !rounded-full [&_svg]:size-4 lg:w-auto"
          >
            <Link href={action.href} aria-label={action.label}>
              <Icon aria-hidden />
              <span>{action.label}</span>
            </Link>
          </Button>
        )
      })}
    </div>
  )
}
