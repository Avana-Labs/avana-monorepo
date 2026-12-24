"use client"

/* eslint-disable @next/next/no-img-element -- small local token icons at fixed boxes: plain images keep this page,
   which the guest layout ships, free of the token-icon registry */
import { playDistortionWave } from "@/app/lib/motion/distortion-wave"
import Link from "next/link"
import { type ComponentPropsWithoutRef, type ReactNode, useEffect, useRef, useState } from "react"
import { Check, ExternalLink, LoaderCircle, X } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { WalletCtaText } from "@/app/components/wallet-cta-text"
import { NetworkIcon } from "@/app/components/site-chrome/chrome-triggers"
import { SkeletonText } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { grantLineLabel } from "@/app/lib/onboarding/grant-lines"
import { GRANT_ROW_IDS, rowCount, withGrantLines, type GrantRowId, type GrantRowStatus, type GrantRows } from "@/app/lib/onboarding/grant-progress"
import { chainExplorerBase, explorerTxUrl } from "@/app/lib/activity/explorer"
import { lastLpLine, type LpGreeting } from "@/app/lib/onboarding/last-lp-line"
import { type GrantLine, useGrantLines } from "@/app/lib/onboarding/testnet-funding"
import { LIST_CAPTION_CLASS, LIST_TEXT_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import styles from "./onboarding-flow.module.css"

/** Why entering failed, as the page states it, and whether signing in again (not Retry) is what fixes it. */
export type SetupFailure = { reason: string; signIn: boolean }

/** The page around the onboarding: close under the header, so the rail and a grant's whole card fit one screen (S7-04). */
export function OnboardingFrame({ children }: { children: ReactNode }) {
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-10 pt-1 md:px-8 md:pb-12 md:pt-2 lg:min-h-[calc(100dvh-5rem)]">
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
    <div className={cn("mx-auto w-full max-w-[938px] self-start py-2 text-foreground sm:py-3", className)} {...props}>
      {children}
    </div>
  )
}

const RAIL_CLASS = "mb-6 h-1 w-full overflow-hidden rounded-full bg-muted sm:mb-7"
const TITLE_CLASS = "mt-4 text-[26px] font-medium leading-tight tracking-[-0.02em] text-foreground md:text-[28px]"
/** The first screen's title: a smaller headline than the funding steps' 26-28px, 20px on a phone and 22px from 768px. */
const WELCOME_TITLE_CLASS =
  "mt-4 text-[20px] font-medium leading-[1.2] md:text-[22px] tracking-[-0.02em] text-foreground"
const SUBTITLE_CLASS = "mt-2 max-w-[560px] text-[16px] font-normal leading-6 text-muted-foreground"
export const ONBOARDING_PRIMARY_CLASS =
  "mt-7 inline-flex min-h-12 items-center justify-center rounded-full bg-brand px-7 text-[15px] font-semibold text-white shadow-elev-1 transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-field-bottom disabled:text-muted-foreground disabled:shadow-none"
export const ONBOARDING_SECONDARY_CLASS =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-field-bottom px-7 text-[15px] font-semibold text-foreground transition-colors hover:bg-hover"
/**
 * The box of the card under the funding screen's headline: the grant's rows, and each question asked while the LPs
 * arrive. One class for all of them, so the card keeps its place and width from step to step (S7-04).
 */
