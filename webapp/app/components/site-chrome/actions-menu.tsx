"use client"

import Link from "next/link"
import { useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { PlusCircle } from "@/app/components/icons"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { HEADER_ACTION_GROUPS, HEADER_ACTION_TILES } from "./header-actions"

/** A top tile: a large icon over its label, on the panel's own background (no brand fill, so no white-text rule). */
const TILE_CLASS =
  "flex cursor-pointer flex-col items-start gap-2 rounded-lg border border-border px-3 py-3 text-[14px] text-foreground outline-none transition-colors focus:bg-hover data-[highlighted]:bg-hover [&_svg]:size-5 [&_svg]:text-brand"

/**
 * The header's "+": every action Avana has, one click from any page. A menu (arrow keys, Escape and a click
 * outside close it) in the Settings panel's style: two tiles, then the actions by product, each opening its
 * existing flow, which asks for the market or asset and handles a guest (connect, or enter the testnet).
 */
export function ActionsMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconTrigger label={t("Quick actions")} data-header-trigger="actions">
          <PlusCircle className="size-[18px]" />
        </IconTrigger>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={ICON_PANEL_OFFSET}
        aria-label={t("Quick actions")}
        className={cn(HEADER_PANEL_CLASS, "max-h-[calc(100dvh-88px)] w-[280px] overflow-y-auto p-2")}
      >
        <div className="grid grid-cols-2 gap-2 pb-2">
          {HEADER_ACTION_TILES.map((tile) => (
            <DropdownMenuItem key={tile.href} asChild className={TILE_CLASS}>
              <Link href={tile.href}>
                <ActionIcon label={tile.icon} />
                <span>{t(tile.label)}</span>
              </Link>
            </DropdownMenuItem>
          ))}
        </div>
        {HEADER_ACTION_GROUPS.map((group) => (
          <div key={group.label} role="group" aria-label={t(group.label)}>
            <DropdownMenuSeparator className="mx-0" />
            <DropdownMenuLabel className="px-2.5 pb-1 pt-1.5 text-[11px] normal-case tracking-normal">
              {t(group.label)}
            </DropdownMenuLabel>
            {group.actions.map((action) => (
              <DropdownMenuItem key={action.href} asChild className={HEADER_PANEL_ITEM_CLASS}>
                <Link href={action.href}>
                  <ActionIcon label={action.icon} className="text-muted-foreground" />
                  <span>{t(action.label)}</span>
                </Link>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
