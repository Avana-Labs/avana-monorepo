import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { avanaActionRouterAbi, aaveV4SpokeAbi } from "@avana/protocol/abis"
import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  toFunctionSelector,
  TransactionNotFoundError,
  type AbiFunction,
  type Address,
  type Hex,
} from "viem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RECEIPT_TIMEOUT_MS } from "@/app/lib/transactions/use-chain-receipt"
import TransactionPage from "../page"
import { SANDBOX_RECEIPT_TIMEOUT_MS } from "../synthetic-transaction-client"

const HASH = `0x${"ab".repeat(32)}` as Hex
const WALLET: Address = "0x7000000000000000000000000000000000000001"
const ROUTER: Address = "0x1000000000000000000000000000000000000001"
const SPOKE: Address = "0x2000000000000000000000000000000000000001"
const USDC: Address = "0x3000000000000000000000000000000000000001"

const state = vi.hoisted(() => ({
  mode: "sandbox" as string,
  /** services/convex `deployments.explorers`; undefined while it loads. */
  deployments: undefined as { chainId: number; explorerUrl: string | null }[] | undefined,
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
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()
  // The tab's chain: Ethereum Sepolia, or the local chain on Anvil.
  const chainId = () => (state.mode === "sandbox" ? null : state.mode === "anvil" ? 31337 : 11155111)
  return {
    ...actual,
    useActiveChainId: chainId,
    useActiveChainExplorerBase: () => actual.chainExplorerBase(chainId(), state.deployments),
  }
})
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useSwapSessionContext: () => ({ transactionHistory: [] }),
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: null, isSignedIn: false }) }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => state.client }))
vi.mock("@/app/lib/routers/router-addresses", () => ({
  useRouterAddresses: () =>
    [11155111, 31337].map((chainId) => ({ chainId, actionRouter: ROUTER, borrowRouter: ROUTER, permit2: ROUTER })),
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

/** A node holding the deposit; with `known`, it has no such transaction until `known()` says it has. */
function chainClient(options: { minedAt: () => bigint | null; known?: () => boolean }) {
  return {
    getTransaction: vi.fn(async () => {
      if (options.known && !options.known()) throw new TransactionNotFoundError({ hash: HASH })
      return { from: WALLET, to: ROUTER, input: supplySelector, blockNumber: options.minedAt() }
    }),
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

/** A node that never answers. */
function silentClient() {
  const never = () => new Promise<never>(() => {})
  return {
    getTransaction: vi.fn(never),
    getTransactionReceipt: vi.fn(never),
    getBlock: vi.fn(never),
    getBlockNumber: vi.fn(never),
    readContract: vi.fn(never),
  }
}

async function renderPage(hash: string) {
  const page = await TransactionPage({ params: Promise.resolve({ hash }) })
  return render(page)
}

/** The brand button to the transaction on Ethereum Sepolia's Etherscan. */
function expectEtherscanButton() {
  const explorer = screen.getByTestId("receipt-explorer-link")
  expect(explorer).toHaveAttribute("href", `https://sepolia.etherscan.io/tx/${HASH}`)
  expect(explorer).toHaveTextContent("View on Etherscan")
}

beforeEach(() => {
  state.mode = "sandbox"
  state.deployments = undefined
  state.sandboxRow = undefined
  state.client = null
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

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
    expect(screen.getByRole("link", { name: "Back to portfolio" })).toHaveAttribute("href", "/portfolio")
  })

  it("says Not found for a hash the Sandbox engine does not have", async () => {
    state.sandboxRow = null
    await renderPage("sim_unknown")
    expect(screen.getByTestId("action-status-line")).toHaveTextContent("Not found")
    expect(screen.queryByTestId("receipt-explorer-link")).toBeNull()
  })

  it("says No response when the Sandbox engine never answers", async () => {
    vi.useFakeTimers()
    await renderPage("sim_unknown")
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SANDBOX_RECEIPT_TIMEOUT_MS)
    })
    expect(screen.getByTestId("action-status-line")).toHaveTextContent("No response")
  })
})

