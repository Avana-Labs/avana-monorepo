"use client"

import { useEffect } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

const PRODUCT_WORD = { lend: "Earn", asset: "Borrow", pool: "Borrow", loop: "Leverage" } as const

/**
 * The tab's title while a market page loads: its product page's name in the viewer's language, so the tab never shows
 * the bare address before the market's own title ("Bitcoin · Earn") arrives with its data. It only fills a head with
 * no title, and its element leaves as soon as the page's own title arrives (or with the loading frame).
 */
export function DetailLoadingTitle({ product }: { product: keyof typeof PRODUCT_WORD }) {
  const { t } = useTranslation()
  const title = `${t(PRODUCT_WORD[product])} | Avana`
  useEffect(() => {
    // A title already in the head belongs to React (the page that is leaving, or this market's own): left untouched.
    if (document.querySelector("title")) return
    const added = document.createElement("title")
    added.textContent = title
    document.head.prepend(added)
    const watcher = new MutationObserver(() => {
      if ([...document.querySelectorAll("title")].some((node) => node !== added)) {
        added.remove()
        watcher.disconnect()
      }
    })
    watcher.observe(document.head, { childList: true })
    return () => {
      watcher.disconnect()
      added.remove()
    }
  }, [title])
  return null
}
