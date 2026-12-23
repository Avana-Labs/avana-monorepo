import { cookies } from "next/headers"
import { LANGUAGE_COOKIE, languageFromCookie } from "@/app/lib/i18n/language-cookie"
import { loadLocale, loadedDictionary } from "@/app/lib/i18n/locale-loader"
import { translateWith } from "@/app/lib/i18n/translate-core"

/**
 * A page's tab title in the viewer's language (the language cookie the root layout reads), for generateMetadata: the
 * tab read "Deposit | Avana" on a German page (23 Dec review). English, or a language whose dictionary did not load,
 * keeps the English title. The root layout's "%s | Avana" template is added after.
 */
export async function localizedTitle(title: string): Promise<string> {
  const language = languageFromCookie((await cookies()).get(LANGUAGE_COOKIE)?.value)
  if (language === "EN") return title
  await loadLocale(language)
  return translateWith(loadedDictionary(language), title)
}
