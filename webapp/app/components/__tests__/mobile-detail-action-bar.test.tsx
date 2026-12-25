import { cleanup, render, screen } from "@testing-library/react"
import Link from "next/link"
import { Suspense, type ReactNode } from "react"
import { afterEach, describe, expect, it } from "vitest"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"

afterEach(() => cleanup())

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

const renderBar = (access: TransactAccess) =>
  render(
    <TransactAccessContext.Provider value={access}>
      <MobileDetailActionBar className="grid grid-cols-2 gap-3">
        <Link href="/actions/deposit">Deposit</Link>
        <Link href="/actions/withdraw">Withdraw</Link>
      </MobileDetailActionBar>
    </TransactAccessContext.Provider>,
  )

describe("MobileDetailActionBar", () => {
  it("collapses to one Get Started button for a guest", () => {
    renderBar("guest")
    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent("Get Started")
    expect(links[0]).toHaveAttribute("href", "/portfolio")
  })

  it("keeps the product actions for a ready wallet", () => {
    renderBar("ready")
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Deposit", "Withdraw"])
  })

  it("marks the body only while a bar is on screen, so a hidden page's bar leaves no band under the footer", () => {
    const page = (hidden: boolean, other: boolean) => (
      <TransactAccessContext.Provider value="ready">
        <KeptPage hidden={hidden}>
          <MobileDetailActionBar>
            <Link href="/actions/deposit">Deposit</Link>
          </MobileDetailActionBar>
        </KeptPage>
        {other ? (
          <MobileDetailActionBar>
            <Link href="/actions/withdraw">Withdraw</Link>
          </MobileDetailActionBar>
        ) : null}
      </TransactAccessContext.Provider>
    )
    const view = render(page(false, true))
    expect(document.body).toHaveAttribute("data-mobile-bar")
    // The page on screen still has its bar.
    view.rerender(page(true, true))
    expect(document.body).toHaveAttribute("data-mobile-bar")
    // Only the hidden page has one.
    view.rerender(page(true, false))
    expect(document.body).not.toHaveAttribute("data-mobile-bar")
    view.rerender(page(false, false))
    expect(document.body).toHaveAttribute("data-mobile-bar")
    view.unmount()
    expect(document.body).not.toHaveAttribute("data-mobile-bar")
  })
})
