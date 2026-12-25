"use client"

import { MenuToggleIcon } from "@/app/components/menu-toggle-icon"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useDeferredPanel } from "./site-chrome/use-deferred-panel"

const Menu = preloadedComponent(
  () => import("./mobile-menu").then((mod) => mod.MobileMenu),
  () => null,
)

export function LazyMobileMenu() {
  const { t } = useTranslation()
  const panel = useDeferredPanel(Menu)
  return (
    <>
      <button
        type="button"
        aria-label={t("Toggle menu")}
        aria-controls="mobile-site-nav"
        className="inline-flex h-10 w-10 items-center justify-center text-foreground transition hover:text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 [-webkit-tap-highlight-color:transparent] xl:hidden"
        {...panel.triggerProps}
      >
        <MenuToggleIcon open={panel.control.open && panel.loaded} />
      </button>
      {panel.used ? <Menu control={panel.control} /> : null}
    </>
  )
}
