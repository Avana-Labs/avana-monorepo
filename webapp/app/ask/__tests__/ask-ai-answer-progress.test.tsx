import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { ThreadMessage } from "@assistant-ui/react"
import { settleMarkdown } from "../components/ask-ai-reveal"
import { AskAIReasoningRow, reasoningFromParts, thoughtLabel } from "../components/ask-ai-reasoning"
import { AskAIPlanChecklist, planStepsFrom, withRunningPlan } from "../components/ask-ai-tool-activity"
import { preloadAskAIMarkdown } from "../components/ask-ai-lazy"

await preloadAskAIMarkdown()
afterEach(cleanup)

describe("a reply cut while it is written", () => {
  it("fills a table row by row, its header once the first row is whole", () => {
    const header = "Rates:\n\n| Market | APY |\n| --- | --- |\n"
    expect(settleMarkdown(header)).toBe("Rates:\n\n")
    expect(settleMarkdown(`${header}| GHO | 4.1`)).toBe("Rates:\n\n")
    expect(settleMarkdown(`${header}| GHO | 4.1% |\n`)).toBe(`${header}| GHO | 4.1% |\n`)
    expect(settleMarkdown(`${header}| GHO | 4.1% |\n| USDC | 3`)).toBe(`${header}| GHO | 4.1% |\n`)
  })

  it("never shows a raw bold, italic, strike, citation or list mark", () => {
    expect(settleMarkdown("Your **health")).toBe("Your **health**")
    expect(settleMarkdown("Your **").trimEnd()).toBe("Your")
    expect(settleMarkdown("It is *very")).toBe("It is *very*")
    expect(settleMarkdown("Was ~~old")).toBe("Was ~~old~~")
    expect(settleMarkdown("Fees are low [1")).toBe("Fees are low")
    expect(settleMarkdown("Fees are low [1, ")).toBe("Fees are low")
    expect(settleMarkdown("See [the docs](https://docs")).toBe("See the docs")
    expect(settleMarkdown("Steps:\n\n- ")).toBe("Steps:\n\n")
    expect(settleMarkdown("Intro\n\n## ")).toBe("Intro\n\n")
    expect(settleMarkdown("- one\n- two *x")).toBe("- one\n- two *x*")
  })

  it("closes an open fence, so an answer block is never shown as raw text", () => {
    expect(settleMarkdown("```steps\nOpen Borrow")).toBe("```steps\nOpen Borrow\n```")
  })
})

describe("the reasoning summary", () => {
  it("is read from the saved message parts, only when the model wrote one", () => {
    expect(reasoningFromParts([{ type: "text", text: "Hi" }])).toBeNull()
    expect(reasoningFromParts([{ type: "reasoning", text: "  " }])).toBeNull()
    expect(reasoningFromParts([{ type: "reasoning", text: "**Checking** the rates", state: "done" }, { type: "text", text: "GHO" }], 6200)).toEqual({
      text: "**Checking** the rates",
      thinking: false,
      ms: 6200,
    })
    expect(reasoningFromParts([{ type: "reasoning", text: "Reading", state: "streaming" }])?.thinking).toBe(true)
    const t = (key: string) => key
    expect(thoughtLabel(t, 6200)).toBe("Thought for 6 s")
    expect(thoughtLabel(t, 200)).toBe("Thought for 1 s")
    expect(thoughtLabel(t, undefined)).toBe("Thought for a few seconds")
  })

  it("folds into one row that opens to the summary", () => {
    render(<AskAIReasoningRow reasoning={{ text: "Compared **GHO** and USDC.", thinking: false, ms: 6000 }} streaming={false} />)
    const row = screen.getByRole("button", { name: "Thought for 6 s" })
    expect(row).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("ask-ai-reasoning-text")).toBeEmptyDOMElement()
    fireEvent.click(row)
    expect(row).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("ask-ai-reasoning-text")).toHaveTextContent("Compared GHO and USDC.")
  })
})

describe("the plan checklist", () => {
  const plan = [{ tool: "read_portfolio", done: true }, { tool: "read_position_risk" }, { tool: "propose_action" }]

  it("ticks steps off as the tool calls finish, and marks the ones left out once the answer ends", () => {
    const calls = [{ id: "1", name: "read_position_risk", state: "running" as const }]
    expect(planStepsFrom(plan, calls, false).map((step) => step.state)).toEqual(["done", "running", "pending"])
    const finished = [{ id: "1", name: "read_position_risk", state: "done" as const }]
    expect(planStepsFrom(plan, finished, true).map((step) => step.state)).toEqual(["done", "done", "skipped"])
    expect(planStepsFrom([{ tool: "unknown_tool" }], [], false)).toEqual([])
  })

  it("lists every step with its count, open while it runs", () => {
    render(<AskAIPlanChecklist steps={planStepsFrom(plan, [], false)} streaming />)
    const toggle = screen.getByRole("button", { name: /Plan/ })
    expect(toggle).toHaveTextContent("1/3")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("ask-ai-plan")).toHaveTextContent("Read your positionsCheck your health factorPrepare the action")
  })

  it("goes on the answer being written, before the words", () => {
    const messages = [
      { id: "q1", role: "user", content: [{ type: "text", text: "Can I borrow more?" }], attachments: [], createdAt: new Date() },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "Let" }], status: { type: "running" }, createdAt: new Date() },
    ] as unknown as ThreadMessage[]
    const shown = withRunningPlan(messages, "q1", plan)
    const content = shown[1]!.content
    expect(content[0]).toMatchObject({ type: "data", name: "plan" })
    expect(content[1]).toMatchObject({ type: "text", text: "Let" })
    expect(withRunningPlan(messages, "q1", undefined)).toBe(messages)
    expect(withRunningPlan(messages, "other", plan)).toBe(messages)
  })
})
