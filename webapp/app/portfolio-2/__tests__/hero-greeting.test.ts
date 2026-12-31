import { afterEach, describe, expect, it } from "vitest"
import { heroGreeting, heroGreetingPick, HERO_GREETING_COUNT, resetHeroGreetingPickForTests } from "../chart/hero-greeting"

const t = (key: string) => key
const evening = new Date(2026, 11, 31, 19, 0)

afterEach(() => resetHeroGreetingPickForTests())

describe("Portfolio greeting", () => {
  it("has five lines with a name, the first by time of day", () => {
    const lines = Array.from({ length: HERO_GREETING_COUNT }, (_, pick) => heroGreeting("Ana Lee", evening, t, pick))
    expect(lines).toEqual([
      "Good evening, Ana Lee",
      "Welcome back, Ana Lee",
      "Hi, Ana Lee",
      "Good to see you, Ana Lee",
      "Hey Ana Lee",
    ])
  })

  it("keeps the time of day alone without a name, whatever the pick", () => {
    expect(heroGreeting(null, evening, t, 3)).toBe("Good evening")
  })

  it("picks once per visit", () => {
    expect(heroGreetingPick(() => 0.5)).toBe(2)
    expect(heroGreetingPick(() => 0.99)).toBe(2)
  })
})
