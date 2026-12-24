// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import {
  ASK_AI_GREETING_COUNT,
  ASK_AI_GREETING_PICK_KEY,
  askAIAnytimeGreetingLines,
  askAIGreetingPick,
  dayPartFromLocalHour,
  firstNameFromDisplayName,
  forgetAskAIGreetingPick,
  formatAskAIGreeting,
  nextAskAIGreetingPick,
} from "../greeting"

afterEach(() => forgetAskAIGreetingPick())

describe("dayPartFromLocalHour", () => {
  it("maps local hours to greeting buckets", () => {
    expect(dayPartFromLocalHour(5)).toBe("morning")
    expect(dayPartFromLocalHour(11)).toBe("morning")
    expect(dayPartFromLocalHour(12)).toBe("afternoon")
    expect(dayPartFromLocalHour(16)).toBe("afternoon")
    expect(dayPartFromLocalHour(17)).toBe("evening")
    expect(dayPartFromLocalHour(21)).toBe("evening")
    expect(dayPartFromLocalHour(22)).toBe("late")
    expect(dayPartFromLocalHour(3)).toBe("late")
  })
})

describe("firstNameFromDisplayName", () => {
  it("uses the first token and ignores blanks", () => {
    expect(firstNameFromDisplayName("Ada")).toBe("Ada")
    expect(firstNameFromDisplayName("  Ada  Lovelace ")).toBe("Ada")
    expect(firstNameFromDisplayName("")).toBeNull()
    expect(firstNameFromDisplayName("   ")).toBeNull()
    expect(firstNameFromDisplayName(undefined)).toBeNull()
  })
})

describe("formatAskAIGreeting", () => {
  it("includes the first name for daytime greetings", () => {
    const morning = formatAskAIGreeting("Ada", new Date(2026, 7, 23, 9, 0, 0))
    expect(morning).toMatch(/Ada/)
    expect(morning.split(/\s+/).length).toBeLessThanOrEqual(7)
  })

  it("avoids awkward late-night time labels", () => {
    const late = formatAskAIGreeting("Ada", new Date(2026, 7, 23, 23, 30, 0))
    expect(late).toMatch(/Ada/)
    expect(late.toLowerCase()).not.toMatch(/morning|afternoon|evening/)
  })

  it("falls back to a nameless greeting when name is missing", () => {
    const greeting = formatAskAIGreeting(null, new Date(2026, 7, 23, 14, 0, 0))
    expect(greeting).not.toMatch(/\{name\}/)
    expect(greeting.length).toBeGreaterThan(0)
  })

  it("never greets a guest as a returning visitor", () => {
    for (let hour = 0; hour < 24; hour++) {
      for (let day = 1; day <= 7; day++) {
        const greeting = formatAskAIGreeting(null, new Date(2026, 7, day, hour, 0, 0), { guest: true })
        expect(greeting).not.toMatch(/welcome back/i)
      }
    }
    expect(formatAskAIGreeting("Ada", new Date(2026, 7, 23, 9, 0, 0), { guest: true })).toBe("Good morning!")
  })

  it("says the same words whether or not the wallet is known yet, so the heading never swaps", () => {
    for (let hour = 0; hour < 24; hour++) {
      for (let day = 1; day <= 31; day++) {
        const now = new Date(2026, 11, day, hour, 0, 0)
        const loading = formatAskAIGreeting(null, now, { guest: true })
        expect(formatAskAIGreeting(null, now)).toBe(loading)
        expect(formatAskAIGreeting(null, now)).not.toMatch(/welcome back/i)
      }
    }
    expect(formatAskAIGreeting("Ada Lovelace", new Date(2026, 11, 22, 9, 0, 0))).toBe("Good morning, Ada!")
  })

  it("stays stable for the same day and day-part", () => {
    const a = formatAskAIGreeting("Alex", new Date(2026, 7, 23, 10, 15, 0))
    const b = formatAskAIGreeting("Alex", new Date(2026, 7, 23, 10, 45, 0))
    expect(a).toBe(b)
  })
})

describe("the greeting a new chat picks (Josue, 23 Dec)", () => {
  const evening = new Date(2026, 11, 23, 19, 0, 0)

  it("has a time-of-day line and four for any time, each with the name only joining the same words", () => {
    expect(ASK_AI_GREETING_COUNT).toBe(5)
    expect(askAIAnytimeGreetingLines()).toEqual([
      "What’s on your mind today?",
      "Good to see you!",
      "Back at it again?",
      "What are we looking at today?",
    ])
    expect(formatAskAIGreeting(null, evening, { pick: 0 })).toBe("Good evening!")
    expect(formatAskAIGreeting("Josue", evening, { pick: 0 })).toBe("Good evening, Josue!")
    expect(formatAskAIGreeting("Josue", evening, { pick: 1 })).toBe("What’s on your mind today, Josue?")
    expect(formatAskAIGreeting("Josue", evening, { pick: 2 })).toBe("Good to see you, Josue!")
    expect(formatAskAIGreeting("Josue", evening, { pick: 3 })).toBe("Back at it again, Josue?")
    expect(formatAskAIGreeting(null, evening, { pick: 4 })).toBe("What are we looking at today?")
    // A guest is never named; a pick out of range is the time of day.
    expect(formatAskAIGreeting("Josue", evening, { pick: 2, guest: true })).toBe("Good to see you!")
    expect(formatAskAIGreeting(null, evening, { pick: 9 })).toBe("Good evening!")
  })

  it("cuts a long first name, so the line never runs past two on a phone", () => {
    expect(formatAskAIGreeting("Maximilianwolfgang Smith", evening, { pick: 2 })).toBe("Good to see you, Maximilianwol…!")
  })

  it("keeps the first-paint script's pick, so the loading view and the page say the same words", () => {
    ;(window as unknown as Record<string, unknown>)[ASK_AI_GREETING_PICK_KEY] = 3
    expect(askAIGreetingPick(() => 0)).toBe(3)
    expect(askAIGreetingPick(() => 0.9)).toBe(3)
  })

  it("picks once per visit, another line for each new chat, and afresh after leaving", () => {
    const first = askAIGreetingPick(() => 0.5)
    expect(first).toBe(2)
    expect(askAIGreetingPick(() => 0)).toBe(2)
    for (const roll of [0, 0.3, 0.6, 0.99]) {
      const before = askAIGreetingPick()
      const next = nextAskAIGreetingPick(undefined, () => roll)
      expect(next).not.toBe(before)
      expect(next).toBeGreaterThanOrEqual(0)
      expect(next).toBeLessThan(ASK_AI_GREETING_COUNT)
    }
    // The line on screen decides, also when this visit's pick was already forgotten.
    expect(nextAskAIGreetingPick(4, () => 0.99)).toBe(3)
    forgetAskAIGreetingPick()
    expect((window as unknown as Record<string, unknown>)[ASK_AI_GREETING_PICK_KEY]).toBeUndefined()
    expect(askAIGreetingPick(() => 0)).toBe(0)
  })
})
