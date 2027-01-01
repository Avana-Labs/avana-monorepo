import { cookies } from "next/headers"
import { LANGUAGE_COOKIE, languageFromCookie } from "@/app/lib/i18n/language-cookie"
import { loadLocale, loadedDictionary } from "@/app/lib/i18n/locale-loader"
import { translateWith } from "@/app/lib/i18n/translate-core"

/**
 * A page's tab title in the viewer's language (the language cookie the root layout reads), for generateMetadata: the
 * tab read "Deposit | Avana" on a German page. English, or a language whose dictionary did not load,
 * keeps the English title. The root layout's "%s | Avana" template is added after.
 */
export async function localizedTitle(title: string): Promise<string> {
  const language = languageFromCookie((await cookies()).get(LANGUAGE_COOKIE)?.value)
  if (language === "EN") return title
  await loadLocale(language)
  return translateWith(loadedDictionary(language), title)
}

/** A `t` in the viewer's language for a title built from several words ("Bitcoin · Earn", "GHO / USDC · Borrow"). */
export async function serverTitleTranslator(): Promise<(key: string) => string> {
  const language = languageFromCookie((await cookies()).get(LANGUAGE_COOKIE)?.value)
  if (language === "EN") return (key) => key
  await loadLocale(language)
  const dict = loadedDictionary(language)
  return (key) => translateWith(dict, key)
}

/** The tab title of a market page that is not found: a market of the other network is named as that network's, as its screen says. */
export async function missingMarketTitle(market: { found: boolean; otherNetwork?: "sandbox" | "sepolia" | null }): Promise<string> {
  const other = market.found ? null : (market.otherNetwork ?? null)
  return localizedTitle(other === "sandbox" ? "This is a Sandbox asset." : other === "sepolia" ? "This is a Sepolia asset." : "Page not found")
}
