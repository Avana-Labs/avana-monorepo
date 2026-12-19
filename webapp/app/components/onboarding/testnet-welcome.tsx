"use client"

/* eslint-disable @next/next/no-img-element -- small local token icons at fixed boxes: plain images keep this page,
   which the guest layout ships, free of the token-icon registry */
import Link from "next/link"
import { type ComponentPropsWithoutRef, type ReactNode, useEffect, useState } from "react"
import { Check, ExternalLink, LoaderCircle, X } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { NetworkIcon } from "@/app/components/site-chrome/chrome-triggers"
import { SkeletonText } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { withConfirmedLines, type GrantRowId, type GrantRowStatus, type GrantRows } from "@/app/lib/onboarding/grant-progress"
import { chainExplorerBase, explorerTxUrl } from "@/app/lib/activity/explorer"
import { type GrantLine, useGrantLines } from "@/app/lib/onboarding/testnet-funding"
import { cn } from "@/lib/utils"
import styles from "./onboarding-flow.module.css"

/** Why entering failed, as the page states it, and whether signing in again (not Retry) is what fixes it. */
export type SetupFailure = { reason: string; signIn: boolean }

/** The page around the onboarding: the home page's offsets under the header. */
export function OnboardingFrame({ children }: { children: ReactNode }) {
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-12 pt-10 md:px-8 md:pb-16 md:pt-14 lg:min-h-[calc(100dvh-5rem)] lg:pt-[96px]">
      {children}
    </section>
  )
}

/**
 * The onboarding's wide panel (the first onboarding's look): no card border, the content at up to 938px, a progress
 * rail across the top and a large two-tone headline under it.
 */
export function OnboardingCard({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("mx-auto w-full max-w-[938px] self-start py-4 text-foreground sm:py-8", className)} {...props}>
      {children}
    </div>
  )
}

const RAIL_CLASS = "mb-9 h-1 w-full overflow-hidden rounded-full bg-muted sm:mb-11"
const TITLE_CLASS = "mt-5 text-[26px] font-medium leading-tight tracking-[-0.02em] text-foreground md:text-[28px]"
const SUBTITLE_CLASS = "mt-2 max-w-[560px] text-[16px] font-normal leading-6 text-muted-foreground"
const PRIMARY_CLASS =
  "mt-9 inline-flex min-h-12 items-center justify-center rounded-full bg-brand px-7 text-[15px] font-semibold text-white shadow-elev-1 transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-field-bottom disabled:text-muted-foreground disabled:shadow-none"
const GRANT_LIST_CLASS = "mt-7 max-w-[460px] space-y-3.5"
const GRANT_ROW_CLASS = "flex items-center gap-3"
const GRANT_ICON_CLASS = "flex w-9 shrink-0 items-center"
const GRANT_LABEL_CLASS = "min-w-0 flex-1 text-[15px] font-medium leading-6"
const TERMS_CLASS = "mt-5 max-w-[460px] text-[12px] leading-[18px]"

/** The network pill's box: 28px tall with the 18px chain icon first (the skeleton draws the same box). */
const NETWORK_PILL_FRAME_CLASS = "inline-flex h-7 items-center gap-1.5 rounded-full pe-3 ps-[5px] text-[12px] font-semibold leading-none"

/**
 * While running, the fill creeps on by itself toward the next step (never past `cap`), so a long wait for a block
 * still moves; a step that lands jumps it to its share.
 */
function useCreep(pct: number, running: boolean, cap: number): number {
  const [shown, setShown] = useState(pct)
  useEffect(() => setShown((s) => Math.max(s, pct)), [pct])
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setShown((s) => (s < cap ? s + (cap - s) * 0.04 : s)), 400)
    return () => window.clearInterval(id)
  }, [running, cap])
  return running ? shown : pct
}

/**
 * The rail across the top: it fills as the funds arrive; while they are on their way a wave rolls along the whole
 * track and the fill creeps and shimmers, so the page never reads as stuck.
 */
function ProgressRail({ pct, running = false, cap = pct }: { pct: number; running?: boolean; cap?: number }) {
  const shown = useCreep(pct, running, cap)
  return (
    <div
      aria-hidden="true"
      className={cn(RAIL_CLASS, running && "relative h-1.5")}
      data-testid="onboarding-rail"
      data-running={running || undefined}
    >
      {running ? <span className={styles.wave} /> : null}
      <div
        className="relative h-full overflow-hidden rounded-full bg-brand transition-[width] duration-700 ease-out"
        style={{ width: `${shown}%` }}
      >
        {running ? <span className={styles.sweep} /> : null}
      </div>
    </div>
  )
}

