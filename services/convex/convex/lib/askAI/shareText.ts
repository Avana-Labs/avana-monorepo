// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/** What stands in a shared chat where the owner's address was. */
export const HIDDEN_ADDRESS = "0x••••"

/**
 * Takes the owner's wallet address out of a shared chat's text, whole or shortened ("0x12ab…9f3c", "0x12ab...9f3c").
 * Other addresses (a token, a pool) stay. A guest has no address to hide.
 */
export function withoutOwnerAddress(text: string, ownerSubject: string): string {
  if (!/^0x[0-9a-f]{40}$/i.test(ownerSubject)) return text
  const digits = ownerSubject.slice(2).toLowerCase()
  return text.replace(/0x([0-9a-f]{40})(?![0-9a-f])|0x([0-9a-f]{2,38})(?:…|\.{2,}|\*+|•+)([0-9a-f]{2,38})(?![0-9a-f])/gi, (match, whole, head, tail) => {
    const mine = whole
      ? whole.toLowerCase() === digits
      : digits.startsWith(head.toLowerCase()) && digits.endsWith(tail.toLowerCase())
    return mine ? HIDDEN_ADDRESS : match
  })
}
