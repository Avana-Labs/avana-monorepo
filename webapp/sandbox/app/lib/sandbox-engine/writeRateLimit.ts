/**
 * Write guard for wallet-scoped sandbox mutations.
 *
 * The hosted backend rate-limited writes per wallet. The sandbox now runs in the visitor's own
 * tab against their own session state, so there is nothing shared to protect; this keeps the
 * call sites unchanged and only performs the wallet check.
 */
import type { MutationCtx } from "./_generated/server"
import { requireSandboxWallet } from "./sandbox/auth"

export async function consumeWriteBudget(_ctx: MutationCtx, _key: string): Promise<void> {}

export async function requireSandboxWalletForWrite(ctx: MutationCtx, requestedWallet: string): Promise<string> {
  return requireSandboxWallet(ctx, requestedWallet)
}
