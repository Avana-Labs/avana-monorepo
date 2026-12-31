/** The pick is made once and shared (`askAIGreetingPick`): the loading view's first-paint script makes it before the page runs and leaves it on `window`, the loading view and the live page read the same one, so the heading never swaps from one line to another. */

type AskAIDayPart = "morning" | "afternoon" | "evening" | "late"
type Translate = (key: string) => string

export function dayPartFromLocalHour(hour: number): AskAIDayPart {
  if (hour >= 5 && hour < 12) return "morning"
  if (hour >= 12 && hour < 17) return "afternoon"
  if (hour >= 17 && hour < 22) return "evening"
  return "late"
}

/** The whole saved name ("Jose phine" stays two words), its runs of spaces made one. */
export function greetingName(name: string | null | undefined): string | null {
  const whole = name?.trim().replace(/\s+/g, " ")
  return whole || null
}

/** Past this many characters a name is cut ("Maximilian…"), so the greeting never runs past two lines on a phone. */
const MAX_NAME = 14

function shortName(name: string): string {
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name
}

const identity: Translate = (key) => key

function dayLine(part: AskAIDayPart, t: Translate): [string, string] {
  switch (part) {
    case "morning":
      return [t("Good morning!"), t("Good morning, {name}!")]
    case "afternoon":
      return [t("Good afternoon!"), t("Good afternoon, {name}!")]
    case "evening":
      return [t("Good evening!"), t("Good evening, {name}!")]
    default:
      return [t("Hello!"), t("Hello, {name}!")]
  }
}

/** The lines for any time of day, nameless then with a name; the name only joins, never changes the words. */
function anytimeLines(t: Translate): Array<[string, string]> {
  return [
    [t("What’s on your mind today?"), t("What’s on your mind today, {name}?")],
    [t("Good to see you!"), t("Good to see you, {name}!")],
    [t("Back at it again?"), t("Back at it again, {name}?")],
    [t("What are we looking at today?"), t("What are we looking at today, {name}?")],
  ]
}

export const ASK_AI_GREETING_COUNT = 5
/** The pick whose line greets someone back ("Back at it again?"); a visitor with no past chats gets the time-of-day line. */
export const ASK_AI_RETURNING_PICK = 3

export function formatAskAIGreeting(
  name: string | null | undefined,
  now: Date = new Date(),
  {
    guest = false,
    t = identity,
    pick = 0,
    returning = false,
  }: { guest?: boolean; t?: Translate; pick?: number; returning?: boolean } = {},
): string {
  const valid = Number.isInteger(pick) && pick > 0 && pick < ASK_AI_GREETING_COUNT ? pick : 0
  const index = valid === ASK_AI_RETURNING_PICK && !returning ? 0 : valid
  const [plain, named] = index === 0 ? dayLine(dayPartFromLocalHour(now.getHours()), t) : anytimeLines(t)[index - 1]!
  const first = guest ? null : greetingName(name)
  return first ? named.replace("{name}", shortName(first)) : plain
}

export function askAIGreetingLines(t: Translate = identity): [string, string, string, string] {
  return [dayLine("morning", t)[0], dayLine("afternoon", t)[0], dayLine("evening", t)[0], dayLine("late", t)[0]]
}

export function askAIAnytimeGreetingLines(t: Translate = identity): string[] {
  return anytimeLines(t).map(([plain]) => plain)
}

export const ASK_AI_GREETING_PICK_KEY = "__avanaAskGreeting"

let currentPick: number | null = null

const validPick = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < ASK_AI_GREETING_COUNT

function storePick(pick: number): number {
  currentPick = pick
  if (typeof window !== "undefined") (window as unknown as Record<string, unknown>)[ASK_AI_GREETING_PICK_KEY] = pick
  return pick
}

export function askAIGreetingPick(random: () => number = Math.random): number {
  if (currentPick !== null) return currentPick
  const fromScript = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>)[ASK_AI_GREETING_PICK_KEY] : undefined
  return storePick(validPick(fromScript) ? fromScript : Math.floor(random() * ASK_AI_GREETING_COUNT))
}

export function nextAskAIGreetingPick(shown: number | null = currentPick, random: () => number = Math.random): number {
  const previous = validPick(shown) ? shown : null
  const pick = Math.floor(random() * (ASK_AI_GREETING_COUNT - 1))
  return storePick(previous === null ? pick : pick >= previous ? pick + 1 : pick)
}

export function forgetAskAIGreetingPick(): void {
  currentPick = null
  if (typeof window !== "undefined") delete (window as unknown as Record<string, unknown>)[ASK_AI_GREETING_PICK_KEY]
}
