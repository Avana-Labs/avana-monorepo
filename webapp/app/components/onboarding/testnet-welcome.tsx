"use client"

/* eslint-disable @next/next/no-img-element -- small local token icons at fixed boxes: plain images keep this page,
   which the guest layout ships, free of the token-icon registry */
import { type ComponentPropsWithoutRef, type ReactNode, useEffect, useRef, useState } from "react"
import { Check, ExternalLink, LoaderCircle, X } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { LOGO_UNFOLDS_LOOP, LOGO_UNFOLDS_ONCE, LogoUnfolds } from "@/app/components/motion/logo-unfolds"
import { WalletCtaText } from "@/app/components/wallet-cta-text"
import { SkeletonText } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { grantLineLabel } from "@/app/lib/onboarding/grant-lines"
import { GRANT_ROW_IDS, rowCount, withGrantLines, type GrantRowId, type GrantRowStatus, type GrantRows } from "@/app/lib/onboarding/grant-progress"
import { chainExplorerBase, explorerTxUrl } from "@/app/lib/activity/explorer"
import { type GrantLine, useGrantLines } from "@/app/lib/onboarding/testnet-funding"
import { LIST_CAPTION_CLASS, LIST_TEXT_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import styles from "./onboarding-flow.module.css"
import { localIconSrc } from "@/app/lib/local-asset-icons"

/** Why entering failed, as the page states it, and whether signing in again (not Retry) is what fixes it. */
export type SetupFailure = { reason: string; signIn: boolean }

/** The page around the onboarding: close under the header, so the rail and a grant's whole card fit one screen. */
export function OnboardingFrame({ children }: { children: ReactNode }) {
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] justify-center px-4 pb-10 pt-1 md:px-8 md:pb-12 md:pt-2 lg:min-h-[calc(100dvh-104px-var(--notice-band,0px))]">
      {children}
    </section>
  )
}

export function OnboardingCard({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("mx-auto w-full max-w-[938px] self-start py-2 text-foreground sm:py-3", className)} {...props}>
      {children}
    </div>
  )
}

const RAIL_CLASS = "mb-6 h-1 w-full overflow-hidden rounded-full bg-muted sm:mb-7"
const TITLE_CLASS = "text-[20px] font-medium leading-[1.2] md:text-[22px] tracking-[-0.02em] text-foreground"
const SUBTITLE_CLASS = "mt-2 max-w-[560px] text-[16px] font-normal leading-6 text-muted-foreground"
export const ONBOARDING_PRIMARY_CLASS =
  "mt-7 inline-flex min-h-12 items-center justify-center rounded-full bg-brand px-7 text-[15px] font-semibold text-white shadow-elev-1 transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-field-bottom disabled:text-muted-foreground disabled:shadow-none"
export const ONBOARDING_SECONDARY_CLASS =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-field-bottom px-7 text-[15px] font-semibold text-foreground transition-colors hover:bg-hover"
export const ONBOARDING_CARD_BOX_CLASS = "mt-6 max-w-[560px] overflow-hidden rounded-radius-xl border border-border bg-background"
const GRANT_LIST_CLASS = "mt-6 max-w-[460px] space-y-3.5"
const GRANT_ROW_CLASS = "flex items-center gap-3"
const GRANT_ICON_CLASS = "flex w-9 shrink-0 items-center"
const GRANT_LABEL_CLASS = "min-w-0 flex-1 text-[15px] font-medium leading-6"
const TERMS_CLASS = "mt-5 max-w-[460px] text-[12px] leading-[18px]"

/** While running, the fill creeps on by itself toward the next step (never past `cap`), so a long wait for a block still moves; a step that lands jumps it to its share. */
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

/** The rail across the top: it fills as the funds arrive; while they are on their way the fill creeps and shimmers, so the page never reads as stuck. */
function ProgressRail({
  pct,
  running = false,
  cap = pct,
  thick = false,
}: {
  pct: number
  running?: boolean
  cap?: number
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
      <div
        className="relative h-full overflow-hidden rounded-full bg-brand transition-[width] duration-700 ease-out"
        style={{ width: `${shown}%` }}
      >
        {running ? <span className={styles.sweep} /> : null}
      </div>
    </div>
  )
}

