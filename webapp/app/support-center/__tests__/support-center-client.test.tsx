import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { Suspense, type ChangeEvent, type ReactNode } from "react"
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

const never = new Promise<never>(() => {})
function Hide({ hidden }: { hidden: boolean }) {
  if (hidden) throw never
  return null
}
/** A page kept mounted while another shows: the boundary hides it and runs its layout cleanups, keeping its state. */
function KeptPage({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Hide hidden={hidden} />
      {children}
    </Suspense>
  )
}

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
  it("lists each category's topics and shows the chosen topic's articles", () => {
    render(<SupportCenterClient />)
    expect(screen.getByRole("heading", { name: "How can we help?" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Topic")).toBeNull()

    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "health-liquidation" } })
    const topics = within(screen.getByLabelText("Topic"))
      .getAllByRole("option")
      .map((option) => option.textContent)
    expect(topics).toEqual(["Select...", "What is the health factor?", "When can liquidation happen?"])

    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "health-factor" } })
    expect(screen.getByText("Recommended articles")).toBeInTheDocument()
    expect(screen.getByText("How to read health")).toBeInTheDocument()
    expect(screen.getByText("What it means for users")).toBeInTheDocument()
  })

  it("shows Back only past step 1, keeps a question's own mark and leaves the page its natural height", () => {
    const { container } = render(<SupportCenterClient />)
    expect(container.querySelector("main")?.className).not.toMatch(/min-h-/)
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "health-liquidation" } })
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull()
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "health-factor" } })
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByText(/Tell us more about/).textContent).toBe("Tell us more about: What is the health factor?")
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

  it("starts the next request empty once a drafted one is sent", async () => {
    openAt(`?message=${encodeURIComponent(DRAFT)}`)
    render(<SupportCenterClient />)
    chooseWhatIsAvana()
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByRole("status")

    fireEvent.click(screen.getByRole("button", { name: "Submit another request" }))
    chooseWhatIsAvana()
    expect(screen.getByLabelText("Describe the issue")).toHaveValue("")
  })

  it("leaves the sent confirmation behind when the page is hidden, so the next visit opens a new request", async () => {
    openAt(`?message=${encodeURIComponent(DRAFT)}`)
    const page = (hidden: boolean) => (
      <KeptPage hidden={hidden}>
        <SupportCenterClient />
      </KeptPage>
    )
    const view = render(page(false))
    chooseWhatIsAvana()
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByRole("status")

    view.rerender(page(true))
    view.rerender(page(false))
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.getByLabelText("Category")).toHaveValue("")
  })
})
