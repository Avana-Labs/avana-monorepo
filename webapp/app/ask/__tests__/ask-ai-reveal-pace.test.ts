import { describe, expect, it } from "vitest"
import { revealStep, type RevealPace } from "../components/ask-ai-reveal"
import { chatContextUsage } from "../components/ask-ai-environment-store"

const FRAME = 1 / 60

/** Plays a reply that arrives `chunk` characters every `every` seconds until `total`, then frames on until it is all shown. */
function play(total: number, chunk: number, every: number) {
  let pace: RevealPace = { cursor: 0, rate: 40, finishBy: null }
  let arrived = 0
  let now = 0
  let nextChunk = 0
  const steps: { moved: number; writing: boolean }[] = []
  while (pace.cursor < total && now < 60) {
    if (arrived < total && now >= nextChunk) {
      arrived = Math.min(total, arrived + chunk)
      nextChunk += every
    }
    const writing = arrived < total
    const before = pace.cursor
    pace = revealStep(pace, arrived, writing, FRAME, now)
    steps.push({ moved: pace.cursor - before, writing })
    now += FRAME
  }
  return { steps, seconds: now, shown: pace.cursor }
}

describe("the reply's reveal pace", () => {
  it("shows every word and keeps an even pace after the reply is whole: no flush of the rest", () => {
    // A fast model: 600 characters saved every 0.6 s, 3,000 in all.
    const { steps, shown, seconds } = play(3_000, 600, 0.6)
    expect(shown).toBe(3_000)
    const writing = steps.filter((step) => step.writing && step.moved > 0).map((step) => step.moved)
    const finishing = steps.filter((step) => !step.writing && step.moved > 0).map((step) => step.moved)
    expect(finishing.length).toBeGreaterThan(10)
    const typical = writing.slice(-30).reduce((sum, moved) => sum + moved, 0) / 30
    // Never more than a few frames' worth in one frame, to the last word.
    for (const moved of finishing) expect(moved).toBeLessThan(typical * 3)
    expect(seconds).toBeLessThan(3 + 2.6)
  })

  it("does not burst when a saved chunk lands", () => {
    const { steps } = play(1_200, 90, 0.3)
    const moves = steps.filter((step) => step.moved > 0).map((step) => step.moved)
    for (let index = 1; index < moves.length; index++) expect(moves[index]!).toBeLessThan(moves[index - 1]! * 1.5 + 1)
  })

  it("plays a short rest out at the pace it had", () => {
    const pace = revealStep({ cursor: 980, rate: 300, finishBy: null }, 1_000, false, FRAME, 10)
    expect(pace.rate).toBeCloseTo(300)
    expect(pace.finishBy).toBeCloseTo(10 + 20 / 300)
  })
})

describe("the chat's context meter", () => {
  it("reads the largest turn so far, so it never falls between turns of one chat", () => {
    const turn = (inputTokens: number, outputTokens = 200) => ({ inputTokens, outputTokens, totalTokens: inputTokens + outputTokens })
    expect(chatContextUsage([turn(6_670), turn(8_760), undefined, turn(5_510)])).toEqual(turn(8_760))
    expect(chatContextUsage([undefined, null])).toBeUndefined()
  })
})