export function Headline({ title, line, center = false }: { title: string; line?: string; center?: boolean }) {
  return (
    <>
      <h1 className={TITLE_CLASS}>{title}</h1>
      {line ? <p className={cn(SUBTITLE_CLASS, center && "mx-auto")}>{line}</p> : null}
    </>
  )
}

function TokenImage({ symbol, className }: { symbol: string; className?: string }) {
  return (
    <img
      src={localIconSrc(`/asset-icons/${symbol}.png`)}
      alt=""
      width={24}
      height={24}
      className={cn("size-6 shrink-0 rounded-full object-contain", className)}
    />
  )
}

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

function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return <span className="shrink-0 font-data text-[12px] tabular-nums text-muted-foreground">{Math.max(0, Math.round((now - from) / 1000))}s</span>
}

const ICON_FILE: Readonly<Record<string, string>> = { link: "chainlink" }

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

/** The rail's fill while the funds arrive: a fifth at the click, then a share per received line; never full before done. */
function fundingPct(progress: GrantRows | null, lines: readonly GrantLine[]): number {
  if (!progress) return 20
  const share =
    lines.length > 0
      ? lines.filter((entry) => entry.phase === "confirmed").length / lines.length
      : GRANT_ROW_IDS.filter((id) => progress[id] === "done").length / GRANT_ROW_IDS.length
  return 20 + Math.round(share * 72)
}

const NOTHING_YET: GrantRows = { gas: "waiting", tokens: "pending", positions: "pending" }

