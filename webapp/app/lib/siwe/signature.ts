import { createPublicClient, http, recoverMessageAddress, type Address, type Hex } from "viem"
import { chainKey } from "@/app/lib/chains"
import { serverRpcUrls } from "@/app/lib/web3/server-rpc"

type SignatureInput = { address: Address; message: string; signature: Hex; chainId: number }
type VerifySmartAccountSignature = (input: SignatureInput) => Promise<boolean>

/**
 * A smart account's signature is judged by its own contract, on the chain the message names: the same address can hold
 * another person's contract on another chain. The node that runs the check decides who signs in, so two unrelated nodes
 * must both say yes: one node that lies, or is taken over, cannot open anyone's account.
 */
async function verifySmartAccountSignature({ chainId, ...input }: SignatureInput) {
  const key = chainKey(chainId)
  const nodes = key ? serverRpcUrls(key).slice(0, 2) : []
  if (nodes.length < 2) return false
  const answers = await Promise.all(nodes.map((url) => createPublicClient({ transport: http(url, { timeout: 8_000 }) }).verifyMessage(input)))
  return answers.every((valid) => valid === true)
}

/**
 * Verify both ordinary EOA signatures and ERC-1271/ERC-6492 smart-account signatures.
 * Keep the recovery-only path first so injected wallets do not depend on an RPC request.
 */
export async function verifySiweSignature(
  input: SignatureInput,
  verifySmartAccount: VerifySmartAccountSignature = verifySmartAccountSignature,
): Promise<boolean> {
  try {
    const recovered = await recoverMessageAddress({
      message: input.message,
      signature: input.signature,
    })
    if (recovered.toLowerCase() === input.address.toLowerCase()) return true
  } catch {
    // Contract-account signatures are not recoverable as an EOA; verify them on-chain.
  }

  try {
    return await verifySmartAccount(input)
  } catch {
    return false
  }
}
