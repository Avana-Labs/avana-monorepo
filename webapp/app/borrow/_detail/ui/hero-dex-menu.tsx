"use client"

import type { ReactNode } from "react"
import { ArrowUpRight, GlobeOutline, Search } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { DexLinks } from "@/app/lib/detail-page/dex-links"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HERO_LINK_BUTTON_CLASS } from "./DetailHeroLayout"

/** A menu row: its mark, its text and the outbound arrow, opening in a new tab. */
function DexMenuLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenuItem asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {icon}
        <span className="flex-1">{children}</span>
        <ArrowUpRight aria-hidden className="text-muted-foreground" />
      </a>
    </DropdownMenuItem>
  )
}

/**
 * An LP page's globe (UX21, Josue 5 Dec): a menu, as the Activity rail's options menu draws one, with the pool on its
 * DEX (its own page on a real chain, else the DEX's pools list), the DEX's website and the pool contract on the
 * explorer. The trigger is the same 18px globe in the same round box, so the row does not move.
 */
export function HeroDexMenu({ dex, explorerHref }: { dex: DexLinks; explorerHref: string | null }) {
  const { t } = useTranslation()
  const poolLabel = (dex.poolIsExact ? t("Pool on {dex}") : t("Pools on {dex}")).replace("{dex}", dex.name)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t("Website")} className={HERO_LINK_BUTTON_CLASS} data-testid="hero-dex-trigger">
          <GlobeOutline className="h-[18px] w-[18px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" data-testid="hero-dex-menu">
        <DexMenuLink
          href={dex.poolHref}
          icon={
            dex.logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- a tiny local DEX mark at a fixed box
              <img
                src={sizedLocalIconSrc(dex.logoSrc, 14)}
                alt=""
                aria-hidden="true"
                width={14}
                height={14}
                className="size-3.5 shrink-0 rounded-full"
              />
            ) : null
          }
        >
          {poolLabel}
        </DexMenuLink>
        <DexMenuLink href={dex.websiteHref} icon={<GlobeOutline aria-hidden />}>
          {t("{dex} website").replace("{dex}", dex.name)}
        </DexMenuLink>
        {explorerHref ? (
          <DexMenuLink href={explorerHref} icon={<Search aria-hidden />}>
            {t("View on explorer")}
          </DexMenuLink>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
