"use client"

import Link from "next/link"
import { useState } from "react"
import { ArrowUpRight } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS } from "./chrome-styles"
import { MoreTrigger } from "./chrome-triggers"
import { explorerHrefFor } from "./network-label"
import { MORE_MENU_ITEMS } from "./site-links"

/** Header "More ▾": a flat list of links, no headings; ↗ marks a link that leaves the app. */
export function MoreMenu({ linkClassName, initialOpen = false }: { linkClassName: string; initialOpen?: boolean }) {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  const [open, setOpen] = useState(initialOpen)

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <MoreTrigger label={t("More")} linkClassName={linkClassName} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={1} className={cn(HEADER_PANEL_CLASS, "w-56")}>
        {MORE_MENU_ITEMS.map((item) => {
          const Icon = item.icon
          const href = item.href === "explorer" ? explorerHrefFor(network.current) : item.href
          const body = (
            <>
              <Icon className="text-muted-foreground" aria-hidden />
              <span className="flex-1">{t(item.label)}</span>
              {item.external ? <ArrowUpRight className="!size-3.5 text-muted-foreground" aria-hidden /> : null}
            </>
          )
          return (
            <DropdownMenuItem key={item.label} asChild className={HEADER_PANEL_ITEM_CLASS}>
              {item.external ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {body}
                </a>
              ) : (
                <Link href={href}>{body}</Link>
              )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
