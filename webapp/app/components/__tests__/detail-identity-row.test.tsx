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

const chipTexts = () => screen.getAllByTestId("identity-fact-chip").map((chip) => chip.textContent)

describe("detail identity row (C13)", () => {
  it("shows a pool's network, venue, fee tier and short address as chips, like Uniswap's pool page", () => {
    network.mode = "ethereum-sepolia"
    render(<HeroContractLine chainLabel="Ethereum" meta={["Uniswap v3", "0.05%"]} contract={contract} />)
    const networkChip = screen.getByTestId("identity-network-chip")
    expect(networkChip).toHaveTextContent("Sepolia")
    expect(networkChip.querySelector("img")).toHaveAttribute("src", "/asset-icons/w64/eth.webp")
    expect(chipTexts()).toEqual(["Uniswap v3", "0.05%"])
    expect(screen.getByTestId("identity-address-chip")).toHaveTextContent("0x1640...3adf")
  })

  it("names the Sandbox and Anvil networks, with the market's own chain icon", () => {
    render(<HeroContractLine chainLabel="Base" meta={["Aerodrome Slipstream", "0.05%"]} contract={null} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Sandbox")
    expect(screen.getByTestId("identity-network-chip").querySelector("img")).toHaveAttribute("src", "/asset-icons/w64/base.webp")
    cleanup()
    network.mode = "anvil"
    render(<HeroContractLine chainLabel="Ethereum" venueLabel="Uniswap v3 Stable" contract={null} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Anvil")
  })

  it("shows a Lend or Borrow asset's Spoke as one chip, with no old 'Asset on' lead-in or network badge", () => {
    const { container } = render(<HeroContractLine chainLabel="Ethereum" venueLabel="Uniswap v3 Stable" contract={contract} />)
    expect(chipTexts()).toEqual(["Uniswap v3 Stable"])
    expect(container).not.toHaveTextContent("Asset on")
    expect(container.textContent).not.toMatch(/SANDBOX/)
  })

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

  it("shows a Sandbox market's simulated address with its copy button and no explorer link", () => {
    const simulated = { address: "0xF3B9317EF3B9317EF3B9317EF3B9317EF3B9317E", explorerHref: null }
    render(<HeroContractLine chainLabel="Base" meta={["Aerodrome", "Stable"]} contract={simulated} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Sandbox")
    expect(screen.getByTestId("identity-address-chip")).toHaveTextContent("0xF3B9...317E")
    expect(screen.getByRole("button", { name: `Copy address ${simulated.address}` })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "View on explorer" })).toBeNull()
  })

  it("keeps every chip and the row one chip tall", () => {
    const { container } = render(<HeroContractLine chainLabel="Ethereum" meta={["Uniswap v4", "0.30%"]} contract={contract} />)
    const row = container.firstElementChild!
    expect(row.className).toMatch(/\bmin-h-6\b/)
    expect(row.className).toMatch(/\bflex-wrap\b/)
    for (const chip of Array.from(row.children)) expect(chip.className).toMatch(/\bh-6\b/)
  })
})
