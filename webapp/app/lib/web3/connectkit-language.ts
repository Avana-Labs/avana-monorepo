import type { Types } from "connectkit"
import type { LanguageCode } from "@/app/components/display-preferences"

/** The wallet dialog's own language for the app's: the languages its SDK ships. The others keep its English. */
const CONNECTKIT_LANGUAGE: Partial<Record<LanguageCode, Types.Languages>> = {
  AR: "ar-AE",
  ES: "es-ES",
  FR: "fr-FR",
  JA: "ja-JP",
  PT: "pt-BR",
  RU: "ru-RU",
  TR: "tr-TR",
  ZH: "zh-CN",
}

export function connectKitLanguage(language: string): Types.Languages {
  return CONNECTKIT_LANGUAGE[language.toUpperCase() as LanguageCode] ?? "en-US"
}
