import { describe, expect, it } from "vitest"
import {
  NOTIFICATION_ACTIONS,
  NOTIFICATION_BODIES,
  NOTIFICATION_FIGURE_KEYS,
  NOTIFICATION_OUTCOMES,
  NOTIFICATION_TITLES,
} from "@/convex/lib/notificationText"
import { NOTIFICATION_TRANSLATIONS } from "@/convex/lib/notificationTranslations"
import { TRANSLATIONS } from "@/app/lib/i18n/translations"

/**
 * The Web Push runs in Convex and says a notification from NOTIFICATION_TRANSLATIONS, a copy of these dictionaries'
 * notification keys. A key changed here and not there would send a push in other words than the app shows.
 */

const LANGS = Object.keys(TRANSLATIONS).filter((lang) => lang !== "EN") as Array<keyof typeof TRANSLATIONS>
const KEYS = [...NOTIFICATION_TITLES, ...NOTIFICATION_BODIES, ...Object.values(NOTIFICATION_OUTCOMES), ...NOTIFICATION_ACTIONS, ...NOTIFICATION_FIGURE_KEYS]

describe("notification translations", () => {
  it("are the app's own translations of every notification key, language by language", () => {
    expect(LANGS).toHaveLength(13)
    for (const key of KEYS) {
      const fromLocales = Object.fromEntries(
        LANGS.flatMap((lang) => {
          const value = (TRANSLATIONS[lang] as Record<string, string | undefined>)[key]
          return value === undefined ? [] : [[lang, value]]
        }),
      )
      expect([key, NOTIFICATION_TRANSLATIONS[key] ?? {}]).toEqual([key, fromLocales])
    }
    expect(Object.keys(NOTIFICATION_TRANSLATIONS).sort()).toEqual([...new Set(KEYS)].sort())
  })

  it("has every sentence in all 13 languages; only Loop, the product's name, stays as written", () => {
    for (const key of KEYS) {
      if (key === "Loop") continue
      expect([key, Object.keys(NOTIFICATION_TRANSLATIONS[key] ?? {}).length]).toEqual([key, 13])
    }
  })
})
