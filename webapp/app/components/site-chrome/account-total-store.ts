"use client"

const KEY = "avana.account-button.totals.v1"
const listeners = new Set<() => void>()

function stored(): Record<string, unknown> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>
  } catch {
    return {}
  }
}

export function rememberAddressTotal(address: string | null | undefined, value: number): void {
  if (!address || !Number.isFinite(value)) return
  const id = address.toLowerCase()
  const all = stored()
  if (all[id] === value) return
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: value }))
  } catch {
    // Storage blocked: the button keeps showing the address.
  }
  for (const listener of [...listeners]) listener()
}
