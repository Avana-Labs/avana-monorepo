import { act } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

/** A page that hydrates while its Sandbox reads are still unanswered draws once: it never redraws only for having hydrated. */

vi.mock("../client", () => ({
  getSandboxEngine: () => new Promise(() => {}),
  isLiveReadPath: () => false,
  runSandboxMutation: async () => undefined,
  runSandboxQuery: () => new Promise(() => {}),
  sandboxClient: {},
}))

afterEach(() => {
  document.body.innerHTML = ""
})

describe("a Sandbox read while the page hydrates", () => {
  it("draws the hydrated page once when no answer has come yet", async () => {
    const { useQuery } = await import("../react")
    const { api } = await import("@sandbox/app/lib/sandbox-engine/_generated/api")
    let draws = 0
    function Prices() {
      draws += 1
      const rows = useQuery(api.prices.getPrices, {})
      return <p>{rows === undefined ? "loading" : "ready"}</p>
    }
    const container = document.createElement("div")
    container.innerHTML = renderToString(<Prices />)
    document.body.appendChild(container)
    draws = 0
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <Prices />)
    })
    expect(draws).toBe(1)
    expect(container.textContent).toBe("loading")
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
    act(() => root?.unmount())
  })
})
