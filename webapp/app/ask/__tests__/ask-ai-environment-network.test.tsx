import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// The Environment's last row names where the positions are read: "Sandbox engine" in Sandbox, "Ethereum Sepolia" on
// the testnet (Josue, 23 Dec; it read "Wallet").
const mode = vi.hoisted(() => ({ sandbox: true }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => mode.sandbox,
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { AskAIPositionContent } from "../components/ask-ai-side-panel"

afterEach(() => {
  cleanup()
  mode.sandbox = true
})

const lastSource = () => screen.getAllByTestId("ask-ai-connector").at(-1)?.textContent

describe("Ask AI Environment", () => {
  it("names the Sandbox engine in Sandbox", () => {
    render(<AskAIPositionContent />)
    expect(lastSource()).toBe("Sandbox engineYour positions")
  })

  it("names Ethereum Sepolia on the testnet, not Wallet", () => {
    mode.sandbox = false
    render(<AskAIPositionContent />)
    expect(lastSource()).toBe("Ethereum SepoliaYour positions")
    expect(screen.queryByText("Wallet")).toBeNull()
  })
})