/** The screen's title, and a plain line under it. */
function Headline({ title, line }: { title: string; line: string }) {
  return (
    <>
      <h1 className={TITLE_CLASS}>{title}</h1>
      <p className={SUBTITLE_CLASS}>{line}</p>
    </>
  )
}

/** The network the page is for, with its chain icon: Avana cyan with white text, as every brand-colored badge. */
function NetworkPill({ mode }: { mode: NetworkModeId }) {
  return (
    <span className={cn(NETWORK_PILL_FRAME_CLASS, "bg-brand text-white")} data-testid="testnet-network-pill">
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

/** What a wallet receives, one row each: the page lists them, and its skeleton draws the same rows. */
function useGrantRowList(): ReadonlyArray<{ id: GrantRowId; label: string; icon: ReactNode }> {
  const { t } = useTranslation()
  return [
    { id: "gas", label: t("Test ETH for gas"), icon: <TokenImage symbol="eth" /> },
    {
      id: "tokens",
      label: t("Test tokens: USDC, USDT, GHO…"),
      icon: (
        <span className="flex -space-x-3">
          <TokenImage symbol="usdc" className="size-5 ring-2 ring-background" />
          <TokenImage symbol="usdt" className="size-5 ring-2 ring-background" />
          <TokenImage symbol="gho" className="size-5 ring-2 ring-background" />
        </span>
      ),
    },
    {
      id: "positions",
      label: t("LP positions to borrow against"),
      icon: (
        <span className="flex -space-x-3">
          <TokenImage symbol="uni" className="size-5 ring-2 ring-background" />
          <TokenImage symbol="eth" className="size-5 ring-2 ring-background" />
          <TokenImage symbol="usdc" className="size-5 ring-2 ring-background" />
        </span>
      ),
    },
  ]
}

function GrantStatusIcon({ status }: { status: GrantRowStatus }) {
  if (status === "done") {
    return <Check aria-hidden="true" className={cn("size-4 shrink-0 text-emerald-500", styles.reveal)} strokeWidth={2.75} />
  }
  if (status === "waiting") {
    return (
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
    )
  }
  return <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-[1.5px] border-muted-foreground/40" />
}

/** A faucet line's name as the card shows it: "Gas", the token's symbol, or the LP position's name. */
function grantLineLabel(line: string, t: (key: string) => string): string {
  if (line === "gas") return t("Gas (ETH)")
  if (line.startsWith("token ")) return line.slice("token ".length)
  if (line.endsWith(" LP")) return `${line} ${t("position")}`
  return line
}

/** Seconds since `from` (until `to`), ticking once a second while it runs. */
function useElapsed(from: number, to?: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (to) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [to])
  return Math.max(0, Math.round(((to ?? now) - from) / 1000))
}

function GrantLiveLine({ entry, explorerBase }: { entry: GrantLine; explorerBase: string | null }) {
  const { t } = useTranslation()
  const seconds = useElapsed(entry.startedAt, entry.endedAt)
  const href = entry.txHash && explorerBase ? explorerTxUrl(explorerBase, entry.txHash) : null
  const state =
    entry.phase === "confirmed"
      ? t("Received")
      : entry.phase === "failed"
        ? t("Not received")
        : entry.phase === "sent"
          ? t("Waiting for a block")
          : t("Sending…")
  return (
    <li className="flex items-center gap-2 text-[13px]" data-testid="grant-live-line" data-phase={entry.phase}>
      {entry.phase === "confirmed" ? (
        <Check aria-hidden className="size-3.5 shrink-0 text-brand" />
      ) : entry.phase === "failed" ? (
        <X aria-hidden className="size-3.5 shrink-0 text-rose-500" />
      ) : (
        <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
      )}
      <span className={entry.phase === "confirmed" ? "text-muted-foreground" : "font-medium text-foreground"}>
        {grantLineLabel(entry.line, t)}
      </span>
      <span className="text-muted-foreground">· {state}</span>
      <span className="ml-auto font-data text-[12px] text-muted-foreground">{seconds}s</span>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={t("View on Etherscan")} className="text-muted-foreground hover:text-foreground">
          <ExternalLink className="size-3.5" />
        </a>
      ) : null}
    </li>
  )
}

/**
 * The faucet's lines as it sends them, each with its state, seconds and transaction (B1b, 15 Dec Sepolia run: a minute
 * behind one "Sending your test funds…" line read as frozen). Empty until the first line arrives.
 */
function GrantLiveLines({ chainId }: { chainId?: number }) {
  const lines = useGrantLines()
  if (lines.length === 0) return null
  const explorerBase = chainId ? chainExplorerBase(chainId, undefined) : null
  return (
    <ol aria-live="polite" className="mt-3 space-y-1.5 border-t border-border pt-3" data-testid="grant-live-lines">
      {lines.map((entry) => (
        <GrantLiveLine key={entry.line} entry={entry} explorerBase={explorerBase} />
      ))}
    </ol>
  )
}

