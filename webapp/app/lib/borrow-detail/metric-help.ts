/** The liquidation bonus's one explanation, wherever a page names it (key figures and Protocol Parameters alike). */
export const LIQUIDATION_BONUS_HELP =
  "The bonus a liquidator receives. A range runs from the bonus near a health factor of 1.00 up to the max bonus set by governance."

const METRIC_HELP_BY_LABEL: Readonly<Record<string, string>> = {
  asset: "The underlying token for this reserve.",
  "collateral factor": "Maximum percentage of an asset's value that can be borrowed against.",
  hub: "The liquidity hub this reserve draws from.",
  market: "The spoke market this reserve belongs to.",
  "collateral risk": "Risk premium adjustment applied to borrows backed by this collateral.",
  "deposit capacity": "Maximum total deposits allowed before the cap is reached.",
  "liquidation penalty": LIQUIDATION_BONUS_HELP,
  "borrow capacity": "Maximum total borrows allowed before the cap is reached.",
  "target health factor": "The ideal health factor to restore during liquidation.",
  "use as collateral": "Whether this asset can be used as collateral for borrowing.",
  utilization: "Percentage of deposited assets currently being borrowed.",
  "utilisation rate": "Percentage of deposited assets currently being borrowed.",
  "optimal utilization": "The target utilization rate where the interest rate curve inflects.",
  "optimal utilisation": "The target utilization rate where the interest rate curve inflects.",
  "slope below optimal": "Rate of interest increase when utilization is below optimal.",
  "slope above optimal": "Rate of interest increase when utilization exceeds optimal.",
  "base borrow rate": "The minimum borrow rate applied at 0% utilization.",
  "liquidation threshold": "Health factor begins breaking down when collateral value crosses this threshold.",
  "oracle source": "Price feed family used by the market risk engine.",
  "max ltv": "Maximum percentage of an asset's value that can be borrowed against.",
  "supply cap": "Maximum total deposits allowed before the cap is reached.",
  "borrow cap": "Maximum total borrows allowed before the cap is reached.",
  "liquidation bonus": LIQUIDATION_BONUS_HELP,
  price: "Current oracle price used to value this market's asset.",
  "available liquidity": "Amount of supplied liquidity that can currently be withdrawn or borrowed.",
  "supply apy": "Annualized yield paid to suppliers from borrower interest.",
  "deposit apy":
    "Annual percentage yield you earn by depositing this asset. The green figure under it is the risk premium, paid on top.",
  "rewards apy": "Additional annualized incentive yield paid on top of base supply interest.",
  "borrow apy": "Annualized rate paid by borrowers before rewards or position-specific effects.",
  "reserve factor": "Share of borrower interest directed to the protocol reserve instead of suppliers.",
  profitability: "Estimated max return on equity at this market's public max multiplier.",
  "net apy": "Estimated net APY at this market's public max multiplier.",
  "liquidation ltv": "Loan-to-value at which the position becomes eligible for liquidation.",
  "liquidation at": "Loan-to-value at which the position becomes eligible for liquidation.",
}

export function resolveBorrowDetailMetricHelp(label: string): string | undefined {
  return METRIC_HELP_BY_LABEL[label.trim().toLowerCase()]
}
