import { cleanup, fireEvent, render, screen, waitFor, } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { type ChangeEvent, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SupportUnavailableError } from "@/app/lib/support/submit-support-request"
import { SupportCenterClient } from "../support-center-client"

const submit = vi.hoisted(() => vi.fn())

// The submitter is tested on its own (app/lib/support); here it only records what the form sends.
vi.mock("@/app/lib/support/submit-support-request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/support/submit-support-request")>()),
  submitSupportRequest: submit,
}))

// Radix Select needs pointer and layout APIs jsdom lacks; a native <select> with the same value and items stands in.
vi.mock("@/components/ui/select", async () => {
  const { Children, createElement, isValidElement } = await import("react")
  type ItemProps = { value: string; children?: ReactNode }
  type SlotProps = { id?: string; children?: ReactNode }
  const SelectTrigger = (_props: SlotProps) => null
  const SelectContent = (_props: SlotProps) => null
  const SelectItem = (_props: ItemProps) => null
  const SelectValue = (_props: { placeholder?: string }) => null
  function Select(props: { value: string; onValueChange: (value: string) => void; children?: ReactNode }) {
    let id: string | undefined
    const items: ItemProps[] = []
    Children.forEach(props.children, (child) => {
      if (!isValidElement<SlotProps>(child)) return
      if (child.type === SelectTrigger) id = child.props.id
      if (child.type !== SelectContent) return
      Children.forEach(child.props.children, (item) => {
        if (isValidElement<ItemProps>(item)) items.push(item.props)
      })
    })
    const onChange = (event: ChangeEvent<HTMLSelectElement>) => props.onValueChange(event.target.value)
    return createElement(
      "select",
      { id, value: props.value, onChange },
      createElement("option", { value: "" }, "Select..."),
      ...items.map((item) => createElement("option", { key: item.value, value: item.value }, item.children)),
    )
  }
  return { Select, SelectTrigger, SelectContent, SelectItem, SelectValue }
})

// What the Wallet tab drafts for an LP NFT on a pool Avana does not support yet (dashboard-wallet-tab.tsx).
const DRAFT =
  "Please add support for the WETH/USDC pool on Uniswap V3 (Ethereum), pool address 0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640."

function openAt(search = "") {
  window.history.replaceState(null, "", `/support-center${search}`)
}

function chooseWhatIsAvana() {
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "core-concepts" } })
  fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "what-is-avana" } })
  fireEvent.click(screen.getByRole("button", { name: "Continue" }))
}

beforeEach(() => {
  submit.mockReset()
  submit.mockResolvedValue({ id: "request-1" })
  openAt()
})

afterEach(() => {
  cleanup()
  openAt()
})

describe("Support Center", () => {
  it("links a topic's articles to the docs page they come from, in a new tab", () => {
    render(<SupportCenterClient />)
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "health-liquidation" } })
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "health-factor" } })
    const link = screen.getByRole("link", { name: "How to read health" })
    expect(link).toHaveAttribute("href", "https://avana.cc/developers/architecture/health-factor")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("keeps the articles of a topic the docs do not cover as text", () => {
    render(<SupportCenterClient />)
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "swap-rewards" } })
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "how-rewards-work" } })
    expect(screen.getByText("AVA points")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "AVA points" })).not.toBeInTheDocument()
  })

  it("offers Loop's problems, not only how it works", () => {
    render(<SupportCenterClient />)
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "loop" } })
    const topics = [...(screen.getByLabelText("Topic") as HTMLSelectElement).options].map((option) => option.value)
    expect(topics).toEqual(expect.arrayContaining(["how-loop-works", "loop-pending", "loop-close", "loop-health"]))
  })

  it("gives every category a topic for when something goes wrong", () => {
    render(<SupportCenterClient />)
    for (const [category, topic] of [
      ["earn-umbrella", "cannot-withdraw"],
      ["borrowing-capacity", "transaction-failed"],
      ["health-liquidation", "low-health"],
      ["swap-rewards", "swap-less"],
    ]) {
      fireEvent.change(screen.getByLabelText("Category"), { target: { value: category } })
      const topics = [...(screen.getByLabelText("Topic") as HTMLSelectElement).options].map((option) => option.value)
      expect(topics).toContain(topic)
    }
  })

  it("sends a draft prefilled through ?message= and confirms once the backend has it", async () => {
    openAt(`?message=${encodeURIComponent(DRAFT)}`)
    render(<SupportCenterClient />)
    chooseWhatIsAvana()
    expect(screen.getByLabelText("Describe the issue")).toHaveValue(DRAFT)

    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByRole("status")).toHaveTextContent("Request received")
    expect(screen.getByRole("status")).toHaveTextContent("What is Avana?")
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith({
      category: "core-concepts",
      categoryLabel: "Core Concepts",
      topic: "what-is-avana",
      topicLabel: "What is Avana?",
      message: DRAFT,
    })
  })

  it("sends a typed message once it has 10 characters, trimmed", async () => {
    render(<SupportCenterClient />)
    chooseWhatIsAvana()
    const box = screen.getByLabelText("Describe the issue")
    const send = screen.getByRole("button", { name: "Send" })
    expect(box).toHaveAttribute("maxlength", "5000")
    expect(send).toBeDisabled()

    fireEvent.change(box, { target: { value: "  Too short  " } })
    expect(send).toBeDisabled()
    fireEvent.change(box, { target: { value: "  My Loop will not open on Sepolia.  " } })
    fireEvent.click(send)

    expect(await screen.findByRole("status")).toHaveTextContent("Request received")
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ message: "My Loop will not open on Sepolia." }))
  })

  it("shows plain words and no confirmation when the request is not stored", async () => {
    openAt(`?message=${encodeURIComponent(DRAFT)}`)
    render(<SupportCenterClient />)
    chooseWhatIsAvana()

    submit.mockRejectedValueOnce(
      new ConvexError({ code: "RATE_LIMITED", message: "RATE_LIMITED: more than 100 support requests in the last hour." }),
    )
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many support requests in the last hour. Try again later.",
    )
    expect(screen.queryByRole("status")).toBeNull()

    submit.mockRejectedValueOnce(new SupportUnavailableError())
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Support requests are not set up on this server yet."),
    )

    submit.mockRejectedValueOnce(new Error("[CONVEX M(support:submitSupportRequest)] [Request ID: 1a2b] Server Error"))
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Please try again."))
    expect(screen.getByRole("alert")).not.toHaveTextContent(/CONVEX|Request ID/)
    expect(screen.queryByRole("status")).toBeNull()
    // The draft is still there to send again.
    expect(screen.getByLabelText("Describe the issue")).toHaveValue(DRAFT)
  })
})
