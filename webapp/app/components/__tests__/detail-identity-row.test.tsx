import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const network = vi.hoisted(() => ({ mode: "sandbox" as string | null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => network.mode,
}))

import { HeroContractLine } from "@/app/components/hero-contract-line"

const ADDRESS = "0x1640A7C3d4B3E9b1fB0e7B4f8F3aD2c1E0b93adf"
const contract = { address: ADDRESS, explorerHref: `https://sepolia.etherscan.io/address/${ADDRESS}` }

afterEach(() => {
  cleanup()
  network.mode = "sandbox"
})

describe("detail identity row (C13)", () => {

  it("copies the full address from its chip and links the explorer", async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    render(<HeroContractLine chainLabel="Ethereum" meta={["Uniswap v4", "0.30%"]} contract={contract} />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: `Copy address ${ADDRESS}` }))
    })
    expect(writeText).toHaveBeenCalledWith(ADDRESS)
    expect(screen.getByRole("link", { name: "View on explorer" })).toHaveAttribute("href", contract.explorerHref)
  })
})
