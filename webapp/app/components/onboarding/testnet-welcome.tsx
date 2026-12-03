"use client"

import { LoaderCircle } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"

const PRIMARY =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-brand px-7 text-[15px] font-semibold text-brand-foreground shadow-elev-1 transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"

/** The button's label: the Sepolia networks name themselves, Anvil and builds without network modes say testnet. */
export function enterTestnetLabel(mode: NetworkModeId | null, t: (key: string) => string): string {
  return mode === "ethereum-sepolia" || mode === "base-sepolia"
    ? t("Enter the Sepolia experience")
    : t("Enter the testnet")
}

/** Why entering failed, as the page states it, and whether signing in again (not Retry) is what fixes it. */
export type SetupFailure = { reason: string; signIn: boolean }

/**
 * The testnet's one onboarding page: a welcome, what the testnet is (real transactions, test tokens of no value, the
 * whole product) and one button that does the rest (connect and sign in when needed, finish setup, send the test
 * funds) and opens the app. No other step, question or slide.
 */
export function TestnetWelcome({
  mode,
  onEnter,
  busy = false,
  failure = null,
  onSignIn,
}: {
  mode: NetworkModeId | null
  onEnter: () => void
  busy?: boolean
  /** The last click's failure: its real reason, with Retry (or Sign in when the session expired). */
  failure?: SetupFailure | null
  onSignIn?: () => void
}) {
  const { t } = useTranslation()
  const network = mode && mode !== "sandbox" ? networkModeFor(mode).label : null

  return (
    <div className="mx-auto w-full max-w-[640px] py-4 sm:py-10" data-testid="testnet-welcome">
      {network ? <p className="text-[13px] font-medium text-muted-foreground">{network}</p> : null}
      <h1 className="mt-2 max-w-[600px] text-balance text-[clamp(1.85rem,3.2vw,2.4rem)] font-medium leading-[1.14] tracking-[-0.03em]">
        {t("Welcome to the testnet")}
      </h1>
      <p className="mt-6 max-w-[520px] text-[15px] leading-6 text-foreground">
        {t("This is a real testnet. Every action sends a real transaction, paid with test tokens that have no value.")}
      </p>
      <p className="mt-3 max-w-[520px] text-[15px] leading-6 text-muted-foreground">
        {t("You get the full Avana experience: Lend, Borrow, Loop and Umbrella.")}
      </p>
      <button className={`${PRIMARY} mt-9`} disabled={busy} onClick={onEnter} type="button" aria-busy={busy}>
        {busy ? (
          <LoaderCircle aria-hidden="true" className="me-2 size-4 animate-spin motion-reduce:animate-none" />
        ) : null}
        {enterTestnetLabel(mode, t)}
      </button>
      <p className="mt-3 max-w-[520px] text-[13px] leading-5 text-muted-foreground">
        {t("Test tokens, gas and LP positions arrive in your wallet in the background.")}
      </p>
      {failure ? (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive">
          <span>{t(failure.reason)}</span>
          {failure.signIn && onSignIn ? (
            <button className="underline underline-offset-4" onClick={onSignIn} type="button">
              {t("Sign in")}
            </button>
          ) : (
            <button className="underline underline-offset-4" onClick={onEnter} type="button">
              {t("Retry")}
            </button>
          )}
        </div>
      ) : null}
      <p className="mt-8 max-w-[430px] text-[13px] leading-5 text-muted-foreground">
        {t("By connecting your wallet, you agree to the")}{" "}
        <a
          className="text-foreground underline underline-offset-2 hover:text-brand"
          href={AVANA_EXTERNAL_LINKS.terms}
          target="_blank"
          rel="noreferrer"
        >
          {t("Terms & Conditions")}
        </a>{" "}
        {t("and")}{" "}
        <a
          className="text-foreground underline underline-offset-2 hover:text-brand"
          href={AVANA_EXTERNAL_LINKS.privacy}
          target="_blank"
          rel="noreferrer"
        >
          {t("Privacy Policy")}
        </a>
        .
      </p>
    </div>
  )
}