export const ONBOARDING_CARD_BOX_CLASS = "mt-6 max-w-[560px] overflow-hidden rounded-radius-xl border border-border bg-background"
/** The small moving line between the headline and the card, and the bar that holds its place once nothing is sent. */
const STILL_LINE_CLASS = "mt-2 text-[13px] italic text-brand"
const GRANT_LIST_CLASS = "mt-6 max-w-[460px] space-y-3.5"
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
function ProgressRail({
  pct,
  running = false,
  cap = pct,
  thick = false,
}: {
  pct: number
  running?: boolean
  cap?: number
  /** Keeps the running rail's height once it stops, so nothing under it moves. */
  thick?: boolean
}) {
  const shown = useCreep(pct, running, cap)
  return (
    <div
      aria-hidden="true"
      className={cn(RAIL_CLASS, (running || thick) && "relative h-1.5")}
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
function Headline({ title, line, titleClass = TITLE_CLASS }: { title: string; line: string; titleClass?: string }) {
  return (
    <>
      <h1 className={titleClass}>{title}</h1>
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
      label: t("Test tokens"),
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
  if (status === "failed") return <X aria-hidden="true" className="size-4 shrink-0 text-rose-500" strokeWidth={2.75} />
  return <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-[1.5px] border-muted-foreground/40" />
}

/** Seconds since `from`, ticking once a second. */
function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return <span className="shrink-0 font-data text-[12px] tabular-nums text-muted-foreground">{Math.max(0, Math.round((now - from) / 1000))}s</span>
}

/** Icons whose file is not named by the token's symbol. */
const ICON_FILE: Readonly<Record<string, string>> = { link: "chainlink" }

/** A line's token, or an LP's two tokens, in the summary rows' icon column. */
function LineIcon({ symbols }: { symbols: readonly string[] }) {
  return (
    <span aria-hidden="true" className={cn(GRANT_ICON_CLASS, "-space-x-2")}>
      {symbols.map((symbol) => {
        const file = symbol.toLowerCase()
        return <TokenImage key={symbol} symbol={ICON_FILE[file] ?? file} className="size-5 ring-2 ring-background" />
      })}
    </span>
  )
}

const PHASE_STATUS: Record<GrantLine["phase"], GrantRowStatus> = {
  queued: "pending",
  sending: "waiting",
  sent: "waiting",
  confirmed: "done",
  failed: "failed",
}

/** One line of the grant: its tokens, its name, where it is and how it stands, and its transaction. */
function GrantLiveLine({ entry, explorerBase }: { entry: GrantLine; explorerBase: string | null }) {
  const { t } = useTranslation()
  const { name, venue, symbols } = grantLineLabel(entry.line, t)
  const href = entry.txHash && explorerBase ? explorerTxUrl(explorerBase, entry.txHash) : null
  const state =
    entry.phase === "confirmed"
      ? t("Received")
      : entry.phase === "failed"
        ? t(entry.reason ?? "Not received")
        : entry.phase === "sent"
          ? t("Waiting for a block")
          : entry.phase === "sending"
            ? t("Sending…")
            : t("Pending")
  const open = entry.phase === "sending" || entry.phase === "sent"
  return (
    <li className="flex min-h-[46px] items-center gap-3 py-1.5" data-testid="grant-live-line" data-phase={entry.phase}>
      <LineIcon symbols={symbols} />
      <span className="min-w-0 flex-1">
        <span className={cn("block", LIST_TEXT_CLASS)}>{name}</span>
        <span className={cn("block", LIST_CAPTION_CLASS, "mt-0")}>{venue ? `${venue} · ${state}` : state}</span>
      </span>
      {open && entry.startedAt ? <Elapsed from={entry.startedAt} /> : null}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("View on Etherscan")}
          className="tap-area relative shrink-0 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      ) : null}
      <GrantStatusIcon status={PHASE_STATUS[entry.phase]} />
    </li>
  )
}

/**
 * The faucet's lines, each with its state, seconds and transaction (B1b): about seven rows, the rest scrolls inside the
 * card (S7-04). The list follows the line being sent, then the first one that failed, until the person scrolls it.
 */
function GrantLiveLines({ lines, chainId }: { lines: readonly GrantLine[]; chainId?: number }) {
  const { t } = useTranslation()
  const list = useRef<HTMLOListElement>(null)
  const held = useRef(false)
  const open = lines.findIndex((entry) => entry.phase === "sending" || entry.phase === "sent")
  const target = open >= 0 ? open : lines.findIndex((entry) => entry.phase === "failed")
  useEffect(() => {
    const box = list.current
    const row = box?.children[target] as HTMLElement | undefined
    if (!box || !row || held.current) return
    // The list alone moves, never the page; one row before the target stays in view.
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    box.scrollTo?.({ top: row.offsetTop - row.offsetHeight, behavior: smooth ? "smooth" : "auto" })
  }, [target])
  const hold = () => {
    held.current = true
  }
  const explorerBase = chainId ? chainExplorerBase(chainId, undefined) : null
  return (
    <ol
      ref={list}
      tabIndex={0}
      aria-label={t("Test tokens and LP positions")}
      onWheel={hold}
      onTouchMove={hold}
      onPointerDown={hold}
      onKeyDown={hold}
      className="relative max-h-[340px] divide-y divide-border/60 overflow-y-auto overscroll-contain border-t border-border px-4"
      data-testid="grant-live-lines"
    >
      {lines.map((entry) => (
        <GrantLiveLine key={entry.line} entry={entry} explorerBase={explorerBase} />
      ))}
    </ol>
  )
}

/** The grant's card: what a wallet receives, one row each with how much of it is in, over the faucet's own lines. */
function GrantProgressCard({ rows, lines, chainId }: { rows: GrantRows; lines: readonly GrantLine[]; chainId?: number }) {
  const { t } = useTranslation()
  const list = useGrantRowList()
  return (
    <div className={ONBOARDING_CARD_BOX_CLASS} data-testid="grant-card">
      <ul aria-live="polite" className="space-y-3 px-4 py-3.5">
        {list.map((row) => {
          const status = rows[row.id]
          const count = rowCount(lines, row.id)
          return (
            <li key={row.id} className={GRANT_ROW_CLASS} data-testid={`grant-row-${row.id}`} data-status={status}>
              <span aria-hidden="true" className={GRANT_ICON_CLASS}>
                {row.icon}
              </span>
              <span className={cn(GRANT_LABEL_CLASS, status === "pending" ? "text-muted-foreground" : "text-foreground")}>{row.label}</span>
              {count && count.total > 1 ? (
                <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
                  {count.done}/{count.total}
                </span>
              ) : null}
              <GrantStatusIcon status={status} />
              <span className="sr-only">
                {status === "done" ? t("Received") : status === "waiting" ? t("Sending…") : status === "failed" ? t("Not received") : t("Pending")}
              </span>
            </li>
          )
        })}
      </ul>
      {lines.length > 0 ? <GrantLiveLines lines={lines} chainId={chainId} /> : null}
    </div>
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
    <p key={i} className={cn(STILL_LINE_CLASS, styles.reveal)} data-testid="onboarding-still-working">
      {line}
    </p>
  )
}

/** The rail's fill while the funds arrive: a fifth at the click, then a share per received line; never full before done. */
function fundingPct(progress: GrantRows | null, lines: readonly GrantLine[]): number {
  if (!progress) return 20
  const share =
    lines.length > 0
      ? lines.filter((entry) => entry.phase === "confirmed").length / lines.length
      : GRANT_ROW_IDS.filter((id) => progress[id] === "done").length / GRANT_ROW_IDS.length
  return 20 + Math.round(share * 72)
}

/** The rows between the click and the first read. */
const NOTHING_YET: GrantRows = { gas: "waiting", tokens: "pending", positions: "pending" }

/**
 * The testnet's onboarding, three screens in one place (Josue, 8 Dec 2026): the intro with one button; once clicked, a
 * live screen that follows the funds into the wallet row by row while the rail fills and sweeps; then the done screen
 * that opens the app, with the LPs still on their way or missing under it. A failure says why in plain words, keeps the
 * list of what did arrive, and its button names the fix.
 *
 * The done screen (Josue, 21 Dec 2026): a ring opens out from the check mark once every fund is in; while the last LPs
 * are still coming its line greets the wallet by its name and DEX (`lastLpLine`) and the wallet goes in all the same.
 */
export function TestnetWelcome({
  mode,
  onEnter,
  busy = false,
  failure = null,
  onSignIn,
  progress: rawProgress = null,
  complete = false,
  onRetryMissing,
  noFaucet = false,
  signing = false,
  connecting = false,
  questions,
  sending = false,
  greeting = null,
  enterLabel = "Enter the testnet",
}: {
  mode: NetworkModeId | null
  onEnter: () => void
  /** The intro button's words: a guest's click connects first, so it reads as every other connect button. */
  enterLabel?: "Enter the testnet" | "Connect wallet"
  /** The click is being worked on: the funding screen shows. */
  busy?: boolean
  /** The last click's failure: the intro returns and its button retries (or signs in again). */
  failure?: SetupFailure | null
  onSignIn?: () => void
  /** A sign-in signature waits in the wallet: the button says so. */
  signing?: boolean
  /** A guest's click is opening the wallet modal, or it is open: "Connecting…", as the header says (Josue, 24 Dec). */
  connecting?: boolean
  /** Each row's state after the click, from the wallet's balances; null before it. */
  progress?: GrantRows | null
  /** The setup finished and the funds are in: the done screen opens the app. */
  complete?: boolean
  /** Asks the faucet again for the lines that did not arrive; given once it has answered with some missing. */
  onRetryMissing?: () => void
  /** This deployment has no faucet: the button says so and stays off. */
  noFaucet?: boolean
  /**
   * A question to answer while the LP positions arrive (the wallet's name and settings, then its DEXs): its card takes
   * the grant card's place on the funding screen. The rail, the pills and the headline above it stay as they are and
   * keep following the funds, so the card never moves (S7-04).
   */
  questions?: ReactNode
  /** The faucet is still sending: the funding screen keeps moving over a question, and the done screen says more is coming. */
  sending?: boolean
  /** The wallet's name and DEXs, for the done screen's line while its last LPs are still coming. */
  greeting?: LpGreeting | null
}) {
  const { t } = useTranslation()
  const network = mode && mode !== "sandbox" ? mode : null
  const networkMode = networkModeFor(network ?? "ethereum-sepolia")
  const networkName = networkMode.shortLabel ?? networkMode.label
  const rows = useGrantRowList()
  const asking = Boolean(questions) && !complete
  const screen = complete ? "complete" : asking || ((busy || rawProgress) && !failure && !noFaucet) ? "entering" : "welcome"
  const liveLines = useGrantLines()
  const progress = rawProgress ? withGrantLines(rawProgress, liveLines) : rawProgress
  const allReceived = progress ? rows.every((row) => progress[row.id] === "done") : false
  const activeLine = liveLines.find((entry) => entry.phase === "sending" || entry.phase === "sent")
  // The screen the card first paints is shown as served; only a later screen fades in. Its fade-in held the
  // server-rendered card at the start of the animation until the page's first animation frame, so a guest's /umbrella
  // or /portfolio sat faded for seconds while the page hydrated (8 s on the dev server).
  const [firstScreen] = useState(screen)
  const reveal = screen === firstScreen ? undefined : styles.reveal

  if (screen === "complete") {
    const missing = Boolean(onRetryMissing)
    const arriving = !missing && Boolean(sending || activeLine || liveLines.some((entry) => entry.phase === "queued"))
    const allIn = !missing && !arriving
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state="complete">
        <ProgressRail pct={100} />
        <div key="complete" className={reveal}>
          <span
            className={cn("flex size-12 items-center justify-center rounded-full bg-emerald-500 text-white", allIn && styles.ring)}
            data-testid="onboarding-done-check"
            data-ring={allIn || undefined}
          >
            <Check aria-hidden="true" className="size-6" strokeWidth={3} />
          </span>
          <Headline
            title={`${t("You're now on")} ${networkName}`}
            line={
              missing
                ? t("Some LP positions did not arrive. Enter now, or try again.")
                : arriving
                  ? lastLpLine(t, greeting)
                  : t("Your test funds are in your wallet.")
            }
          />
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href="/" className={cn(ONBOARDING_PRIMARY_CLASS, "mt-0")}>
              {t("Enter the platform")}
            </Link>
            {onRetryMissing ? (
              <button type="button" onClick={onRetryMissing} className={ONBOARDING_SECONDARY_CLASS}>
                {t("Try again")}
              </button>
            ) : null}
          </div>
          {(missing || arriving) && progress ? <GrantProgressCard rows={progress} lines={liveLines} chainId={networkMode.chainId} /> : null}
        </div>
      </OnboardingCard>
    )
  }

  if (screen === "entering") {
    const pct = fundingPct(progress, liveLines)
    // Under a question the screen moves only while the faucet still sends; its parts then stand still in their places.
    const moving = !asking || sending
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state={asking ? "questions" : "entering"}>
        <ProgressRail
          pct={moving ? (allReceived ? 96 : pct) : 100}
          cap={moving ? (allReceived ? 99 : Math.min(96, pct + 22)) : 100}
          running={moving}
          thick
        />
        {/* A question is a form, not a status: only the funding's own card is read out as it changes. */}
        <div key="entering" className={reveal} {...(asking ? {} : { role: "status", "aria-busy": true })}>
          <div className="flex min-h-7 items-center gap-2">
            {network ? <NetworkPill mode={network} /> : null}
            {moving ? (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-brand/10 px-3 text-[12px] font-semibold text-brand" data-testid="onboarding-processing">
                <span aria-hidden className="size-1.5 rounded-full bg-brand motion-safe:animate-pulse" />
                {t("Processing…")}
              </span>
            ) : null}
          </div>
          <Headline
            title={t("Setting up your wallet")}
            line={
              !moving
                ? t(onRetryMissing ? "Some of your test funds did not arrive." : "Your test funds are in your wallet.")
                : allReceived
                  ? t("Almost there…")
                  : activeLine
                    ? `${t("Sending")} ${grantLineLabel(activeLine.line, t).name}…`
                    : t("Sending your test funds…")
            }
          />
          {moving ? (
            <StillWorking />
          ) : (
            <p aria-hidden className={STILL_LINE_CLASS}>
              &nbsp;
            </p>
          )}
          {asking ? questions : <GrantProgressCard rows={progress ?? NOTHING_YET} lines={liveLines} chainId={networkMode.chainId} />}
        </div>
      </OnboardingCard>
    )
  }

  return (
    <OnboardingCard data-testid="testnet-welcome" data-state="welcome">
      <ProgressRail pct={10} />
      <div key="welcome" className={reveal}>
        {network ? <NetworkPill mode={network} /> : null}
        <Headline
          title={failure ? t("Not finished yet") : t("Try Avana {network}").replace("{network}", networkName)}
          titleClass={failure ? undefined : WELCOME_TITLE_CLASS}
          line={failure ? t(failure.reason) : t("Every action is a real transaction with free test tokens.")}
        />
        {failure ? null : (
          <ul className={GRANT_LIST_CLASS}>
            {rows.map((row) => (
              <li key={row.id} className={GRANT_ROW_CLASS} data-testid={`grant-row-${row.id}`} data-status="listed">
                <span aria-hidden="true" className={GRANT_ICON_CLASS}>
                  {row.icon}
                </span>
                <span className={cn(GRANT_LABEL_CLASS, "text-foreground")}>{row.label}</span>
              </li>
            ))}
          </ul>
        )}
        {/* The headline says what went wrong; the button names the fix and makes it. */}
        <button
          type="button"
          data-testid="onboarding-button"
          className={ONBOARDING_PRIMARY_CLASS}
          disabled={noFaucet || signing}
          onClick={(event) => {
            // Entering sends the cyan distortion wave out from the button (Josue, 22 Dec). A guest's click opens the wallet
            // modal instead, and the wave warped the page behind it (Josue, 23 Dec): it plays only when entering.
            if (!failure && enterLabel === "Enter the testnet") void playDistortionWave(event.currentTarget)
            ;(failure?.signIn && onSignIn ? onSignIn : onEnter)()
          }}
        >
          {noFaucet
            ? t("No faucet here")
            : signing
              ? t("Confirm in wallet")
              : failure
              ? t(failure.signIn ? "Sign in again" : "Try again")
              : enterLabel === "Connect wallet"
                ? <WalletCtaText size="desktop" connecting={connecting} />
                : t(enterLabel)}
        </button>
        {failure && progress ? <GrantProgressCard rows={progress} lines={liveLines} chainId={networkMode.chainId} /> : null}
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
      <div aria-hidden className={WELCOME_TITLE_CLASS}>
        <SkeletonText>{t("Try Avana {network}").replace("{network}", "Sepolia")}</SkeletonText>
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
      <div aria-hidden className={cn(ONBOARDING_PRIMARY_CLASS, "skeleton-shimmer bg-field-bottom shadow-none")}>
        <SkeletonText>{t("Enter the testnet")}</SkeletonText>
      </div>
    </OnboardingCard>
  )
}
