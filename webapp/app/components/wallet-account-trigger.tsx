"use client"

import { forwardRef, type ButtonHTMLAttributes } from "react"
import { getAddress, isAddress } from "viem"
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
  // In its checksum case on the server and in the browser alike: the server's signed-in wallet is lowercase and the
  // wallet's own is checksummed, so the pill read "0x10…de1", then "0x10…De1".
  const shown = isAddress(address, { strict: false }) ? getAddress(address) : address
  // The short address (0x5F19…dc4F), never the USD total, so it always fits.
  const text = label ?? (shown.length > 10 ? `${shown.slice(0, 4)}…${shown.slice(-3)}` : shown)
  return (
    <button
      ref={ref}
      type="button"
      title={title ?? shown}
      aria-label={`${t("Account")}: ${label ?? truncateAddress(address)}`}
      className={cn(chip ? classes.chip : classes.pill, className)}
      {...props}
    >
      <WalletAvatar address={address} className={size === "mobile" ? "size-5" : "size-6"} />
      {size === "mobile" ? null : (
        <>
          {/* An address truncates; words (the Sandbox's label) never cut: short of room, they take a second line. */}
          <span
            className={
              label === undefined ? "min-w-0 truncate font-data tabular-nums" : "line-clamp-2 text-start leading-4"
            }
          >
            {text}
          </span>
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
