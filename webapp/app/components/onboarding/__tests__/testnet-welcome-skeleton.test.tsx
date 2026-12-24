import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { TestnetWelcome, TestnetWelcomeSkeleton } from "../testnet-welcome"

afterEach(cleanup)

/** The intro's boxes, top to bottom: the rail, then the headline, the grant rows and the button. */
function boxes(page: Element) {
  const rail = page.children[0]!
  const body = page.querySelector("h1") ? page.children[1]! : page
  const items = Array.from(body === page ? page.children : body.children).filter((el) => el !== rail)
  const [title, subtitle, list, button] = items
  return {
    page: page.className,
    rail: rail.className,
    title: title!.className,
    subtitle: subtitle!.className,
    list: list!.className,
    rows: Array.from(list!.children).map((row) => [
      row.className,
      row.children[0]!.className.replace("invisible", "").trim(),
      row.children[1]!.className.replace("text-foreground", "").trim(),
      row.children[1]!.textContent,
    ]),
    button: [button!.className.includes("min-h-12"), button!.className.includes("rounded-full"), button!.textContent],
  }
}

// T1 (3 Dec 2026), kept for the wide onboarding (8 Dec): the skeleton draws the intro's own rail, headline, rows
// and button at their boxes, with the words laid out but not shown, so nothing moves when the intro replaces it.
describe("testnet welcome skeleton", () => {
  it("draws the intro's rail, headline, rows and button at the intro's own boxes", () => {
    const intro = boxes(render(<TestnetWelcome mode="ethereum-sepolia" onEnter={() => {}} />).getByTestId("testnet-welcome"))
    cleanup()
    const shell = boxes(render(<TestnetWelcomeSkeleton />).getByTestId("testnet-welcome-skeleton"))

    expect(shell.page).toBe(intro.page)
    expect(shell.rail).toBe(intro.rail)
    expect(shell.title).toBe(intro.title)
    expect(shell.subtitle).toBe(intro.subtitle)
    expect(shell.list).toBe(intro.list)
    expect(shell.rows).toEqual(intro.rows)
    expect(intro.button).toEqual([true, true, "Enter the testnet"])
    expect(shell.button).toEqual([true, true, "Enter the testnet"])
  })

  it("never shows the welcome's words, only their boxes", () => {
    const skeleton = render(<TestnetWelcomeSkeleton />).getByTestId("testnet-welcome-skeleton")
    expect(skeleton.querySelector("h1")).toBeNull()
    for (const text of Array.from(skeleton.querySelectorAll(".skeleton-shimmer"))) {
      expect(text.getAttribute("aria-hidden") ?? text.closest("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("true")
    }
    for (const words of Array.from(skeleton.querySelectorAll("span.skeleton-shimmer"))) {
      if (words.textContent) expect(words.className).toMatch(/\btext-transparent\b/)
    }
  })
})
