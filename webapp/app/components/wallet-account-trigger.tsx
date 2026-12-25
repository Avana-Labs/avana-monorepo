"use client"

import { forwardRef, type ButtonHTMLAttributes } from "react"
import { ChevronDown } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { truncateAddress, walletButtonClasses, type WalletControlSize } from "./wallet-control-shared"
import { WalletAvatar } from "./wallet-avatar"

type AccountTriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size: WalletControlSize
  address: string
  label?: string
  chip?: boolean
}

export const AccountTrigger = forwardRef<HTMLButtonElement, AccountTriggerProps>(function AccountTrigger(
  { size, address, label, chip = false, title, className, ...props },
  ref,
) {
  const { t } = useTranslation()
  const classes = walletButtonClasses(size)
  // The short address (0x5F19…dc4F), never the USD total, so it always fits.
  const text = label ?? (address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-3)}` : address)
  return (
    <button
      ref={ref}
      type="button"
      title={title ?? address}
      aria-label={`${t("Account")}: ${label ?? truncateAddress(address)}`}
      className={cn(chip ? classes.chip : classes.pill, className)}
      {...props}
    >
      <WalletAvatar address={address} className={size === "mobile" ? "size-5" : "size-6"} />
      {size === "mobile" ? null : (
        <>
          <span className={cn("min-w-0 truncate", label === undefined && "font-data tabular-nums")}>{text}</span>
          <ChevronDown
        aria-hidden
        data-account-chevron=""
            className="ml-1 size-3 shrink-0 motion-safe:transition-transform motion-safe:duration-200 group-data-[state=open]/account:rotate-180"
          />
        </>
      )}
    </button>
  )
})
