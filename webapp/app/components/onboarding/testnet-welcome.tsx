"use client"

/* eslint-disable @next/next/no-img-element -- small local token icons at fixed boxes: plain images keep this card,
   which the guest layout ships, free of the token-icon registry */
import Link from "next/link"
import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { Check, Layers3, LoaderCircle } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import {
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_PRIMARY_SURFACE_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { NetworkIcon } from "@/app/components/site-chrome/chrome-triggers"
import { SkeletonText } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import type { GrantRowId, GrantRowStatus, GrantRows } from "@/app/lib/onboarding/grant-progress"
import { cn } from "@/lib/utils"

/** Why entering failed, as the card states it, and whether signing in again (not Retry) is what fixes it. */
export type SetupFailure = { reason: string; signIn: boolean }

/**
 * The page around the card: the home Swap card's frame (same width, same offsets under the header), so /onboarding
 * opens where the home page's card does.
 */
export function OnboardingFrame({ children }: { children: ReactNode }) {
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-12 pt-14 md:pb-16 md:pt-14 lg:min-h-[calc(100dvh-5rem)] lg:pt-[128px]">
      {children}
    </section>
  )
}

/** One card at the home Swap card's width, with the action cards' border, radius and surface. */
export function OnboardingCard({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn(
        // `self-start`: in the frame's flex row the card keeps its own height instead of stretching to the page's.
        "mx-auto w-full max-w-[480px] self-start px-5 py-4 text-card-foreground lg:max-w-[460px]",
        ACTION_FIELD_RADIUS_CLASS,
        ACTION_PRIMARY_SURFACE_CLASS,
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

const PAGE_TITLE_CLASS = "text-[22px] font-medium leading-tight tracking-[-0.01em] text-foreground md:text-[24px]"

/** The card's lines and boxes, shared with its skeleton so each placeholder is the box it stands in for. */
const SUBTITLE_CLASS = "mt-1.5 text-[15px] leading-6"
const GRANT_LIST_CLASS = cn("mt-5 divide-y divide-background overflow-hidden", ACTION_FIELD_RADIUS_CLASS)
const GRANT_ROW_CLASS = "flex items-center gap-3 px-4 py-3"
const GRANT_ICON_CLASS = "flex w-9 shrink-0 items-center"
const GRANT_LABEL_CLASS = "min-w-0 flex-1 text-[14px] leading-5"
const TERMS_CLASS = "mt-3 text-center text-[12px] leading-[18px]"

/**
 * The network pill's box: 28px tall with the 18px chain icon first, which sets the line it sits on (the card's skeleton
 * draws the same box, so the title under it starts at the same height).
 */
const NETWORK_PILL_FRAME_CLASS = "inline-flex h-7 items-center gap-1.5 rounded-full pe-3 ps-[5px] text-[12px] font-semibold leading-none"

/** The network the card is for, with its chain icon: Avana cyan with white text, as every brand-colored badge. */
function NetworkPill({ mode }: { mode: NetworkModeId }) {
  return (
    <span
      className={cn(NETWORK_PILL_FRAME_CLASS, "bg-brand text-brand-foreground")}
      data-testid="testnet-network-pill"
    >
      <NetworkIcon code={mode} />
      {networkModeFor(mode).label}
    </span>
  )
}

function TokenImage({ symbol, className }: { symbol: string; className?: string }) {
  return (
    <img
      src={`/asset-icons/w64/${symbol}.webp`}
      alt=""
      width={24}
      height={24}
      className={cn("size-6 shrink-0 rounded-full object-contain", className)}
    />
  )
}

/** What a wallet receives, one row each: the card lists them, and its skeleton draws the same rows. */
function useGrantRowList(): ReadonlyArray<{ id: GrantRowId; label: string; icon: ReactNode }> {
  const { t } = useTranslation()
  return [
    { id: "gas", label: t("Test ETH for gas"), icon: <TokenImage symbol="eth" /> },
    {
      id: "tokens",
      label: t("Test tokens: USDC, USDT, GHO…"),
      icon: (
        <span className="flex -space-x-3">
          <TokenImage symbol="usdc" className="size-5 ring-2 ring-field-bottom" />
          <TokenImage symbol="usdt" className="size-5 ring-2 ring-field-bottom" />
          <TokenImage symbol="gho" className="size-5 ring-2 ring-field-bottom" />
        </span>
      ),
    },
    {
      id: "positions",
      label: t("LP positions to borrow against"),
      icon: (
        <span className="flex size-6 items-center justify-center rounded-full bg-background text-muted-foreground">
          <Layers3 className="size-3.5" />
        </span>
      ),
    },
  ]
}

function GrantStatusIcon({ status }: { status: GrantRowStatus }) {
  if (status === "done") {
    return <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-500" strokeWidth={2.75} />
  }
  if (status === "waiting") {
    return (
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
    )
  }
  return <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-[1.5px] border-muted-foreground/40" />
}

/**
 * The testnet's one onboarding card: the network, a welcome, what a wallet receives, and one button that does the rest
 * (connect and sign in when needed, finish the setup, send the test funds). After the click the same card follows the
 * funds into the wallet, row by row, and the button turns into Start once they are there.
 */
export function TestnetWelcome({
  mode,
  onEnter,
  busy = false,
  failure = null,
  onSignIn,
  progress = null,
  complete = false,
  noFaucet = false,
}: {
  mode: NetworkModeId | null
  onEnter: () => void
  /** The click is being worked on: the button waits. */
  busy?: boolean
  /** The last click's failure: its real reason, with Retry (or Sign in when the session expired). */
  failure?: SetupFailure | null
  onSignIn?: () => void
  /** Each row's state after the click, from the wallet's balances; null before it (the rows only list the grant). */
  progress?: GrantRows | null
  /** The setup finished and the funds are in (or this network has no faucet): the button opens the app. */
  complete?: boolean
  /** This deployment has no faucet: the rows show what the wallet already holds. */
  noFaucet?: boolean
}) {
  const { t } = useTranslation()
  const network = mode && mode !== "sandbox" ? mode : null
  const rows = useGrantRowList()

  return (
    <OnboardingCard
      data-testid="testnet-welcome"
      data-state={complete ? "complete" : progress ? "entering" : "welcome"}
    >
      {network ? <NetworkPill mode={network} /> : null}
      <h1 className={cn(PAGE_TITLE_CLASS, network && "mt-4")}>{t("Welcome to the testnet")}</h1>
      <p className={cn(SUBTITLE_CLASS, "text-muted-foreground")}>{t("Every action is a real transaction with free test tokens.")}</p>

      {/* The action card's summary rows: one neutral box, rows split by hairlines in the page color. */}
      <ul aria-live="polite" className={cn(GRANT_LIST_CLASS, ACTION_SECONDARY_SURFACE_CLASS)}>
        {rows.map((row) => {
          const status = progress?.[row.id] ?? null
          return (
            <li
              key={row.id}
              className={GRANT_ROW_CLASS}
              data-testid={`grant-row-${row.id}`}
              data-status={status ?? "listed"}
            >
              <span aria-hidden="true" className={GRANT_ICON_CLASS}>
                {row.icon}
              </span>
              <span className={cn(GRANT_LABEL_CLASS, "text-foreground")}>{row.label}</span>
              {status ? (
                <>
                  <GrantStatusIcon status={status} />
                  <span className="sr-only">
                    {status === "done" ? t("Received") : status === "waiting" ? t("Sending…") : t("Pending")}
                  </span>
                </>
              ) : null}
            </li>
          )
        })}
      </ul>

      {noFaucet ? (
        <p role="status" className="mt-3 text-[13px] leading-5 text-muted-foreground">
          {t("This network has no faucet yet.")}
        </p>
      ) : null}

      {complete ? (
        <Link href="/" className={primaryCtaClass({ className: "mt-4" })}>
          {t("Start")}
        </Link>
      ) : (
        <button
          type="button"
          className={primaryCtaClass({ className: "mt-4" })}
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={onEnter}
        >
          {t("Enter the testnet")}
        </button>
      )}

      {failure ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-[13px] leading-5 text-destructive"
        >
          <span>{t(failure.reason)}</span>
          {failure.signIn && onSignIn ? (
            <button className="font-medium underline underline-offset-4" onClick={onSignIn} type="button">
              {t("Sign in")}
            </button>
          ) : (
            <button className="font-medium underline underline-offset-4" onClick={onEnter} type="button">
              {t("Retry")}
            </button>
          )}
        </div>
      ) : null}

      <p className={cn(TERMS_CLASS, "text-muted-foreground")}>
        {t("By connecting your wallet, you agree to the")}{" "}
        <a
          className="underline underline-offset-2 transition-colors hover:text-foreground"
          href={AVANA_EXTERNAL_LINKS.terms}
          target="_blank"
          rel="noreferrer"
        >
          {t("Terms & Conditions")}
        </a>{" "}
        {t("and")}{" "}
        <a
          className="underline underline-offset-2 transition-colors hover:text-foreground"
          href={AVANA_EXTERNAL_LINKS.privacy}
          target="_blank"
          rel="noreferrer"
        >
          {t("Privacy Policy")}
        </a>
        .
      </p>
    </OnboardingCard>
  )
}

/**
 * The card's outline at its own place and size, while the page learns the wallet's state or switches network: the
 * card's own pill, lines, grant rows and button, with bars where its words go (laid out but not shown, so each bar is
 * its line's real box, wrapped as the card wraps). It never shows the welcome itself: a wallet that already entered
 * goes on to its Dashboard without seeing it (#42).
 */
export function TestnetWelcomeSkeleton() {
  const { t } = useTranslation()
  const rows = useGrantRowList()
  return (
    <OnboardingCard aria-busy="true" data-testid="testnet-welcome-skeleton">
      <span aria-hidden className={cn(NETWORK_PILL_FRAME_CLASS, "skeleton-shimmer w-36")}>
        <span className="size-[18px] shrink-0" />
      </span>
      <div className={cn(PAGE_TITLE_CLASS, "mt-4")}>
        <SkeletonText>{t("Welcome to the testnet")}</SkeletonText>
      </div>
      <div className={SUBTITLE_CLASS}>
        <SkeletonText>{t("Every action is a real transaction with free test tokens.")}</SkeletonText>
      </div>
      <ul aria-hidden className={cn(GRANT_LIST_CLASS, ACTION_SECONDARY_SURFACE_CLASS)}>
        {rows.map((row) => (
          <li key={row.id} className={GRANT_ROW_CLASS}>
            <span className={cn(GRANT_ICON_CLASS, "invisible")}>{row.icon}</span>
            <span className={GRANT_LABEL_CLASS}>
              <SkeletonText>{row.label}</SkeletonText>
            </span>
          </li>
        ))}
      </ul>
      <div aria-hidden className={primaryCtaClass({ disabled: true, className: "mt-4" })}>
        <SkeletonText>{t("Enter the testnet")}</SkeletonText>
      </div>
      <div className={TERMS_CLASS}>
        <SkeletonText>
          {t("By connecting your wallet, you agree to the")} {t("Terms & Conditions")} {t("and")} {t("Privacy Policy")}.
        </SkeletonText>
      </div>
    </OnboardingCard>
  )
}
