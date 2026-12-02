/**
 * The Certora confs the Audits & Proofs page lists, one row per conf of `contracts/certora/README.md`. A unit test
 * reads that README and fails when the two tables differ, so the page never claims more than the repository proves.
 * `verifies` is the README's own text; a conf whose text says "In progress", or whose proof is "to be run again" after a
 * contract change, shows as in progress.
 */
export type ProofRow = { conf: string; contract: string; verifies: string; rules: string }

export const CERTORA_PROOFS: readonly ProofRow[] = [
  { conf: "AaveAdapterAccounts", contract: "AaveAdapter", verifies: "Account proxies, pledge into the routed market", rules: "5" },
  { conf: "AaveAdapterRouting", contract: "RiskModuleHarness", verifies: "`routeOf` picks the one market the ticks fit", rules: "3" },
  { conf: "RiskModuleBands", contract: "RiskModuleHarness", verifies: "Band edges and spacing", rules: "8" },
  { conf: "RiskModuleActivation", contract: "RiskModuleHarness", verifies: "Listing and activation checks, liquidation settings copied from the reference Spoke, setter authority", rules: "12" },
  { conf: "LPVaultV2", contract: "UniswapV2Integration", verifies: "Record identity, the per-pledge LP record, credit = liquidity, NFT and LP moves", rules: "15" },
  { conf: "LPVaultV3", contract: "UniswapV3Integration", verifies: "Record identity, credit within the floor credit, NFT and liquidity moves", rules: "8" },
  { conf: "FloorCreditMath", contract: "FloorCreditMathHarness", verifies: "Floor credit bounds ([proof](../design/vault.md#appendix-floor-credit-proof)), superadditivity", rules: "17" },
  { conf: "VaultToken", contract: "VaultToken", verifies: "Mint, burn and the transfer path rule", rules: "7" },
  { conf: "LPOracle", contract: "LPOracleHarness", verifies: "Price steps of `LPPriceMath`", rules: "17" },
  { conf: "LPOracleSummaries", contract: "LPOracleSummariesHarness", verifies: "`mulDiv` and `sqrt` summaries, integer mode", rules: "16" },
  { conf: "LPOracleSummariesPrecise", contract: "LPOracleSummariesHarness", verifies: "`mulDiv` limb facts, word mode", rules: "2 of 16" },
  { conf: "LiquidationMath", contract: "LiquidationMathHarness", verifies: "Proved 6 of 6 (local run of 1 Dec 2026): unwind bound, fee share of the bonus, fee part, their lemmas", rules: "6" },
  { conf: "LiquidationAaveCall", contract: "LiquidationModuleHarness", verifies: "Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): one Aave `liquidationCall` with a seizure, the 20% fee in a liquidation", rules: "2 of 8" },
  { conf: "LiquidationRemainder", contract: "LiquidationModuleHarness", verifies: "Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): deficit cover of an emptied account only on a deficit, to the fee recipient", rules: "2 of 8" },
  { conf: "LiquidationSettlement", contract: "LiquidationModuleHarness", verifies: "Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): settlement of every borrowed reserve, only on a deficit", rules: "2 of 8" },
  { conf: "LiquidationValue", contract: "LiquidationModuleHarness", verifies: "Proved 2 of 2 (local run of 1 Dec 2026, before the deficit cover was capped at the deficit; to be run again): payout split, every unwound token paid out, no value left in the module", rules: "2 of 8" },
  { conf: "PlatformFlow", contract: "AaveAdapter", verifies: "Supply backed by credit; pledge, borrow, repay, release; pledge, borrow, liquidate, withdraw", rules: "5" },
  { conf: "AvanaUmbrella", contract: "AvanaUmbrella", verifies: "Escrowed offset paths, offset falls only by coverage or notice, stake-token creation keeps offsets and escrow, increase within the escrow, notice on reductions and withdrawals, offset manager authority", rules: "9" },
  { conf: "LoopHook", contract: "LoopHookHarness", verifies: "v4 callbacks only from the PoolManager, the swap pays `quoteFee` within `MAX_FEE_E6`, per-block fee state, liquidity only inside an active band, setter authority, fee mode never removed, observed adds only grow", rules: "19" },
]

export function proofStatus(row: ProofRow): "proved" | "in-progress" {
  return /in progress|to be run again/i.test(row.verifies) ? "in-progress" : "proved"
}

/** The README's table rows, parsed the same way the page data was written. */
export function parseCertoraReadme(markdown: string): ProofRow[] {
  const rows: ProofRow[] = []
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^\| `(\w+)` \| (\w+) \| (.*) \| ([^|]+) \|$/.exec(line.trim())
    if (match) rows.push({ conf: match[1]!, contract: match[2]!, verifies: match[3]!, rules: match[4]!.trim() })
  }
  return rows
}

export const REPO_URL = "https://github.com/Avana-Labs/avana-monorepo"
