"use client"

import { forwardRef, type ButtonHTMLAttributes } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { truncateAddress, walletButtonClasses, walletGradient, type WalletControlSize } from "./wallet-control-shared"

type AccountTriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size: WalletControlSize
  address: string
  /** Shown in place of the short address: "Sandbox" on the Sandbox's chip, or the wallet's ENS name. */
  label?: string
  /** The Sandbox's framed chip, in place of the bare avatar and address. */
  chip?: boolean
}

/**
 * The header's control for a connected wallet (H15): its avatar and short address, or the Sandbox's chip, opening the
 * account panel. The SDK-free control and the wallet SDK's control both render it, so nothing moves when one takes
 * over from the other. It has no menu code of its own: the panel's Radix trigger wraps it.
 */
export const AccountTrigger = forwardRef<HTMLButtonElement, AccountTriggerProps>(function AccountTrigger(
  { size, address, label, chip = false, title, className, ...props },
  ref,
) {
  const { t } = useTranslation()
  const classes = walletButtonClasses(size)
  const text = label ?? truncateAddress(address)
  return (
    <button
      ref={ref}
      type="button"
      title={title ?? address}
      aria-label={`${t("Account")}: ${text}`}
      className={cn(chip ? classes.chip : classes.pill, className)}
      {...props}
    >
      <span
        aria-hidden
        className="size-5 shrink-0 rounded-full ring-1 ring-border"
        style={{ background: walletGradient(address) }}
      />
      <span className={cn("min-w-0 truncate", label === undefined && "font-data tabular-nums")}>{text}</span>
    </button>
  )
})
