import { describe, expect, it } from "vitest"
import { firstShown, revealStep, wantedRate, wordEdge, type RevealPace } from "../components/ask-ai-reveal"
import { askAIEnterDelay, askAIPartKeys } from "../components/ask-ai-enter"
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

/** As `play`, also recording each frame's pace and how far behind what has arrived the words shown are. */
function trace(total: number, chunk: number, every: number) {
  let pace: RevealPace = { cursor: 0, rate: 120, finishBy: null }
  let arrived = 0
  let now = 0
  let nextChunk = 0
  const frames: { now: number; rate: number; behind: number; writing: boolean; moved: number }[] = []
  while (pace.cursor < total && now < 60) {
    if (arrived < total && now >= nextChunk) {
      arrived = Math.min(total, arrived + chunk)
      nextChunk += every
    }
    const writing = arrived < total
    const before = pace.cursor
    pace = revealStep(pace, arrived, writing, FRAME, now)
    frames.push({ now, rate: (pace.cursor - before) / FRAME, behind: arrived - pace.cursor, writing, moved: pace.cursor - before })
    now += FRAME
  }
  return { frames, seconds: now, shown: pace.cursor }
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

describe("the reply's reveal, steady and natural", () => {
  it("holds an even pace at the pace words arrive, with no pulse each time a chunk lands", () => {
    // 150 characters a second, saved every 0.3 s.
    const { frames } = trace(2_400, 45, 0.3)
    const settled = frames.filter((frame) => frame.now > 4 && frame.writing).map((frame) => frame.rate)
    const mean = settled.reduce((sum, rate) => sum + rate, 0) / settled.length
    expect(mean).toBeGreaterThan(130)
    expect(mean).toBeLessThan(170)
    for (const rate of settled) expect(Math.abs(rate - mean)).toBeLessThan(mean * 0.15)
  })

  it("never stops dead between saved chunks once it has started", () => {
    const { frames } = trace(2_400, 45, 0.3)
    expect(frames.filter((frame) => frame.now > 1 && frame.writing && frame.moved === 0)).toHaveLength(0)
  })

  it("keeps a big chunk to a reading pace and works it off gently: no flash of a paragraph", () => {
    // A paragraph lands at once while the reply is still being written.
    expect(wantedRate(1_500, 0)).toBeLessThan(800)
    expect(wantedRate(100, 150)).toBeLessThan(160)
    const { frames } = trace(6_000, 1_500, 2)
    const first = frames.filter((frame) => frame.now < 0.25)
    for (const frame of first) expect(frame.rate).toBeLessThan(700)
  })

  it("catches up with a fast writer: never more than about 3 s behind", () => {
    // 1,000 characters a second for 6 s.
    const { frames, shown } = trace(6_000, 300, 0.3)
    expect(shown).toBe(6_000)
    for (const frame of frames.filter((frame) => frame.writing)) expect(frame.behind).toBeLessThan(3.2 * 1_000)
  })

  it("plays the end out without a stall and within about 3 s of the reply being whole", () => {
    const { frames, seconds } = trace(3_000, 600, 0.6)
    const done = frames.findIndex((frame) => !frame.writing)
    const finishing = frames.slice(done).filter((frame) => frame.behind > 0)
    for (const frame of finishing) expect(frame.moved).toBeGreaterThan(0)
    expect(seconds - frames[done]!.now).toBeLessThan(3.1)
  })

  it("shows a written reply (history, a reload) whole at once, and a reader who asked for less motion too", () => {
    expect(firstShown(800, false, false)).toBe(800)
    expect(firstShown(800, true, true)).toBe(800)
    expect(firstShown(800, true, false)).toBe(0)
    // A reply that mounts again carries on where it stood.
    expect(firstShown(800, true, false, 320)).toBe(320)
    expect(firstShown(800, false, false, 1_200)).toBe(800)
  })

  it("shows whole words only", () => {
    const text = "Your Avana portfolio holds three positions"
    for (let at = 0; at <= text.length; at++) {
      const edge = wordEdge(text, at)
      expect(edge).toBeLessThanOrEqual(at)
      expect(edge === 0 || edge === text.length || /\s/.test(text[edge - 1]!)).toBe(true)
    }
    expect(wordEdge(text, text.length + 5)).toBe(text.length)
  })
})

describe("cards arriving in a reply", () => {
  it("key each part by its kind, so a part landing ahead never redraws the others", () => {
    const before = askAIPartKeys([{ type: "text" }, { type: "data", name: "financial-result" }])
    const after = askAIPartKeys([{ type: "data", name: "tool-activity" }, { type: "text" }, { type: "data", name: "financial-result" }])
    expect(after.slice(1)).toEqual(before)
    expect(askAIPartKeys([{ type: "data", name: "chart" }, { type: "data", name: "chart" }])).toEqual(["data-chart-0", "data-chart-1"])
  })

  it("come in one after another, a short way apart", () => {
    expect([0, 1, 2, 9].map(askAIEnterDelay)).toEqual([0, 90, 180, 360])
  })
})

describe("the chat's context meter", () => {
  it("reads the largest turn so far, so it never falls between turns of one chat", () => {
    const turn = (inputTokens: number, outputTokens = 200) => ({ inputTokens, outputTokens, totalTokens: inputTokens + outputTokens })
    expect(chatContextUsage([turn(6_670), turn(8_760), undefined, turn(5_510)])).toEqual(turn(8_760))
    expect(chatContextUsage([undefined, null])).toBeUndefined()
  })
})