/**
 * A short line under the headline that moves on every few seconds, so a long wait for a block never reads as stuck:
 * first the eligibility check (the faucet does check the session's wallet and its one grant), then that it passed and
 * the funds are on their way, then a loop of "still going" lines.
 */
const STILL_WORKING = ["Not stuck, still working…", "One more second…", "Almost there…"] as const

function StillWorking() {
  const { t } = useTranslation()
  const [i, setI] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => n + 1), 3500)
    return () => window.clearInterval(id)
  }, [])
  const line =
    i === 0
      ? `${t("Verifying eligibility")}…`
      : i === 1
        ? `${t("You're eligible.")} ${t("Sending your test funds…")}`
        : i === 2
          ? t("Getting your test funds ready…")
          : t(STILL_WORKING[(i - 3) % STILL_WORKING.length]!)
  return (
    <p key={i} className={cn("mt-2 text-[13px] italic text-brand", styles.reveal)} data-testid="onboarding-still-working">
      {line}
    </p>
  )
}

/** The rail's fill while the funds arrive: a fifth at the click, then a share per received row; never full before done. */
function fundingPct(progress: GrantRows | null): number {
  if (!progress) return 20
  const ids: GrantRowId[] = ["gas", "tokens", "positions"]
  const done = ids.filter((id) => progress[id] === "done").length
  return 20 + Math.round((done / ids.length) * 72)
}

/**
 * The testnet's onboarding, three screens in one place (Josue, 8 Dec 2026): the intro with one button; once clicked, a
 * live screen that follows the funds into the wallet row by row while the rail fills and sweeps; then the done screen
 * that opens the app. A failure brings the intro back with the button naming the fix (its reason in the title).
 */