/** It never speaks of LPs still on their way or missing: they are sent, and sent again, in the background. */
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
  question,
  finishing = false,
  enterLabel = "Enter the testnet",
}: {
  mode: NetworkModeId | null
  onEnter: () => void
  enterLabel?: "Enter the testnet" | "Get Started"
  busy?: boolean
  /** The last click's failure: the intro returns and its button retries (or signs in again). */
  failure?: SetupFailure | null
  onSignIn?: () => void
  /** A sign-in signature waits in the wallet: the button says so. */
  signing?: boolean
  progress?: GrantRows | null
  complete?: boolean
  noFaucet?: boolean
  question?: { title: string; card: ReactNode }
  /** The questions are done and the funds are still on their way: the logo turns until they are in. */
  finishing?: boolean
}) {
  const { t } = useTranslation()
  const connects = enterLabel === "Get Started" && !failure && !noFaucet
  const network = mode && mode !== "sandbox" ? mode : null
  const networkMode = networkModeFor(network ?? "ethereum-sepolia")
  const networkName = networkMode.shortLabel ?? networkMode.label
  const rows = useGrantRowList()
  const asking = Boolean(question) && !complete
  const screen = complete
    ? "complete"
    : finishing && !failure && !noFaucet
      ? "finishing"
      : asking || ((busy || rawProgress) && !failure && !noFaucet)
        ? "entering"
        : "welcome"
  const liveLines = useGrantLines()
  const progress = rawProgress ? withGrantLines(rawProgress, liveLines) : rawProgress
  const allReceived = progress ? rows.every((row) => progress[row.id] === "done") : false
  const activeLine = liveLines.find((entry) => entry.phase === "sending" || entry.phase === "sent")
  // Its fade-in held the server-rendered card at the start of the animation until the page's first animation frame, so a guest's /umbrella or /portfolio sat faded for seconds while the page hydrated (8 s on the dev server).
  const [firstScreen] = useState(screen)
  const reveal = screen === firstScreen ? undefined : styles.reveal
  // A logo that turned while the funds arrived keeps turning on the welcome, never starts over.
  const [turning, setTurning] = useState(false)
  if (screen === "finishing" && !turning) setTurning(true)
  useEffect(() => {
    if (screen !== "entering") return
    new Image().src = LOGO_UNFOLDS_ONCE
    new Image().src = LOGO_UNFOLDS_LOOP
  }, [screen])

  if (screen === "complete" || screen === "finishing") {
    const done = screen === "complete"
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state={screen} className="flex min-h-[calc(100dvh-13rem)] flex-col justify-center self-center text-center">
        <div
          key="opening"
          className={cn("pb-16", reveal)}
          role="status"
          aria-busy={done ? undefined : true}
          data-testid={done ? "onboarding-opening" : "onboarding-finishing"}
        >
          <LogoUnfolds once={!turning} className="h-48 w-[341px] sm:h-60 sm:w-[427px]" />
          <h1 className="text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-foreground md:text-[30px]">
            {done ? t("Welcome to {network}").replace("{network}", networkName) : t("Almost there…")}
          </h1>
        </div>
      </OnboardingCard>
    )
  }

  if (screen === "entering") {
    const pct = fundingPct(progress, liveLines)
    const moving = !asking
    // One title that says what is happening now: the setup, each token and LP as it is sent, or the question being asked. Between two lines it names the next one, so it never falls back or names one already in.
    const next = activeLine ?? (liveLines.some((entry) => entry.phase === "confirmed") ? liveLines.find((entry) => entry.phase === "queued") : undefined)
    const title = asking
      ? question!.title
      : allReceived
        ? t("Almost there…")
        : next
          ? `${t("Sending")} ${grantLineLabel(next.line, t).name}…`
          : t("Setting up your wallet")
    return (
      <OnboardingCard data-testid="testnet-welcome" data-state={asking ? "questions" : "entering"}>
        {/* During the questions the rail stands still and only fills as the funds land: nothing moves on Continue. */}
        <ProgressRail
          pct={moving ? (allReceived ? 96 : pct) : allReceived ? 100 : pct}
          cap={moving ? (allReceived ? 99 : Math.min(96, pct + 22)) : 100}
          running={moving}
          thick
        />
        {/* A question is a form, not a status: only the funding's own title and card are read out as they change. */}
        <div key="entering" className={reveal} {...(asking ? {} : { role: "status", "aria-busy": true })}>
          <h1 key={asking ? "question" : title} className={cn(TITLE_CLASS, !asking && "text-swap-in")}>
            {title}
          </h1>
          {asking ? question!.card : <GrantProgressCard rows={progress ?? NOTHING_YET} lines={liveLines} chainId={networkMode.chainId} />}
        </div>
      </OnboardingCard>
    )
  }

  return (
    <OnboardingCard data-testid="testnet-welcome" data-state="welcome">
      <ProgressRail pct={10} />
      <div key="welcome" className={reveal}>
        <Headline
          title={failure ? t("Not finished yet") : t("Try Avana on {network}").replace("{network}", networkMode.label)}
          line={failure ? t(failure.reason) : t("Test the whole platform with risk-free test tokens, as many transactions as you like. If you have any feedback, let us know.")}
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
          onClick={() => (failure?.signIn && onSignIn ? onSignIn : onEnter)()}
        >
          {noFaucet
            ? t("No faucet here")
            : signing
              ? t("Confirm in wallet")
              : failure
              ? t(failure.signIn ? "Sign in again" : "Try again")
              : connects
                ? <WalletCtaText size="desktop" />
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

/** It never shows the intro itself: a wallet that already entered goes on to its Dashboard without seeing it. */
export function TestnetWelcomeSkeleton() {
  const { t } = useTranslation()
  const rows = useGrantRowList()
  return (
    <OnboardingCard aria-busy="true" data-testid="testnet-welcome-skeleton">
      <div aria-hidden className={RAIL_CLASS} />
      <div aria-hidden className={TITLE_CLASS}>
        <SkeletonText>{t("Try Avana on {network}").replace("{network}", "Ethereum Sepolia")}</SkeletonText>
      </div>
      <div aria-hidden className={SUBTITLE_CLASS}>
        <SkeletonText>{t("Test the whole platform with risk-free test tokens, as many transactions as you like. If you have any feedback, let us know.")}</SkeletonText>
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
