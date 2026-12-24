import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const network = vi.hoisted(() => ({ mode: "sandbox" as string | null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => network.mode,
}))

import { HeroContractLine } from "@/app/components/hero-contract-line"
import { shortAddress } from "@/app/lib/short-address"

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
    expect(networkChip.querySelector("img")).toHaveAttribute("src", "/asset-icons/w128/eth.webp?v=5")
    // C21 / Josue, 23 Dec 2026: beside a venue it would push the address onto a second line on a phone, so it is hidden
    // there; desktop keeps it.
    expect(networkChip.className.split(" ")).toContain("max-sm:hidden")
    expect(chipTexts()).toEqual(["Uniswap v3", "0.05%"])
    expect(screen.getByTestId("identity-address-chip")).toHaveTextContent(shortAddress(contract.address))
  })

  // Josue, 23 Dec 2026: "no tag on mobile, tags on desktop": hidden on a phone even beside the address alone (the Lend
  // and Borrow asset pages), shown from sm.
  it("hides the network chip on a phone when the address is the only other chip, and shows it from sm", () => {
    network.mode = "ethereum-sepolia"
    render(<HeroContractLine chainLabel="Ethereum" contract={contract} />)
    const classes = screen.getByTestId("identity-network-chip").className.split(" ")
    expect(classes).toContain("max-sm:hidden")
    expect(classes.filter((name) => /(^|:)hidden$/.test(name))).toEqual(["max-sm:hidden"])
  })

  it("hides it on a phone beside the Loop title's phone tag", () => {
    network.mode = "ethereum-sepolia"
    render(<HeroContractLine chainLabel="Ethereum" contract={contract} lead={<span>Borrow GHO</span>} />)
    expect(screen.getByTestId("identity-network-chip").className.split(" ")).toContain("max-sm:hidden")
  })

  // UX19 (Josue, 5 Dec): Sandbox, Anvil and Sepolia all run Ethereum, so their chip wears the real Ethereum token.
  it("names the Sandbox and Anvil networks, with the Ethereum token's icon", () => {
    render(<HeroContractLine chainLabel="Base" meta={["Aerodrome Slipstream", "0.05%"]} contract={null} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Sandbox")
    expect(screen.getByTestId("identity-network-chip").querySelector("img")).toHaveAttribute("src", "/asset-icons/w128/eth.webp?v=5")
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
    render(<HeroContractLine chainLabel="Base" meta={["Aerodrome Slipstream", "0.05%"]} contract={simulated} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Sandbox")
    expect(screen.getByTestId("identity-address-chip")).toHaveTextContent(shortAddress(simulated.address))
    expect(screen.getByRole("button", { name: `Copy address ${simulated.address}` })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "View on explorer" })).toBeNull()
  })

  it("gives the network and venue chips their own colour and logo, and keeps the fee tier and address neutral", () => {
    render(<HeroContractLine chainLabel="Ethereum" meta={["Uniswap v3 Stable", "0.05%"]} contract={contract} />)
    const networkChip = screen.getByTestId("identity-network-chip")
    expect(networkChip).toHaveAttribute("data-tone", "sandbox")
    expect(networkChip.style.getPropertyValue("--identity-tint")).toBe("rgba(1, 170, 208, 0.1)")
    const [venue, fee] = screen.getAllByTestId("identity-fact-chip")
    expect(venue).toHaveAttribute("data-tone", "uniswap")
    expect(venue!.querySelector("img")).toHaveAttribute("src", "/asset-icons/w128/uni.webp?v=5")
    // The logo stands for "Uniswap": the chip writes the rest, and a screen reader still hears the whole name.
    expect(venue!.lastElementChild).toHaveTextContent(/^v3 Stable$/)
    expect(venue).toHaveTextContent("Uniswap v3 Stable")
    for (const chip of [networkChip, venue!]) {
      expect(chip.className).toContain("bg-[color:var(--identity-tint)]")
      expect(chip.className).toContain("dark:bg-[color:var(--identity-tint-dark)]")
      expect(chip.className).toContain("text-[color:var(--identity-text)]")
      expect(chip.className).toContain("dark:text-[color:var(--identity-text-dark)]")
    }
    for (const chip of [fee!, screen.getByTestId("identity-address-chip")]) {
      expect(chip.className).toMatch(/\bbg-surface-inset\b/)
      expect(chip.className).toMatch(/\btext-foreground\b/)
      expect(chip.className).not.toMatch(/\btext-muted-foreground\b/)
    }
    expect(screen.getByRole("button", { name: `Copy address ${ADDRESS}` })).toBeInTheDocument()
  })

  it("colours the network chip by the chain mode, or by the market's chain with network modes off", () => {
    network.mode = "ethereum-sepolia"
    render(<HeroContractLine chainLabel="Ethereum" venueLabel="Avana Earn" contract={null} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveAttribute("data-tone", "ethereum")
    expect(screen.getByTestId("identity-fact-chip")).toHaveAttribute("data-tone", "avana")
    cleanup()
    network.mode = null
    render(<HeroContractLine chainLabel="Base" meta={["Aerodrome Slipstream"]} contract={null} />)
    expect(screen.getByTestId("identity-network-chip")).toHaveAttribute("data-tone", "base")
    expect(screen.getByTestId("identity-network-chip")).toHaveTextContent("Base")
    expect(screen.getByTestId("identity-fact-chip")).toHaveAttribute("data-tone", "aerodrome")
  })

  it("keeps every chip and the row one chip tall", () => {
    const { container } = render(<HeroContractLine chainLabel="Ethereum" meta={["Uniswap v4", "0.30%"]} contract={contract} />)
    const row = container.firstElementChild!
    expect(row.className).toMatch(/\bmin-h-6\b/)
    expect(row.className).toMatch(/\bflex-wrap\b/)
    for (const chip of Array.from(row.children)) expect(chip.className).toMatch(/\bh-6\b/)
  })
})
