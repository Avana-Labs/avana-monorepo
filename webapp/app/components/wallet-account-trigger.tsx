"use client"

import { forwardRef, type ButtonHTMLAttributes } from "react"
import { ChevronDown } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { useAddressTotal } from "@/app/components/site-chrome/account-total-store"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { formatChartValue } from "@/app/components/charts/format"
import { truncateAddress, walletButtonClasses, walletGradient, type WalletControlSize } from "./wallet-control-shared"

type AccountTriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size: WalletControlSize
  address: string
  /** Shown in place of the short address: "Sandbox" on the Sandbox's chip, or the wallet's ENS name. */
  label?: string
  /** The Sandbox's control: frameless like the connected wallet, with a gray hover in place of the cyan one (H17). */
  chip?: boolean
}

/**
 * The header's control for a connected wallet (H16): its avatar, short address and a small chevron, or the Sandbox's
 * chip, opening the account panel. It is as wide as its content, up to the shared cap (WALLET_TRIGGER_WIDTH). The
 * SDK-free control and the wallet SDK's control both render it, so nothing moves when one takes over from the other. It has no menu code of its own: the panel's Radix trigger wraps it, and the chevron turns while it is open.
 */
export const AccountTrigger = forwardRef<HTMLButtonElement, AccountTriggerProps>(function AccountTrigger(
  { size, address, label, chip = false, title, className, ...props },
  ref,
) {
  const { t } = useTranslation()
  const classes = walletButtonClasses(size)
  const total = useAddressTotal(address)
  const showDollarAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  // Uniswap's account button: the wallet's USD total next to its avatar once it is known, the address until then.
  const totalText = total !== undefined && showDollarAmounts ? formatChartValue("usd", total) : null
  const text = totalText ?? label ?? truncateAddress(address)
  // S40: at phone widths the full total is cut off, so it shows compact ("$766.6K") there.
  const compactText =
    totalText !== null && total !== undefined
      ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(total)
      : null
  return (
    <button
      ref={ref}
      type="button"
      title={title ?? address}
      aria-label={`${t("Account")}: ${label ?? truncateAddress(address)}`}
      className={cn(chip ? classes.chip : classes.pill, className)}
      {...props}
    >
      <span
        aria-hidden
        className="size-5 shrink-0 rounded-full ring-1 ring-border"
        style={{ background: walletGradient(address) }}
      />
      <span className={cn("min-w-0 truncate", (totalText !== null || label === undefined) && "font-data tabular-nums")}>
        {compactText ? (
          <>
            <span className="sm:hidden">{compactText}</span>
            <span className="max-sm:hidden">{text}</span>
          </>
        ) : (
          text
        )}
      </span>
      <ChevronDown
        aria-hidden
        data-account-chevron=""
        className="size-3 shrink-0 motion-safe:transition-transform motion-safe:duration-200 group-data-[state=open]/account:rotate-180"
      />
    </button>
  )
})
