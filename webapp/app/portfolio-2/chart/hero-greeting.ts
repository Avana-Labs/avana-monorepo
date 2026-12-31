import { dayPartFromLocalHour, greetingName } from "@/app/lib/ask-ai/greeting"

export function shortGreeting(name: string | null | undefined, t: (key: string) => string): string | null {
  const first = greetingName(name)
  return first ? t("Hi, {name}").replace("{name}", first) : null
}

/** The named lines after the time-of-day one: short, no exclamation marks. */
const NAMED_LINES = ["Welcome back, {name}", "Hi, {name}", "Good to see you, {name}", "Hey {name}"] as const

export const HERO_GREETING_COUNT = NAMED_LINES.length + 1

let visitPick: number | null = null

/** One line per visit: picked once per page load and kept while the page stays open, so it never swaps on a re-render or a tab change. */
export function heroGreetingPick(random: () => number = Math.random): number {
  visitPick ??= Math.floor(random() * HERO_GREETING_COUNT)
  return visitPick
}

/** Tests only: forget the pick, as a fresh page load would. */
export function resetHeroGreetingPickForTests(): void {
  visitPick = null
}

/** With a name, one of five lines (pick 0 is the time of day); without one, the time of day alone. */
export function heroGreeting(name: string | null | undefined, now: Date, t: (key: string) => string, pick = 0): string {
  const part = dayPartFromLocalHour(now.getHours())
  const first = greetingName(name)
  if (first) {
    const named = pick > 0 && pick < HERO_GREETING_COUNT ? NAMED_LINES[pick - 1] : undefined
    const template =
      named !== undefined
        ? t(named)
        : part === "morning"
          ? t("Good morning, {name}")
          : part === "afternoon"
            ? t("Good afternoon, {name}")
            : t("Good evening, {name}")
    return template.replace("{name}", first)
  }
  return part === "morning" ? t("Good morning") : part === "afternoon" ? t("Good afternoon") : t("Good evening")
}
