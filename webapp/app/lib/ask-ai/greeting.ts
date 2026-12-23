/**
 * Empty-state greeting for Ask AI: one fixed line per time of day, plus the onboarding display name
 * (`walletProfiles` display name) when there is one.
 *
 * One line, never a pick from several (Josue, 22 Dec): the loading view greets before the wallet is known, and the
 * live page must say the same words, so the heading never swaps from "Good morning!" to "Welcome back!".
 */

type AskAIDayPart = "morning" | "afternoon" | "evening" | "late"

/** Local-hour buckets for greeting tone. */
export function dayPartFromLocalHour(hour: number): AskAIDayPart {
  if (hour >= 5 && hour < 12) return "morning"
  if (hour >= 12 && hour < 17) return "afternoon"
  if (hour >= 17 && hour < 22) return "evening"
  return "late"
}

/** First whitespace-separated token; empty/whitespace → null. */
export function firstNameFromDisplayName(name: string | null | undefined): string | null {
  const trimmed = name?.trim()
  if (!trimmed) return null
  const first = trimmed.split(/\s+/)[0]?.trim()
  return first || null
}

const LINE: Record<AskAIDayPart, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  late: "Hello",
}

/**
 * "Good morning!" or "Good morning, Josue!". The same words for a guest and a wallet, so the page reads the same
 * before and after the wallet is known. `guest` is kept for callers; it only drops the name.
 */
export function formatAskAIGreeting(
  name: string | null | undefined,
  now: Date = new Date(),
  { guest = false, t = (key: string) => key }: { guest?: boolean; t?: (key: string) => string } = {},
): string {
  const line = LINE[dayPartFromLocalHour(now.getHours())]
  const first = guest ? null : firstNameFromDisplayName(name)
  // Whole lines are the translation keys ("Good morning, {name}!"), so each language orders the name its own way.
  return first ? t(`${line}, {name}!`).replace("{name}", first) : t(`${line}!`)
}

/** The four lines without a name, in `dayPartFromLocalHour`'s order (morning, afternoon, evening, late). */
export function askAIGreetingLines(t: (key: string) => string = (key) => key): [string, string, string, string] {
  return [t("Good morning!"), t("Good afternoon!"), t("Good evening!"), t("Hello!")]
}
