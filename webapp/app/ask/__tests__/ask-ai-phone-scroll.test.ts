import { describe, expect, it } from "vitest"
import {
  ASK_AI_QUESTION_GAP,
  askAIKeyboardRootStyle,
  askAIKeyboardVisibleHeight,
  isAskAIThreadAtBottom,
  previousAskAIQuestionTop,
} from "../components/ask-ai-phone-scroll"

describe("Previous message (F24)", () => {
  const tops = [0, 900, 2400]

  it("goes to the question of the answer being read", () => {
    // Reading the second answer from its middle: its question sits at 900.
    expect(previousAskAIQuestionTop(tops, 1500)).toBe(900 - ASK_AI_QUESTION_GAP)
  })

  it("a second tap goes to the question before it", () => {
    const first = previousAskAIQuestionTop(tops, 1500)!
    expect(previousAskAIQuestionTop(tops, first)).toBe(0)
  })

  it("has nothing to go to above the first question", () => {
    expect(previousAskAIQuestionTop(tops, 0)).toBeNull()
    expect(previousAskAIQuestionTop([], 500)).toBeNull()
  })

  it("a question just under the top of the view is the current one, not a previous one", () => {
    expect(previousAskAIQuestionTop([0, 900], 900 - ASK_AI_QUESTION_GAP + 4)).toBe(0)
  })
})

describe("scroll to latest", () => {
  it("shows the ↓ only away from the bottom", () => {
    expect(isAskAIThreadAtBottom(2000, 1500, 500)).toBe(true)
    expect(isAskAIThreadAtBottom(2000, 1450, 500)).toBe(true)
    expect(isAskAIThreadAtBottom(2000, 1300, 500)).toBe(false)
  })
})

describe("phone keyboard", () => {
  it("reads the visible height while a keyboard covers the bottom", () => {
    expect(askAIKeyboardVisibleHeight(812, { height: 476, offsetTop: 0, scale: 1 })).toBe(476)
  })

  it("counts a page the phone scrolled up for the field", () => {
    expect(askAIKeyboardVisibleHeight(812, { height: 476, offsetTop: 200, scale: 1 })).toBe(476)
    // Scrolled so far that nothing is covered: no keyboard.
    expect(askAIKeyboardVisibleHeight(812, { height: 476, offsetTop: 336, scale: 1 })).toBe(0)
  })

  it("ignores no keyboard, a sliding browser bar and a pinch zoom", () => {
    expect(askAIKeyboardVisibleHeight(812, { height: 812, offsetTop: 0, scale: 1 })).toBe(0)
    expect(askAIKeyboardVisibleHeight(812, { height: 770, offsetTop: 0, scale: 1 })).toBe(0)
    expect(askAIKeyboardVisibleHeight(812, { height: 406, offsetTop: 0, scale: 2 })).toBe(0)
    expect(askAIKeyboardVisibleHeight(812, null)).toBe(0)
  })

  it("sizes the page to the visible screen less the header, and leaves it alone with no keyboard", () => {
    expect(askAIKeyboardRootStyle(476)).toEqual({ height: "420px", minHeight: 0 })
    expect(askAIKeyboardRootStyle(0)).toBeUndefined()
  })
})