export function TestnetWelcome({
  mode,
  onEnter,
  busy = false,
  failure = null,
  onSignIn,
  progress: rawProgress = null,
  complete = false,
  noFaucet = false,
  signing = false,
}: {
  mode: NetworkModeId | null
  onEnter: () => void
  /** The click is being worked on: the funding screen shows. */
  busy?: boolean
  /** The last click's failure: the intro returns and its button retries (or signs in again). */
  failure?: SetupFailure | null
  onSignIn?: () => void
  /** A sign-in signature waits in the wallet: the button says so. */
  signing?: boolean
  /** Each row's state after the click, from the wallet's balances; null before it. */
  progress?: GrantRows | null
  /** The setup finished and the funds are in: the done screen opens the app. */
  complete?: boolean
  /** This deployment has no faucet: the button says so and stays off. */
  noFaucet?: boolean
}) {
  const { t } = useTranslation()
  const network = mode && mode !== "sandbox" ? mode : null
  const networkMode = networkModeFor(network ?? "ethereum-sepolia")
  const networkName = networkMode.shortLabel ?? networkMode.label
  const rows = useGrantRowList()
  const screen = complete ? "complete" : (busy || rawProgress) && !failure && !noFaucet ? "entering" : "welcome"
  const liveLines = useGrantLines()
  const progress = rawProgress ? withConfirmedLines(rawProgress, liveLines) : rawProgress
  const allReceived = progress ? rows.every((row) => progress[row.id] === "done") : false
  const activeLine = liveLines.find((entry) => entry.phase === "sending" || entry.phase === "sent")

  if (screen === "complete") {
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state="complete">
        <ProgressRail pct={100} />
        <div key="complete" className={styles.reveal}>
          <span className="flex size-12 items-center justify-center rounded-full bg-emerald-500 text-white">
            <Check aria-hidden="true" className="size-6" strokeWidth={3} />
          </span>
          <Headline title={`${t("You're now on")} ${networkName}`} line={t("Your test funds are in your wallet.")} />
          <Link href="/" className={PRIMARY_CLASS}>
            {t("Enter the platform")}
          </Link>
        </div>
      </OnboardingCard>
    )
  }

  if (screen === "entering") {
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state="entering">
        <ProgressRail pct={allReceived ? 96 : fundingPct(progress)} cap={allReceived ? 99 : fundingPct(progress) + 22} running />
        <div key="entering" className={styles.reveal} role="status" aria-busy="true">
          <div className="flex items-center gap-2">
            {network ? <NetworkPill mode={network} /> : null}
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-brand/10 px-3 text-[12px] font-semibold text-brand" data-testid="onboarding-processing">
              <span aria-hidden className="size-1.5 rounded-full bg-brand motion-safe:animate-pulse" />
              {t("Processing…")}
            </span>
          </div>
          <Headline
            title={t("Setting up your wallet")}
            line={allReceived ? t("Almost there…") : activeLine ? `${t("Sending")} ${grantLineLabel(activeLine.line, t)}…` : t("Sending your test funds…")}
          />
          <StillWorking />
          <ul aria-live="polite" className={GRANT_LIST_CLASS}>
            {rows.map((row) => {
              const status = progress?.[row.id] ?? "pending"
              return (
                <li key={row.id} className={GRANT_ROW_CLASS} data-testid={`grant-row-${row.id}`} data-status={status}>
                  <span aria-hidden="true" className={GRANT_ICON_CLASS}>
                    {row.icon}
                  </span>
                  <span className={cn(GRANT_LABEL_CLASS, status === "done" ? "text-foreground" : "text-muted-foreground")}>
                    {row.label}
                  </span>
                  <GrantStatusIcon status={status} />
                  <span className="sr-only">
                    {status === "done" ? t("Received") : status === "waiting" ? t("Sending…") : t("Pending")}
                  </span>
                </li>
              )
            })}
          </ul>
          <GrantLiveLines chainId={networkMode.chainId} />
        </div>
      </OnboardingCard>
    )
  }

  return (
    <OnboardingCard data-testid="testnet-welcome" data-state="welcome">
      <ProgressRail pct={10} />
      <div key="welcome" className={styles.reveal}>
        {network ? <NetworkPill mode={network} /> : null}
        <Headline
          title={`${t("Welcome to")} ${networkName}`}
          line={t("Every action is a real transaction with free test tokens.")}
        />
        <ul className={GRANT_LIST_CLASS}>
          {rows.map((row) => {
            // After a failed grant each row shows whether it arrived: a line the faucet failed reads not received.
            const status = failure && progress ? progress[row.id] : null
            return (
              <li key={row.id} className={GRANT_ROW_CLASS} data-testid={`grant-row-${row.id}`} data-status={status ?? "listed"}>
                <span aria-hidden="true" className={GRANT_ICON_CLASS}>
                  {row.icon}
                </span>
                <span className={cn(GRANT_LABEL_CLASS, status && status !== "done" ? "text-muted-foreground" : "text-foreground")}>
                  {row.label}
                </span>
                {status ? <GrantStatusIcon status={status} /> : null}
                {status ? <span className="sr-only">{status === "done" ? t("Received") : t("Not received")}</span> : null}
              </li>
            )
          })}
        </ul>
        {/* The button is the page's only voice: it names what went wrong, and its click fixes it. */}
        <button
          type="button"
          data-testid="onboarding-button"
          className={PRIMARY_CLASS}
          disabled={noFaucet || signing}
          title={failure ? t(failure.reason) : undefined}
          onClick={failure?.signIn && onSignIn ? onSignIn : onEnter}
        >
          {noFaucet
            ? t("No faucet here")
            : signing
              ? t("Confirm in wallet")
              : failure
              ? t(failure.signIn ? "Sign in again" : "Try again")
              : t("Enter the testnet")}
        </button>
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
      </div>
    </OnboardingCard>
  )
}

/**
 * The intro's outline at its own place and size while the page learns the wallet's state or switches network: the
 * rail, the pill, the headline's two lines, the rows and the button, with bars where the words go (laid out but not
 * shown). It never shows the intro itself: a wallet that already entered goes on to its Dashboard without seeing it.
 */
export function TestnetWelcomeSkeleton() {
  const { t } = useTranslation()
  const rows = useGrantRowList()
  return (
    <OnboardingCard aria-busy="true" data-testid="testnet-welcome-skeleton">
      <div aria-hidden className={RAIL_CLASS} />
      <span aria-hidden className={cn(NETWORK_PILL_FRAME_CLASS, "skeleton-shimmer w-36")}>
        <span className="size-[18px] shrink-0" />
      </span>
      <div aria-hidden className={TITLE_CLASS}>
        <SkeletonText>{`${t("Welcome to")} Sepolia`}</SkeletonText>
      </div>
      <div aria-hidden className={SUBTITLE_CLASS}>
        <SkeletonText>{t("Every action is a real transaction with free test tokens.")}</SkeletonText>
      </div>
      <ul aria-hidden className={GRANT_LIST_CLASS}>
        {rows.map((row) => (
          <li key={row.id} className={GRANT_ROW_CLASS}>
            <span className={cn(GRANT_ICON_CLASS, "invisible")}>{row.icon}</span>
            <span className={GRANT_LABEL_CLASS}>
              <SkeletonText>{row.label}</SkeletonText>
            </span>
          </li>
        ))}
      </ul>
      <div aria-hidden className={cn(PRIMARY_CLASS, "skeleton-shimmer bg-field-bottom shadow-none")}>
        <SkeletonText>{t("Enter the testnet")}</SkeletonText>
      </div>
    </OnboardingCard>
  )
}
