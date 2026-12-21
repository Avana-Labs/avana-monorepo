import "server-only"
import { formatUnits, getAddress, type Address, type Hex } from "viem"
import { mintData, tokenBalance, tokenMinter, transferData, type Rpc } from "./chain"

/**
 * Where the faucet wallet gets each token it gives. A test token it is the minter of (TestToken.MINTER) is minted. Any
 * other token comes from the stock the faucet wallet holds: the deployer, the test tokens' minter, mints a stock to the
 * faucet wallet once (webapp/scripts/faucet-stock.mjs), so the deployer's key never sits with the app. One TokenSupply
 * serves one grant: it counts what the grant's earlier lines already took from the stock, so two lines never spend the
 * same tokens.
 */

export interface SupplyItem {
  readonly address: Address
  readonly symbol: string
  readonly decimals: number
  readonly amount: bigint
}

/** A transaction the faucet wallet sends to supply a token. */
export interface SupplyTx {
  readonly to: Address
  readonly data: Hex
}

export class TokenSupply {
  private readonly minted = new Map<Address, boolean>()
  private readonly taken = new Map<Address, bigint>()
  private readonly stock = new Map<Address, bigint>()

  constructor(
    private readonly rpc: Rpc,
    private readonly faucet: Address,
  ) {}

  private async mints(token: Address): Promise<boolean> {
    let mints = this.minted.get(token)
    if (mints === undefined) {
      const minter = await tokenMinter(this.rpc, token)
      mints = minter !== null && getAddress(minter) === getAddress(this.faucet)
      this.minted.set(token, mints)
    }
    return mints
  }

  /** The faucet wallet's stock at the grant's start: read once, since a later read already counts what was sent. */
  private async stockOf(token: Address): Promise<bigint> {
    let held = this.stock.get(token)
    if (held === undefined) {
      held = await tokenBalance(this.rpc, token, this.faucet)
      this.stock.set(token, held)
    }
    return held
  }

  /**
   * The transactions that put every item at `recipient`: a mint for a token the faucet wallet mints; a transfer from
   * the stock otherwise, or nothing when the recipient is the faucet wallet itself (the stock is already there). All or
   * nothing: when one item's stock is short it throws and takes nothing from the stock.
   */
  async provide(items: readonly SupplyItem[], recipient: Address): Promise<SupplyTx[]> {
    const txs: SupplyTx[] = []
    const take = new Map<Address, bigint>()
    for (const item of items) {
      const token = getAddress(item.address)
      if (await this.mints(token)) {
        txs.push({ to: token, data: mintData(recipient, item.amount) })
        continue
      }
      const want = (take.get(token) ?? 0n) + item.amount
      const held = (await this.stockOf(token)) - (this.taken.get(token) ?? 0n)
      if (held < want) {
        throw new Error(
          `${item.symbol}: the faucet wallet's stock is ${formatUnits(held < 0n ? 0n : held, item.decimals)}, ` +
            `short of the ${formatUnits(want, item.decimals)} needed (refill it: webapp/scripts/faucet-stock.mjs)`,
        )
      }
      take.set(token, want)
      if (getAddress(recipient) !== getAddress(this.faucet)) txs.push({ to: token, data: transferData(recipient, item.amount) })
    }
    for (const [token, amount] of take) this.taken.set(token, (this.taken.get(token) ?? 0n) + amount)
    return txs
  }
}
