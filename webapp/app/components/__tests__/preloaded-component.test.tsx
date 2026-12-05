import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const idle = vi.hoisted(() => ({ run: null as null | (() => void) }))
vi.mock("@/app/components/deferred-render", () => ({
  whenPageIdle: (run: () => void) => {
    idle.run = run
    return () => {}
  },
}))

import { preloadedComponent } from "@/app/components/preloaded-component"

afterEach(cleanup)

function Form({ name }: { name: string }) {
  return <p>{name} form</p>
}

describe("preloadedComponent", () => {
  it("downloads once the page is idle, then mounts the component in its first frame with no stand-in", async () => {
    const load = vi.fn(async () => Form)
    const Tab = preloadedComponent(load, () => <p>stand-in</p>)
    expect(load).not.toHaveBeenCalled()

    await act(async () => {
      idle.run?.()
    })
    expect(load).toHaveBeenCalledTimes(1)

    // A tab switch after the download: the form, synchronously, never the stand-in.
    render(<Tab name="Swap" />)
    expect(screen.getByText("Swap form")).toBeInTheDocument()
    expect(screen.queryByText("stand-in")).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("shows the stand-in when opened before the download, then the component once it lands", async () => {
    let resolve: (component: typeof Form) => void = () => {}
    const Tab = preloadedComponent(
      () => new Promise<typeof Form>((done) => (resolve = done)),
      ({ name }) => <p>{name} stand-in</p>,
    )
    render(<Tab name="Loop" />)
    expect(screen.getByText("Loop stand-in")).toBeInTheDocument()
    await act(async () => resolve(Form))
    expect(screen.getByText("Loop form")).toBeInTheDocument()
  })

  it("tries the download again on the next mount after a failure", async () => {
    const load = vi.fn<() => Promise<typeof Form>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(Form)
    const Tab = preloadedComponent(load, () => <p>stand-in</p>)
    const first = render(<Tab name="Close" />)
    await act(async () => {})
    expect(screen.getByText("stand-in")).toBeInTheDocument()
    first.unmount()

    render(<Tab name="Close" />)
    await act(async () => {})
    expect(screen.getByText("Close form")).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
