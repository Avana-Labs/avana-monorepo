import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

// The Sandbox-only reads (sandbox-own-deposits) stay real: their `useQuery` throws without a ConvexProvider, as a
// chain's guest page has none (24 Dec: Sepolia's Earn list crashed with "Could not find Convex client!").
const sandbox = vi.hoisted(() => ({ on: false }))
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => sandbox.on }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/earn/components/lend-hero", () => ({ LendHero: () => <div data-testid="hero" /> }))
vi.mock("@/app/earn/components/featured-gho-card", () => ({ FeaturedGhoCard: () => <div data-testid="gho" /> }))
vi.mock("@/app/earn/components/lend-asset-spokes", () => ({ LendAssetSpokes: () => <div data-testid="rows" /> }))

import { LendClient } from "@/app/earn/lend-client"
import type { LendPageData } from "@/app/lib/data/providers/lend"

const pageData = { markets: [], assetGroups: [], featuredGho: null } as unknown as LendPageData

describe("Earn list without a Convex client (Sepolia guest)", () => {
  it("renders on a chain without calling the Sandbox's queries", () => {
    sandbox.on = false
    render(<LendClient pageData={pageData} />)
    expect(screen.getByTestId("hero")).toBeTruthy()
    expect(screen.getByTestId("rows")).toBeTruthy()
  })

  it("mounts the Sandbox reader only in Sandbox, where it needs the client", () => {
    sandbox.on = true
    expect(() => render(<LendClient pageData={pageData} />)).toThrow(/Convex client/)
  })
})
