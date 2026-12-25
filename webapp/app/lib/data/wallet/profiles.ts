export type WalletIdentity = {
  id: string
  walletAddress: string
}

/** Session id for a visitor with no wallet: empty balances and positions, never persisted. */
export const GUEST_WALLET_ID = "guest-wallet"

const GUEST_IDENTITY: WalletIdentity = {
  id: GUEST_WALLET_ID,
  walletAddress: "0x0000000000000000000000000000000000000000",
}

export function resolveWalletIdentity(walletId?: string): WalletIdentity {
  if (!walletId || walletId === GUEST_WALLET_ID) return GUEST_IDENTITY
  const address = walletId.toLowerCase()
  return { id: address, walletAddress: address }
}
