import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/loop/markets/eth-usdt--usdt" }))

vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))

import { useEffect } from "react"
import {
  MorphHandoff,
  MorphPart,
  morphKey,
  useArmedMorph,
  useHereMorphTarget,
  useMorphPartName,
  useMorphSource,
} from "@/app/components/morph"

/** Shows the name a title part would carry, so the tests read it without the browser's view transitions. */
function TitleProbe({ partKey, testId, on }: { partKey: string; testId: string; on?: boolean }) {
  const name = useMorphPartName(partKey, "title", on)
  return <span data-testid={testId} data-name={name ?? ""} />
}

function nameOf(testId: string) {
  return screen.getByTestId(testId).dataset.name
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// List <-> detail morph (Josue, 2 Dec 2026): the pressed row flies into the loading shell's hero, the page replaces
// the shell in place, and the page's hero holds the names so going back shrinks it into its row.
describe("detail hero morph handoff", () => {
  it("names the page's hero at once when the page arrives without a loading shell", () => {
    navigation.pathname = "/loop/markets/eth-usdt--usdt"
    const key = morphKey(navigation.pathname)
    render(<TitleProbe partKey={key} testId="hero" />)
    expect(nameOf("hero")).toBe(`morph-title-${key}`)
  })

  it("keeps the hero unnamed while the shell carries the arrival, then hands the names over", () => {
    vi.useFakeTimers()
    navigation.pathname = "/earn/assets/gho"
    const key = morphKey(navigation.pathname)
    render(
      <>
        <MorphHandoff>
          <TitleProbe partKey={key} testId="shell" />
        </MorphHandoff>
        <TitleProbe partKey={key} testId="hero" />
      </>,
    )
    // Named beside the shell, the hero would pair with it when the page replaces it (a second morph).
    expect(nameOf("shell")).toBe(`morph-title-${key}`)
    expect(nameOf("hero")).toBe("")

    act(() => {
      vi.advanceTimersByTime(480)
    })
    expect(nameOf("shell")).toBe("")
    expect(nameOf("hero")).toBe(`morph-title-${key}`)
  })

  it("hands the names to the page's hero when the page replaces the shell", () => {
    navigation.pathname = "/borrow/collateral/weth-usdt"
    const key = morphKey(navigation.pathname)
    const { rerender } = render(
      <MorphHandoff>
        <TitleProbe partKey={key} testId="shell" />
      </MorphHandoff>,
    )
    expect(nameOf("shell")).toBe(`morph-title-${key}`)
    rerender(<TitleProbe partKey={key} testId="hero" />)
    expect(nameOf("hero")).toBe(`morph-title-${key}`)
  })

  it("names a row for another page whenever its owner turns it on", () => {
    navigation.pathname = "/loop"
    const rowKey = morphKey("/loop/markets/eth-usdt--usdt")
    render(
      <>
        <TitleProbe partKey={rowKey} testId="pressed" />
        <TitleProbe partKey={rowKey} testId="other" on={false} />
      </>,
    )
    expect(nameOf("pressed")).toBe(`morph-title-${rowKey}`)
    expect(nameOf("other")).toBe("")
  })
})

function ArmedProbe() {
  const armed = useArmedMorph()
  return <span data-testid="armed" data-key={armed?.key ?? ""} data-title={armed?.title ?? ""} />
}

function HereHero({ title }: { title: string }) {
  useHereMorphTarget({ title, icons: [{ label: "ETH" }, { label: "USDT" }] })
  return null
}

function PressableRow({ href, title }: { href: string; title: string }) {
  const morph = useMorphSource({ href, title, icons: [{ label: "ETH" }] })
  return <button type="button" data-testid="row" {...morph.handlers} />
}

describe("detail hero as the morph target of its own page", () => {
  it("arms the page's own key on a direct visit, so the list opened next has a row to shrink into", () => {
    navigation.pathname = "/loop/markets/direct-visit--gho"
    render(
      <>
        <HereHero title="ETH / USDT · Borrow GHO" />
        <ArmedProbe />
      </>,
    )
    expect(screen.getByTestId("armed").dataset.key).toBe(morphKey("/loop/markets/direct-visit--gho"))
    expect(screen.getByTestId("armed").dataset.title).toBe("ETH / USDT · Borrow GHO")
  })

  it("leaves a pressed row's morph in place", () => {
    navigation.pathname = "/loop"
    const href = "/loop/markets/pressed--usdt"
    const { unmount } = render(<PressableRow href={href} title="Pressed row" />)
    fireEvent.click(screen.getByTestId("row"))
    unmount()

    navigation.pathname = href
    render(
      <>
        <HereHero title="Page title" />
        <ArmedProbe />
      </>,
    )
    expect(screen.getByTestId("armed").dataset.title).toBe("Pressed row")
  })

  // Replaced before the click has run, the piece under the mouse loses it: the first click on a row did nothing.
  it("keeps the pressed piece in place until the row's own click has run", () => {
    navigation.pathname = "/borrow"
    const open = vi.fn()
    function Row() {
      const morph = useMorphSource({ href: "/borrow/collateral/first-click", title: "First click", icons: [] })
      return (
        <button type="button" data-testid="row" {...morph.handlers} onClick={open}>
          <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
            <span data-testid="piece">First click</span>
          </MorphPart>
        </button>
      )
    }
    render(<Row />)
    const piece = screen.getByTestId("piece")
    fireEvent.pointerDown(piece)
    expect(screen.getByTestId("piece")).toBe(piece)
    fireEvent.click(piece)
    expect(open).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("piece")).not.toBe(piece)
  })
})

// UX5: React forgets a ViewTransition's name only when the part carrying it unmounts. Renamed in place, the shell's part
// left its name behind, and the page's hero taking it was reported as a second ViewTransition under one name.
describe("a morph part's name change", () => {
  function MountCounter({ mounts }: { mounts: string[] }) {
    useEffect(() => {
      mounts.push("mount")
    }, [mounts])
    return null
  }

  it("remounts the part when it gives up its name, rather than renaming it in place", () => {
    vi.useFakeTimers()
    navigation.pathname = "/borrow/collateral/uni-v2-wbtc-usdc"
    const key = morphKey(navigation.pathname)
    const mounts: string[] = []
    render(
      <MorphHandoff>
        <MorphPart morphKey={key} part="icon">
          <MountCounter mounts={mounts} />
        </MorphPart>
      </MorphHandoff>,
    )
    expect(mounts).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(480)
    })
    expect(mounts).toHaveLength(2)
  })

  it("keeps the part mounted while its name stays the same", () => {
    navigation.pathname = "/borrow/collateral/uni-v2-wbtc-usdc"
    const key = morphKey(navigation.pathname)
    const mounts: string[] = []
    const part = (
      <MorphPart morphKey={key} part="icon">
        <MountCounter mounts={mounts} />
      </MorphPart>
    )
    const { rerender } = render(part)
    rerender(part)
    expect(mounts).toHaveLength(1)
  })
})
