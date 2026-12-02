"use client"

import { useState } from "react"
import { Check } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS } from "./chrome-styles"
import { NetworkIcon, NetworkTrigger } from "./chrome-triggers"
import { useNetworkTriggerLabel } from "./network-label"

/** Desktop header network picker: icon, short name and chevron, no card; a flat list with a ✓ on the current one. */
export function NetworkPickerMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  const label = useNetworkTriggerLabel()
  const [open, setOpen] = useState(initialOpen)

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <NetworkTrigger code={network.current} label={label} ariaLabel={t("Network")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={1} className={cn(HEADER_PANEL_CLASS, "w-60")}>
        {network.options.map((option) => (
          <DropdownMenuItem
            key={option.code}
            disabled={option.unavailable || network.switching}
            className={cn(HEADER_PANEL_ITEM_CLASS, "justify-between")}
            onSelect={() => {
              if (option.unavailable || network.switching) return
              network.select(option.code)
            }}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <NetworkIcon code={option.code} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{option.label}</span>
                {option.hint ? <span className="text-[12px] text-muted-foreground">{t(option.hint)}</span> : null}
              </span>
            </span>
            {option.code === network.current ? <Check className="text-brand" aria-label={t("Selected")} /> : null}
            {option.unavailable ? <span className="text-[12px] text-muted-foreground">{t("Unavailable")}</span> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
