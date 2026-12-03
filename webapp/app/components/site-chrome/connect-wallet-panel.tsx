"use client"

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useConfig, useConnect, useConnectors, type Connector } from "wagmi"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { ChevronRight, LoaderCircle, Wallet } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HeaderPanel, HeaderPanelClose, type HeaderPanelVariant } from "./header-panel"

export type ConnectWalletRow = { connector: Connector; tag: "recent" | "detected" }

/** wagmi's id for MetaMask's own connector, whose wallet also announces itself as `io.metamask`. */
const RECENT_ALIASES: Readonly<Record<string, string>> = { metaMask: "io.metamask" }

/**
 * The wallets the panel lists by name: the browser wallets that announced themselves (EIP-6963), which are the only
 * connectors that carry their wallet's own icon. The one used last comes first, marked Recent; the others are marked
 * Detected. Everything else (WalletConnect, Coinbase, a wallet that is not installed) is under Other wallets.
 */
export function connectWalletRows(connectors: readonly Connector[], recentId: string | null): ConnectWalletRow[] {
  const detected = connectors.filter((connector) => connector.type === "injected" && Boolean(connector.icon))
  const recentKey = recentId ? (RECENT_ALIASES[recentId] ?? recentId) : null
  const recent = detected.find((connector) => connector.id === recentKey)
  return [
    ...(recent ? [{ connector: recent, tag: "recent" as const }] : []),
    ...detected.filter((connector) => connector !== recent).map((connector) => ({ connector, tag: "detected" as const })),
  ]
}

/** A wallet's "no" (EIP-1193 code 4001): the row goes back to its tag, with no error. */
function isUserRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const { code, name, message } = error as { code?: unknown; name?: unknown; message?: unknown }
  return code === 4001 || name === "UserRejectedRequestError" || /reject|denied/i.test(String(message ?? ""))
}

/** One wallet row: its icon and name, its tag on the right. */
const WALLET_ROW_CLASS =
  "flex h-12 w-full items-center gap-3 rounded-lg px-3 text-start text-[14px] text-foreground outline-none transition-colors hover:bg-hover focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-60"

/** The links in the terms line, as on the onboarding page. */
const TERMS_LINK_CLASS = "underline underline-offset-2 transition-colors hover:text-foreground"

/**
 * Connect a wallet (H15), in place of the wallet modal: the header's right-anchored panel on desktop, a full-screen
 * sheet on phones. It lists the detected browser wallets and connects one in a click through the same wagmi
 * connectors; Other wallets opens the wallet modal's full list (WalletConnect's QR code, Coinbase, a wallet to
 * install). A connection that lands closes it, and the wallet control then asks for the sign-in signature as before.
 */
export function ConnectWalletPanel({
  variant,
  open,
  onOpenChange,
  onOtherWallets,
  children,
}: {
  variant: HeaderPanelVariant
  open: boolean
  onOpenChange: (open: boolean) => void
  onOtherWallets: () => void
  /** The trigger: the header's Connect button. */
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <HeaderPanel
      variant={variant}
      open={open}
      onOpenChange={onOpenChange}
      trigger={children}
      title={t("Connect a wallet")}
      labelledBy="connect-wallet-title"
      testId="connect-wallet-panel"
    >
      <div className={cn("flex items-center justify-between gap-3 pb-2", variant === "sheet" ? "px-2 pt-2" : "px-4 pt-4")}>
        <h2
          id="connect-wallet-title"
          className={cn("font-medium text-foreground", variant === "sheet" ? "px-2 text-[18px]" : "text-[16px]")}
        >
          {t("Connect a wallet")}
        </h2>
        <HeaderPanelClose variant={variant} onClose={() => onOpenChange(false)} />
      </div>
      <ConnectWalletList onConnected={() => onOpenChange(false)} onOtherWallets={onOtherWallets} />
      <p className="px-4 pb-4 pt-2 text-[12px] leading-4 text-muted-foreground">
        {t("By connecting your wallet, you agree to the")}{" "}
        <a className={TERMS_LINK_CLASS} href={AVANA_EXTERNAL_LINKS.terms} target="_blank" rel="noreferrer">
          {t("Terms & Conditions")}
        </a>{" "}
        {t("and")}{" "}
        <a className={TERMS_LINK_CLASS} href={AVANA_EXTERNAL_LINKS.privacy} target="_blank" rel="noreferrer">
          {t("Privacy Policy")}
        </a>
        .
      </p>
    </HeaderPanel>
  )
}

/** The rows: the detected wallets, then Other wallets. */
export function ConnectWalletList({ onConnected, onOtherWallets }: { onConnected: () => void; onOtherWallets: () => void }) {
  const { t } = useTranslation()
  const connectors = useConnectors()
  const config = useConfig()
  const { connectAsync } = useConnect()
  const [recentId, setRecentId] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  // wagmi keeps the last connector used in its own storage.
  useEffect(() => {
    let live = true
    Promise.resolve(config.storage?.getItem("recentConnectorId"))
      .then((id) => {
        if (live) setRecentId(typeof id === "string" ? id : null)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [config])

  const rows = useMemo(() => connectWalletRows(connectors, recentId), [connectors, recentId])

  const connect = (connector: Connector) => {
    setPending(connector.uid)
    setFailed(null)
    connectAsync({ connector })
      .then(() => onConnected())
      .catch((error: unknown) => {
        if (!isUserRejection(error)) setFailed(connector.uid)
      })
      .finally(() => setPending(null))
  }

  return (
    <ul className="space-y-0.5 px-2" data-testid="connect-wallet-rows">
      {rows.map(({ connector, tag }) => {
        const busy = pending === connector.uid
        return (
          <li key={connector.uid}>
            <button
              type="button"
              disabled={pending !== null}
              onClick={() => connect(connector)}
              className={WALLET_ROW_CLASS}
              data-wallet-tag={tag}
            >
              <img src={connector.icon} alt="" width={32} height={32} className="size-8 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1 truncate">{connector.name}</span>
              {busy ? (
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                  <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
                  {t("Connecting…")}
                </span>
              ) : failed === connector.uid ? (
                <span className="shrink-0 text-[12px] text-destructive">{t("Connection failed")}</span>
              ) : (
                <span className={cn("shrink-0 text-[12px]", tag === "recent" ? "text-brand" : "text-muted-foreground")}>
                  {tag === "recent" ? t("Recent") : t("Detected")}
                </span>
              )}
            </button>
          </li>
        )
      })}
      <li>
        <button type="button" disabled={pending !== null} onClick={onOtherWallets} className={WALLET_ROW_CLASS}>
          <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
            <Wallet className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1 truncate">{t("Other wallets")}</span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>
    </ul>
  )
}
