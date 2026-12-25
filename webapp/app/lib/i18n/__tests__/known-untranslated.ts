/**
 * KNOWN_UNTRANSLATED — allowlist of `t("…")` source strings that do NOT yet resolve to a
 * real translation in at least one of the 13 non-English locales (they render the English
 * fallback for some viewers).
 *
 * SHRINK-ONLY ledger consumed by `key-parity-from-source.test.ts`:
 *   - Translate a key in ALL 13 locales → DELETE it here (the parity test then enforces it;
 *     leaving a fully-translated key here fails the stale-check).
 *   - A brand-new untranslated `t("…")` key → translate it everywhere OR add it here as a
 *     deliberate, reviewed exception.
 *
 * After the B2–B6 backfill this holds the residual: DeFi acronyms/brand tokens whose correct
 * localized form equals the English source (APY, TVL, Claim, 1D, …) plus the handful of
 * keys still awaiting a locale. Regenerated from actual coverage; it may only get shorter.
 */
export const KNOWN_UNTRANSLATED: readonly string[] = [
  // Ask AI's scheduled questions: German uses the word too.
  "Check-ins",
  // Ask AI's beta tag: Spanish, German, Turkish, Indonesian and Portuguese use the same word.
  "Beta",
  // The testnet's name, as the network switch and pill show it in every language.
  "Ethereum Sepolia",
  // Search's section of the app's pages: French writes "Pages" too.
  "Pages",
  // The practice mode's name; several locales use the English word.
  "Sandbox",
  // The hover chip that fills the whole balance (Uniswap's "Max"); German, Dutch and French use the same word.
  "Max",
  // The Lend Spoke's name, English in every locale (as in "{count} assets · Lend Spoke").
  "Lend Spoke",
  // The Hub-distribution table's column: Aave v4's term; Latin-script locales keep "Spoke", as they keep "Hub".
  "Spoke",
  // Settings → Ask AI's toggle for the Aave MCP server: a product name, English in every locale (C8).
  "Aave MCP",
  // Aave's safety module: a product name, English in every locale.
  "Umbrella",
  // A figure plus the points token's symbol; nothing in it to translate.
  "{points} AVA",
  // The Wallet tab's token count and stat: translated everywhere, but French, Spanish, Portuguese and Dutch say "token", and German and Portuguese say "Tokens + LPs".
  "1 token",
  "{count} tokens",
  "Tokens + LPs",
  // The About chip for a market's vault contract; several locales use the English word, as in "Vault Contract Address".
  "Vault",
  // The action summary's "Details" toggle; German and Dutch use the same word.
  "Details",
  // Wallet Overview tiles — new copy awaiting the locale backfill.
  "Wallet Overview",
  // Per-collateral borrow-power utilization caption.
  "used",
  // Position column headers/captions.
  "leverage",
  "debt",
  // Borrow "My Debts" table — column (i) help text.
  // Wallet tab — Tokens + Pools table column (i) help text.
  // Lend investments table — column (i) help text.
  // Borrow "My Collaterals" table — column (i) help text.
  "Exp.",
  // Dashboard loading status — new copy awaiting the locale backfill.
  "This is taking longer than usual.",
  // Merkl rewards — coming-soon copy awaiting the locale backfill.
  "Merkl reward campaigns will appear here once they go live.",
  "1 Day",
  // The chart range chips. Each is translated, but some languages write it as English does: "1D" in Spanish,
  // Portuguese and Dutch, "1W" in German and Dutch, "1M" and "3M" in French, Spanish, German, Portuguese and Dutch,
  // "1Y" in Turkish.
  "1D",
  "1W",
  "1M",
  "3M",
  "1Y",
  "6 Months",
  "Action",
  "ALLOCATION",
  "APY",
  "{pct} APY",
  "Asset",
  "ASSET",
  "Assets",
  "Available to Borrow",
  "Breadcrumb",
  "CF",
  "Claim {amount} AVA",
  "Code",
  "Collateral Value",
  "Data",
  "Date",
  "Expiration",
  "Explorer",
  "Exposure",
  "Exposure · Net APY",
  "Help",
  "HF",
  "Lending",
  "Leverage",
  "Liq.",
  "Liquidator",
  "live mix",
  "Long",
  "Loop",
  "LOOP APY",
  "Loop Positions",
  "LT",
  "LTV",
  "Net",
  "No",
  "Optimal",
  "optional",
  "P/L",
  "Parameter",
  "Pool",
  "pools",
  "Pools",
  "Position",
  "Premium",
  "PREMIUM",
  "Preview {product}",
  "Product",
  "Risk",
  "See on Etherscan",
  "Short",
  "Source",
  // Uniswap v4's own word for the contract; eight languages keep it.
  "Hook",
  "Status",
  "Target",
  "Tokens",
  "Transactions",
  "TVL",
  "Txn",
  "Type",
  "Unstake",
  "was",
  "Website",
  "X",
  "Yield Generated",
  "equity",
  "exposure",
] as const