describe("/transactions/[hash] on a chain", () => {
  it("reads a mined deposit from the RPC and opens it on Etherscan with a brand button", async () => {
    state.mode = "ethereum-sepolia"
    state.deployments = [{ chainId: 11155111, explorerUrl: "https://sepolia.etherscan.io" }]
    state.client = chainClient({ minedAt: () => 100n })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByText("Deposit successful")).toBeInTheDocument())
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
    state.deployments = [{ chainId: 31337, explorerUrl: null }]
    state.client = chainClient({ minedAt: () => 100n })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByText("Deposit successful")).toBeInTheDocument())
    expect(screen.queryByTestId("receipt-explorer-link")).toBeNull()
    expect(screen.getByRole("link", { name: "Back to portfolio" })).toHaveAttribute("href", "/portfolio")
  })

  it("shows a pending transaction as pending and updates live once it is mined", async () => {
    state.mode = "ethereum-sepolia"
    let minedAt: bigint | null = null
    state.client = chainClient({ minedAt: () => minedAt })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByTestId("transaction-receipt")).toHaveAttribute("data-status", "pending"))
    expect(screen.getByText("Waiting for this transaction to be included in a block.")).toBeInTheDocument()
    expect(screen.getByText("Deposit")).toBeInTheDocument()

    minedAt = 100n
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await waitFor(() => expect(screen.getByTestId("transaction-receipt")).toHaveAttribute("data-status", "confirmed"))
    expect(screen.getByText("Deposit successful")).toBeInTheDocument()
  })

  it("links to Etherscan while the receipt loads, before services/convex answers", async () => {
    state.mode = "ethereum-sepolia"
    state.client = silentClient()
    await renderPage(HASH)
    expect(screen.getByTestId("receipt-loading")).toBeInTheDocument()
    expectEtherscanButton()
  })

  it("says No response when the network never answers, and keeps the Etherscan button", async () => {
    vi.useFakeTimers()
    state.mode = "ethereum-sepolia"
    state.client = silentClient()
    await renderPage(HASH)
    expect(screen.getByTestId("receipt-loading")).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_TIMEOUT_MS)
    })
    expect(screen.queryByTestId("receipt-loading")).toBeNull()
    expect(screen.getByTestId("action-status-line")).toHaveTextContent("No response")
    expectEtherscanButton()
  })

  it("says Not found as soon as the network has no such transaction, and shows it once the node has it", async () => {
    state.mode = "ethereum-sepolia"
    let known = false
    state.client = chainClient({ minedAt: () => 100n, known: () => known })
    await renderPage(HASH)

    await waitFor(() => expect(screen.getByTestId("action-status-line")).toHaveTextContent("Not found"))
    expectEtherscanButton()

    known = true
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await waitFor(() => expect(screen.getByText("Deposit successful")).toBeInTheDocument())
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expectEtherscanButton()
  })

  it("says Can't load when the first read fails, and keeps the Etherscan button", async () => {
    state.mode = "ethereum-sepolia"
    state.client = {
      ...chainClient({ minedAt: () => 100n }),
      getTransaction: vi.fn(async () => {
        throw new Error("rate limited")
      }),
    }
    await renderPage(HASH)
    await waitFor(() => expect(screen.getByTestId("action-status-line")).toHaveTextContent("Can't load"))
    expectEtherscanButton()
  })

  it("says Not found for a hash no chain can have, with no explorer button", async () => {
    state.mode = "ethereum-sepolia"
    await renderPage("sim-not-a-chain-hash")
    await waitFor(() => expect(screen.getByTestId("action-status-line")).toHaveTextContent("Not found"))
    expect(screen.queryByTestId("receipt-explorer-link")).toBeNull()
  })
})
