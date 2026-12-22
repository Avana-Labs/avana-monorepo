import { dayPartFromLocalHour, firstNameFromDisplayName } from "@/app/lib/ask-ai/greeting"

/** The greeting for a column too narrow for the full one: "Hi, QA". Null without a name (the full one is short then). */
export function shortGreeting(name: string | null | undefined, t: (key: string) => string): string | null {
  const first = firstNameFromDisplayName(name)
  return first ? t("Hi, {name}").replace("{name}", first) : null
}

/**
 * The Portfolio headline's greeting, by the local time of day: "Good morning", "Good afternoon" or "Good evening"
 * (late at night too), with the wallet's first name when it has one ("Good afternoon, QA"). Unlike Ask AI's greeting it
 * never varies by day, so the headline reads the same on every visit. Each phrase is its own translation key: word
 * order differs between languages.
 */
export function heroGreeting(name: string | null | undefined, now: Date, t: (key: string) => string): string {
  const part = dayPartFromLocalHour(now.getHours())
  const first = firstNameFromDisplayName(name)
  if (first) {
    const template =
      part === "morning"
        ? t("Good morning, {name}")
        : part === "afternoon"
          ? t("Good afternoon, {name}")
          : t("Good evening, {name}")
    return template.replace("{name}", first)
  }
  return part === "morning" ? t("Good morning") : part === "afternoon" ? t("Good afternoon") : t("Good evening")
}
