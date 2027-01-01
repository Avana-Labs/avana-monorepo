import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIMarkdown, isChartFence } from "../components/ask-ai-markdown"

afterEach(cleanup)

const PIE = '```mermaid\npie showData\n  title Portfolio by category\n  "Earn" : 600\n  "Borrow" : 300\n```'
const RADAR = "```mermaid\nradar-beta\n  axis a[\"APY\"], b[\"Utilization\"]\n```"
const VEGA = '```json\n{ "$schema": "https://vega.github.io/schema/vega-lite/v5.json", "mark": { "type": "point" }, "data": { "values": [] } }\n```'

// A pie, radar or scatter asked for by name came out as its raw code, a vega-lite spec 1,084 px tall.
describe("a chart the reply writes as code", () => {
  it("is told from real code", () => {
    expect(isChartFence("mermaid", 'pie showData\n"A" : 1')).toBe(true)
    expect(isChartFence("mermaid", "radar-beta\naxis a")).toBe(true)
    expect(isChartFence("vega-lite", '{"mark":"circle"}')).toBe(true)
    expect(isChartFence("json", '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json","mark":"arc"}')).toBe(true)
    expect(isChartFence("json", '{"a": 1}')).toBe(false)
    expect(isChartFence("ts", "const a = 1")).toBe(false)
    expect(isChartFence(undefined, "plain")).toBe(false)
  })

  // "Show a bar chart of the Earn APYs" came back as bars drawn in block characters above the app's own bar chart.
  it("counts bars drawn in text as a chart, never a table or a lone bar in real code", () => {
    const bars = "GHO   [earn/sandbox/gho]   ████████████  5.05%\nUSDC  [earn/sandbox/usdc]  ██████████    4.52%\nARB   [earn/sandbox/arb]   ███████       3.44%"
    expect(isChartFence(undefined, bars)).toBe(true)
    expect(isChartFence("text", bars)).toBe(true)
    expect(isChartFence("ts", 'const bar = "██"\nconst a = 1\nconst b = 2')).toBe(false)
    const { container } = render(<AskAIMarkdown text={`Here it is.\n\n\`\`\`\n${bars}\n\`\`\``} />)
    expect(container.querySelectorAll("pre")).toHaveLength(0)
    expect(container.textContent).not.toContain("█")
  })

  it("is never shown as code, and adds no line of its own; real code still shows", () => {
    const { container } = render(<AskAIMarkdown text={`Here it is.\n\n${PIE}\n\n${RADAR}\n\n${VEGA}\n\n\`\`\`ts\nconst a = 1\n\`\`\``} />)
    expect(container.querySelectorAll("pre")).toHaveLength(1)
    expect(container.textContent).not.toContain("$schema")
    expect(container.textContent).not.toContain("showData")
    expect(screen.getByText("Here it is.")).toBeInTheDocument()
    expect(container.querySelector("pre")).toHaveTextContent("const a = 1")
    expect(container.querySelectorAll("p")).toHaveLength(1)
  })
})

// A table asked for came as a list, its figures on a line under each name.
describe("a table the reply writes", () => {
  it("is a table, its figures in their own columns", () => {
    render(<AskAIMarkdown text={"| Market | APY | Deposits |\n| --- | --- | --- |\n| GHO | 4.06% | $68.06M |\n| USDC | 3.63% | $47.82M |"} />)
    const table = screen.getByRole("table")
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Market", "APY", "Deposits"])
    expect(screen.getAllByTestId("ask-ai-table-row")).toHaveLength(2)
    expect(table).toHaveTextContent("GHO4.06%$68.06M")
  })

  it("is a table whose cells wrap when they hold words", () => {
    render(
      <AskAIMarkdown
        text={"| Step | What happens |\n| --- | --- |\n| Deposit | Your GHO goes into the Earn market and starts earning at once, paid every block |\n| Withdraw | You take it back whenever the market has the room |"}
      />,
    )
    expect(screen.getByTestId("ask-ai-text-table")).toBeInTheDocument()
    expect(screen.getAllByRole("cell")).toHaveLength(4)
  })
})

// Arabic was drawn left to right: the input, the bubble, the paragraphs and the steps.
describe("an answer's direction", () => {
  it("comes from each block's own words", () => {
    const { container } = render(<AskAIMarkdown text={"مرحبا بك في Avana\n\n- أول\n- ثاني\n\n```steps\nافتح السوق\nأودع\n```"} />)
    expect(container.querySelector(".aui-md")).toHaveAttribute("dir", "auto")
    expect(container.querySelector("p")).toHaveAttribute("dir", "auto")
    expect(container.querySelector("ul")).toHaveAttribute("dir", "auto")
    expect(container.querySelector("li")).toHaveAttribute("dir", "auto")
    expect(screen.getByTestId("ask-ai-steps")).toHaveAttribute("dir", "auto")
  })
})
