import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { LiveEarnedTodayUsd } from "../live-accrual"

describe("the earned-today line", () => {
  it("reads \"• $0.00\" with no arrow when nothing was earned, as the wallet's 24h line", () => {
    const { container } = render(<LiveEarnedTodayUsd ratePerYearUsd={0} totalUsd={0} />)
    expect(container.textContent).toMatch(/^• \$0\.00$/)
  })
})
