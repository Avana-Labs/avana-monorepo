import { act, render } from "@testing-library/react"
import { ConvexReactClient } from "convex/react"
import { anyApi } from "convex/server"
import { beforeEach, expect, it, vi } from "vitest"
import { useSharedQuery } from "../shared-client-query"

const shared = vi.hoisted(() => ({ client: null as unknown, reads: 0 }))
vi.mock("../siwe-convex-provider", () => ({ getSiweConvexClient: () => shared.client }))

/** A Convex server behind the real client: counts every query it is asked to run and answers it with a new object. */
class CountingSocket {
  static OPEN = 1
  readyState = 0
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  private ts = 0
  private version = { querySet: 0, identity: 0, ts: "AAAAAAAAAAA=" }

  constructor() {
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }

  send(raw: string) {
    const message = JSON.parse(raw)
    if (message.type !== "ModifyQuerySet") return
    const added = message.modifications.filter((m: { type: string }) => m.type === "Add") as { queryId: number }[]
    shared.reads += added.length
    const ts = Buffer.alloc(8)
    ts.writeUInt32LE(++this.ts)
    const startVersion = this.version
    this.version = { querySet: message.newVersion, identity: 0, ts: ts.toString("base64") }
    const endVersion = this.version
    const modifications = added.map((q) => ({ type: "QueryUpdated", queryId: q.queryId, value: { at: this.ts }, logLines: [], journal: null }))
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "Transition", startVersion, endVersion, modifications }) }), 1)
  }

  close() {}
}

/** Two reads in one component, as the notification bell does: an answer to one must not ask for the other again. */
function Bell() {
  useSharedQuery(anyApi.wallet.notifications.digest, { wallet: "0x1" })
  useSharedQuery(anyApi.askAI.quota, {})
  return null
}

const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))))

beforeEach(() => {
  shared.reads = 0
  shared.client = new ConvexReactClient("https://test.convex.cloud", { webSocketConstructor: CountingSocket as never, unsavedChangesWarning: false })
})

it("asks the server once per read, however often the component renders", async () => {
  const ui = render(<Bell />)
  await wait(300)
  expect(shared.reads).toBe(2)
  for (let i = 0; i < 5; i++) {
    ui.rerender(<Bell />)
    await wait(10)
  }
  expect(shared.reads).toBe(2)
  ui.unmount()
})
