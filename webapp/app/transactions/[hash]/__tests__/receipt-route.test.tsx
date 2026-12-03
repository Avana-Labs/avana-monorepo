import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { avanaActionRouterAbi, aaveV4SpokeAbi } from "@avana/protocol/abis"
import { encodeAbiParameters, encodeEventTopics, erc20Abi, toFunctionSelector, type AbiFunction, type Address, type Hex } from "viem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TransactionPage from "../page"

const HASH = `0x${"ab".repeat(32)}` as Hex
const WALLET: Address = "0x7000000000000000000000000000000000000001"
const ROUTER: Address = "0x1000000000000000000000000000000000000001"
const SPOKE: Address = "0x2000000000000000000000000000000000000001"
const USDC: Address = "0x3000000000000000000000000000000000000001"

const state = vi.hoisted(() => ({
  mode: "sandbox" as string,
  explorerBase: null as string | null,
  sandboxRow: undefined as unknown,
  client: null as unknown,
}))

vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => state.mode,
  useIsSandbox: () => state.mode === "sandbox",
}))
vi.mock("convex/react", () => ({
  // The Sandbox engine answers the stored receipt; nothing else reads Convex once the explorer hook is stubbed.
  useQuery: (_ref: unknown, args: unknown) => (args === "skip" ? undefined : state.sandboxRow),
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
}))
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()),
  useActiveChainExplorerBase: () => state.explorerBase,
  useActiveChainId: () => (state.mode === "sandbox" ? null : 11155111),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useSwapSessionContext: () => ({ transactionHistory: [] }),
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: null, isSignedIn: false }) }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => state.client }))
vi.mock("@/app/lib/routers/router-addresses", () => ({
  useRouterAddresses: () => [{ chainId: 11155111, actionRouter: ROUTER, borrowRouter: ROUTER, permit2: ROUTER }],
}))
vi.mock("@/app/lib/prices/token-prices-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/prices/token-prices-context")>()),
  useCanonicalPriceFor: () => (symbol: string) => ({ USDC: 1, ETH: 3_000 })[symbol.toUpperCase()],
}))

const supplySelector = toFunctionSelector(
  avanaActionRouterAbi.find((item) => item.type === "function" && item.name === "supply") as AbiFunction,
)

/** A mined Lend deposit of 1,000 USDC: the router's pull and the Spoke's `Supply`. */
function depositLogs() {
  const transfer = {
    address: USDC,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: WALLET, to: ROUTER } }),
    data: encodeAbiParameters([{ type: "uint256" }], [1_000_000_000n]),
  }
  const supply = {
    address: SPOKE,
    topics: encodeEventTopics({ abi: aaveV4SpokeAbi, eventName: "Supply", args: { reserveId: 3n, caller: ROUTER, user: WALLET } }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [990n, 1_000_000_000n]),
  }
  return [transfer, supply]
}

function chainClient(options: { minedAt: () => bigint | null }) {
  return {
    getTransaction: vi.fn(async () => ({ from: WALLET, to: ROUTER, input: supplySelector, blockNumber: options.minedAt() })),
    getTransactionReceipt: vi.fn(async () => ({
      status: "success",
      blockNumber: 100n,
      gasUsed: 150_000n,
      effectiveGasPrice: 2_000_000_000n,
      logs: depositLogs(),
    })),
    getBlock: vi.fn(async () => ({ timestamp: 1_700_000_000n })),
    getBlockNumber: vi.fn(async () => 105n),
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => (functionName === "symbol" ? "USDC" : 6)),
  }
}

async function renderPage(hash: string) {
  const page = await TransactionPage({ params: Promise.resolve({ hash }) })
  return render(page)
}

beforeEach(() => {
  state.mode = "sandbox"
  state.explorerBase = null
  state.sandboxRow = undefined
  state.client = null
})
afterEach(() => cleanup())

describe("/transactions/[hash] in Sandbox", () => {
  it("renders the Sandbox engine's stored receipt, with no explorer button", async () => {
    state.sandboxRow = {
      at: 1_700_000_000_000,
      syntheticTxHash: "sim_lend_abc",
      amountUsd: 1_000,
      product: "lend",
      kind: "deposit",
      marketSlug: "usdc",
    }
    await renderPage("sim_lend_abc")
    expect(screen.getByText("Deposit USDC")).toBeInTheDocument()
    expect(screen.queryByTestId("receipt-explorer-link")).toBeNull()
    expect(screen.getByRole("link", { name: "Back to dashboard" })).toHaveAttribute("href", "/dashboard")
  })
})

describe("/transactions/[hash] on a chain", () => {
  it("reads a mined deposit from the RPC and opens it on Etherscan with a brand button", async () => {
    state.mode = "ethereum-sepolia"
    state.explorerBase = "https://sepolia.etherscan.io"
    state.client = chainClient({ minedAt: () => 100n })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByText("Deposit USDC")).toBeInTheDocument())
    const receipt = screen.getByTestId("transaction-receipt")
    expect(receipt).toHaveAttribute("data-status", "confirmed")
    expect(receipt).toHaveTextContent("1,000 USDC")
    expect(receipt).toHaveTextContent("$1,000.00")
    expect(screen.getByTestId("metric-confirmations")).toHaveTextContent("6")
    expect(screen.getByTestId("metric-from")).toHaveTextContent("0x7000…0001")
    expect(screen.getByTestId("metric-gas-used")).toHaveTextContent("150,000")
    expect(screen.getByTestId("metric-network-fee")).toHaveTextContent("0.0003 ETH")

    const explorer = screen.getByTestId("receipt-explorer-link")
    expect(explorer).toHaveAttribute("href", `https://sepolia.etherscan.io/tx/${HASH}`)
    expect(explorer).toHaveAttribute("target", "_blank")
    expect(explorer).toHaveTextContent("View on Etherscan")
    expect(explorer.className).toMatch(/\bbg-brand\b/)
    expect(explorer.className).toMatch(/\btext-brand-foreground\b/)
  })

  it("hides the explorer button on Anvil and still shows the receipt", async () => {
    state.mode = "anvil"
    state.explorerBase = null
    state.client = chainClient({ minedAt: () => 100n })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByText("Deposit USDC")).toBeInTheDocument())
    expect(screen.queryByTestId("receipt-explorer-link")).toBeNull()
    expect(screen.getByRole("link", { name: "Back to dashboard" })).toHaveAttribute("href", "/dashboard")
  })

  it("shows a pending transaction as pending and updates live once it is mined", async () => {
    state.mode = "ethereum-sepolia"
    let minedAt: bigint | null = null
    state.client = chainClient({ minedAt: () => minedAt })
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByTestId("transaction-receipt")).toHaveAttribute("data-status", "pending"))
    expect(screen.getByText("Waiting for this transaction to be included in a block.")).toBeInTheDocument()
    expect(screen.getByText("Deposit")).toBeInTheDocument()

    minedAt = 100n
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await waitFor(() => expect(screen.getByTestId("transaction-receipt")).toHaveAttribute("data-status", "confirmed"))
    expect(screen.getByText("Deposit USDC")).toBeInTheDocument()
  })

  it("says so when the network does not know the hash", async () => {
    state.mode = "ethereum-sepolia"
    await renderPage("sim-not-a-chain-hash")
    await waitFor(() =>
      expect(screen.getByText("We couldn't find this transaction on this network.")).toBeInTheDocument(),
    )
  })
})
