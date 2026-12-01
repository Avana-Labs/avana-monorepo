import { render, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { PendingTransactions } from "../pending-transactions"

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn() }))

vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isAuthenticated: true }), useQuery }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

const walletId = "0x0000000000000000000000000000000000000001"

it("confirms a mined transaction before it is indexed and removes its row after indexing", () => {
  const transaction = { chainId: 31337, txHash: `0x${"1".repeat(64)}`, kind: "withdraw" }
  useQuery.mockReturnValue([{ ...transaction, status: "pending" }])
  const { rerender } = render(<PendingTransactions walletId={walletId} />)
  const list = () => within(screen.getByRole("list", { name: "Transactions" }))
  expect(list().getByText("Pending")).toBeInTheDocument()

  useQuery.mockReturnValue([{ ...transaction, status: "included" }])
  rerender(<PendingTransactions walletId={walletId} />)
  expect(list().getByText("Confirmed")).toBeInTheDocument()
  expect(list().queryByText("Pending")).not.toBeInTheDocument()

  useQuery.mockReturnValue([{ ...transaction, status: "indexed" }])
  rerender(<PendingTransactions walletId={walletId} />)
  expect(screen.queryByRole("list", { name: "Transactions" })).not.toBeInTheDocument()
})

it("shows only in-flight transactions: finished approvals, reverted and dropped transactions leave the list", () => {
  useQuery.mockReturnValue([
    { chainId: 31337, txHash: `0x${"2".repeat(64)}`, kind: "approve", status: "confirmed" },
    { chainId: 31337, txHash: `0x${"5".repeat(64)}`, kind: "approve", status: "indexed" },
    { chainId: 31337, txHash: `0x${"3".repeat(64)}`, kind: "withdraw", status: "failed" },
    { chainId: 31337, txHash: `0x${"4".repeat(64)}`, kind: "withdraw", status: "dropped" },
    { chainId: 31337, txHash: `0x${"6".repeat(64)}`, kind: "approve", status: "pending" },
  ])
  render(<PendingTransactions walletId={walletId} />)
  const rows = screen.getAllByRole("listitem")
  expect(rows).toHaveLength(1)
  expect(within(rows[0]).getByText("Pending")).toBeInTheDocument()
})

it("renders nothing once every transaction has finished", () => {
  useQuery.mockReturnValue([{ chainId: 31337, txHash: `0x${"2".repeat(64)}`, kind: "approve", status: "confirmed" }])
  const { container } = render(<PendingTransactions walletId={walletId} />)
  expect(container).toBeEmptyDOMElement()
})
