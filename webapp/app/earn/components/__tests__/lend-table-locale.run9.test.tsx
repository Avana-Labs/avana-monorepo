import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/earn",
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { LendAssetRow } from "@/app/lib/data/lend-rows"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { LendAssetSpokes } from "../lend-asset-spokes"

afterEach(() => {
  cleanup()
  setActiveLocale("EN")
})

// A row as the server builds it (lib/lend-system/read-model.ts in a Server Component): its labels are in English
// whoever reads, because the server formats before it knows the viewer.
const eurc: LendAssetRow = {
  symbol: "EURC",
  name: "Euro Coin",
  apy: "0.49%",
  apyValue: 0.49,
  unitPriceUsd: 1.08,
  totalDepositsPrimary: "72.31K EURC",
  totalDepositsSecondary: "$78.1K",
  totalDepositsValue: 78_100,
  availableLiquidityPrimary: "5,198.45 EURC",
  availableLiquiditySecondary: "$5,614",
  availableLiquidityValue: 5_614,
  hub: "0x00000000000000000000000000000000000000e1",
  hubLabel: "Avana Ethereum Hub",
  market: "eurc",
  chainId: 1,
}

/** French groups thousands with a no-break space; the assertions read it as a plain one. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/[\u202f\u00a0]/g, " ")

function rowFigures() {
  const { container } = render(
    asViewer(<LendAssetSpokes groups={[{ title: "Stablecoins", rows: [eurc] }]} onDeposit={vi.fn()} />, false),
  )
  const cells = [...container.querySelectorAll("tbody tr:first-child td")].map((cell) => plain(cell.textContent))
  return cells.join(" | ")
}

// Run 9, French: Earn showed "$435,3M" and "4,74%" in its hero beside "$78.1K" and "0.49%" in this table.
describe("Earn table figures follow the viewer's language", () => {
  it("shows the server's labels as written to an English viewer", () => {
    const row = rowFigures()
    for (const figure of ["0.49%", "72.31K EURC", "$78.1K", "5,198.45 EURC", "$5,614"]) expect(row).toContain(figure)
  })

  it("shows the same row in French digits to a French viewer", () => {
    setActiveLocale("FR")
    const row = rowFigures()
    for (const figure of ["0,49%", "72,31K EURC", "$78,1K", "5 198,45 EURC", "$5 614"]) expect(row).toContain(figure)
    for (const figure of ["0.49%", "$78.1K", "72.31K", "5,198.45", "$5,614"]) expect(row).not.toContain(figure)
  })
})
