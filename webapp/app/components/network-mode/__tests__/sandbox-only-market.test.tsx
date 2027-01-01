import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { SandboxOnlyMarket } from "../sandbox-only-market"

afterEach(cleanup)

describe("a Sandbox market's address opened on Sepolia", () => {
  it("offers Sepolia's market of the same token where Sepolia lists it", () => {
    render(<SandboxOnlyMarket product="earn" network="Sepolia" twin={{ href: "/earn/sepolia/usdc", symbol: "USDC" }} />)
    expect(screen.queryByText("Oops, this market is only in the Sandbox.")).toBeNull()
    expect(screen.getByRole("link", { name: "Sepolia USDC" })).toHaveAttribute("href", "/earn/sepolia/usdc")
  })

  it("says the market is only in the Sandbox where Sepolia has no such token", () => {
    render(<SandboxOnlyMarket product="earn" network="Sepolia" />)
    expect(screen.getByText("Oops, this market is only in the Sandbox.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sepolia Earn" })).toHaveAttribute("href", "/earn")
  })
})
