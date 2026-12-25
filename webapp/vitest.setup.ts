import { beforeEach, vi } from "vitest"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { resetCanonicalPrices } from "@/app/lib/prices/canonical"

// Every project. The DOM matchers and the loaded picker menu are in vitest.setup.dom.ts, for the jsdom project only.

// The shared USD formatters read a module-level active currency. Reset it to USD
// before every test so one test selecting a non-USD currency can't leak into
// another test's formatted-string assertions.
beforeEach(() => {
  setActiveCurrency("USD")
  // The canonical price store is a module singleton overlaid by the live oracle at runtime;
  // reset it to the deterministic fixture so a test that hydrates live prices can't leak into
  // another test's valuation assertions.
  resetCanonicalPrices()
})

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverMock)

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}))
