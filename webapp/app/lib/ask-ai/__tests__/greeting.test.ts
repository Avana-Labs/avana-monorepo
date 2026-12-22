import { describe, expect, it } from "vitest"
import { dayPartFromLocalHour, firstNameFromDisplayName, formatAskAIGreeting } from "../greeting"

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
