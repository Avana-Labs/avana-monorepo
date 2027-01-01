import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))

import { ActionFlowHeader } from "../action-flow-header"

afterEach(cleanup)

const step = () => screen.getByTestId("action-flow-step").textContent

// A pick opens the pool's own address: its page replaces the picker's, and the count stays "of 4".
describe("the action flow's step count", () => {
  it("keeps the Select step after a pick opens the pool's page", () => {
    const view = render(<ActionFlowHeader key="picker" stage="select" onClose={() => undefined} />)
    expect(step()).toContain("Step 1 of 4")
    view.rerender(<ActionFlowHeader key="pool" stage="configure" onClose={() => undefined} />)
    expect(step()).toContain("Step 2 of 4")
  })

  it("counts three steps for an action opened on its pool", () => {
    render(<ActionFlowHeader stage="configure" onClose={() => undefined} />)
    expect(step()).toContain("Step 1 of 3")
  })
})
