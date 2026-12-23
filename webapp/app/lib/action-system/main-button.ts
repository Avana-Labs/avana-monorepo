/**
 * Every action form's main button, as one state (owner's button design, 8 Dec 2026). The button is the only place on
 * an action card that says anything: no status line above it, no hint under the amount. Each form works out its state
 * and passes it to `ActionMainButton`, which renders it; no form draws its own main button.
 *
 * Seven looks, labels 2–3 words (translation keys; `{symbol}` and `{amount}` are filled at render):
 * - ready: cyan, enabled, verb + amount ("Deposit 1,000 GHO").
 * - input: gray, disabled, "Enter amount".
 * - blocked: gray, disabled, why it can't run, from `status-lines.ts` ("Insufficient GHO", "Deposits paused").
 * - step: cyan, enabled, names the step that comes first and does it ("Switch to Sepolia"). A form's own next step
 *   before any amount ("Get LP", "Swap for AAVE") is gray like Swap's neutral button, still pressable (Josue, 17 Dec).
 * - working: cyan with a spinner, disabled ("Processing…").
 *   A quote that is loading never shows here: the button keeps the action and its amount and ignores presses until the
 *   quote is in (Josue, 22 Dec: no "Getting quote…" flashing while the slider or the token changes).
 * - retry: cyan, enabled, "Try again", only when retrying can work (a quote that timed out, a read that failed).
 * - warning: amber, enabled, the action plus its risk ("Swap · 6% impact", "Borrow · Risky").
 */
export type MainButtonState =
  | { kind: "ready"; label: string; onClick?: () => void; href?: string; refreshing?: boolean }
  | { kind: "input" }
  | { kind: "blocked"; reason: string }
  | { kind: "step"; label: string; onClick?: () => void; href?: string; external?: boolean; iconSrc?: string; muted?: boolean }
  | { kind: "working"; label?: string }
  | { kind: "retry"; onClick: () => void }
  | { kind: "warning"; label: string; risk: string; onClick?: () => void; href?: string }

export type MainButtonTone = "brand" | "muted" | "amber"

/** How a state looks: its label key, color, whether it can be pressed, and whether it spins. */
export type MainButtonLook = {
  label: string
  /** The risk a warning adds after the action, as its own key ("Risky", "{pct}% impact"). */
  risk?: string
  tone: MainButtonTone
  disabled: boolean
  spinner: boolean
}

export const MAIN_BUTTON_LABELS = {
  enterAmount: "Enter amount",
  working: "Processing…",
  gettingQuote: "Getting quote…",
  tryAgain: "Try again",
  risky: "Risky",
  impact: "{pct}% impact",
} as const

export function mainButtonLook(state: MainButtonState): MainButtonLook {
  switch (state.kind) {
    case "ready":
      return { label: state.label, tone: "brand", disabled: false, spinner: false }
    case "input":
      return { label: MAIN_BUTTON_LABELS.enterAmount, tone: "muted", disabled: true, spinner: false }
    case "blocked":
      return { label: state.reason, tone: "muted", disabled: true, spinner: false }
    case "step":
      return { label: state.label, tone: state.muted ? "muted" : "brand", disabled: false, spinner: false }
    case "working":
      return { label: state.label ?? MAIN_BUTTON_LABELS.working, tone: "brand", disabled: true, spinner: true }
    case "retry":
      return { label: MAIN_BUTTON_LABELS.tryAgain, tone: "brand", disabled: false, spinner: false }
    case "warning":
      return { label: state.label, risk: state.risk, tone: "amber", disabled: false, spinner: false }
  }
}

/** A step that comes before the action; `pending` while it runs, `retry` when it failed and running it again can work. */
export type MainButtonStep = {
  label: string
  onClick?: () => void
  href?: string
  iconSrc?: string
  pending?: boolean
}

/**
 * The one order every action form follows to pick its button, first match wins: a guest or onboarding wallet's
 * access step, a wallet on another chain, an action under way, the form's own next step, a failure worth retrying,
 * a reason the action can't run, a missing amount, a quote still loading, a risk to flag, then the action itself.
 */
export function mainButtonState(o: {
  /**
   * Why nobody can take the action on this market ("Market frozen"): before the access step, since connecting a
   * wallet would not make it possible.
   */
  unavailable?: string | null
  access?: MainButtonStep | null
  wrongNetwork?: MainButtonStep | null
  /** The action is being sent: "Processing…" (or the form's own working label). */
  working?: boolean | string
  step?: MainButtonStep | null
  /** A transient failure: retrying can work. */
  retry?: (() => void) | null
  /** Why the action can't run (a `status-lines.ts` label or the product's own short label). */
  reason?: string | null
  /** No amount typed yet. */
  needsAmount?: boolean
  /** The quote or preview for the typed amount is loading. */
  quoting?: boolean
  /** A risk that does not block, as its key ("Risky", "{pct}% impact"). */
  risk?: string | null
  action: { label: string; onClick?: () => void; href?: string }
}): MainButtonState {
  const asStep = (s: MainButtonStep, muted = false): MainButtonState =>
    s.pending
      ? { kind: "working" }
      : { kind: "step", label: s.label, onClick: s.onClick, href: s.href, iconSrc: s.iconSrc, ...(muted ? { muted } : {}) }
  if (o.unavailable) return { kind: "blocked", reason: o.unavailable }
  if (o.access) return asStep(o.access)
  if (o.wrongNetwork) return asStep(o.wrongNetwork)
  if (o.working) return { kind: "working", ...(typeof o.working === "string" ? { label: o.working } : {}) }
  if (o.step) return asStep(o.step, Boolean(o.needsAmount))
  if (o.retry) return { kind: "retry", onClick: o.retry }
  if (o.reason) return { kind: "blocked", reason: o.reason }
  if (o.needsAmount) return { kind: "input" }
  if (o.quoting) return { kind: "ready", ...o.action, refreshing: true }
  if (o.risk) return { kind: "warning", label: o.action.label, risk: o.risk, onClick: o.action.onClick, href: o.action.href }
  return { kind: "ready", ...o.action }
}

/** The ready label: the verb and the amount with its token ("Deposit 1,000 GHO"); the verb alone without an amount. */
export function actionVerbLabel(verb: string, amountLabel?: string | null): string {
  const amount = amountLabel?.trim()
  return amount ? `${verb} ${amount}` : verb
}
