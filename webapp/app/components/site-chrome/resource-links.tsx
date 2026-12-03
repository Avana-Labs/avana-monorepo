"use client"

import { ArrowUpRight } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { explorerHrefFor } from "./network-label"
import { RESOURCE_LINKS } from "./site-links"

/** One link per row, in the Settings rows' size and colours; ↗ marks a link that leaves the app. */
const RESOURCE_ROW_CLASS =
  "flex min-h-9 items-center justify-between gap-3 px-3 py-1 text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"

/** The rows of the Settings panel's Resources section (the links the header's More menu used to hold). */
export function ResourceLinkRows() {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  return (
    <ul data-resource-links="">
      {RESOURCE_LINKS.map((item) => {
        const href = item.href === "explorer" ? explorerHrefFor(network.current) : item.href
        return (
          <li key={item.label}>
            <a
              href={href}
              className={RESOURCE_ROW_CLASS}
              {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            >
              <span>{t(item.label)}</span>
              {item.external ? <ArrowUpRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
            </a>
          </li>
        )
      })}
    </ul>
  )
}
