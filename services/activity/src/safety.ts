// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The chain rules of the activity tool, kept apart so they are tested on their own: it runs on a local Anvil node and
// on the two test networks only (a test network only with --testnet), never on any other chain id; the chain clock
// moves only on Anvil; and the long-running mode spends at most a daily gas budget.

/** Anvil's default chain id: the only chain where the tool mints test tokens by impersonation and moves the clock. */
export const ANVIL_CHAIN_ID = 31337;

/** The test networks the tool may send on, each only with an explicit --testnet. */
export const TESTNET_CHAIN_IDS: ReadonlyMap<number, string> = new Map([
  [11155111, "Ethereum Sepolia"],
  [84532, "Base Sepolia"],
]);

export type ChainMode = "anvil" | "testnet";

/**
 * The mode for `chainId`, or an error: every chain id other than Anvil's and the two test networks' is refused, which
 * refuses every mainnet; a test network needs `testnet` (the --testnet flag); `testnet` on Anvil is refused too, so a
 * flag meant for a test network never runs against the wrong node.
 */
export function chainMode(chainId: number, opts: { readonly testnet: boolean }): ChainMode {
  if (chainId === ANVIL_CHAIN_ID) {
    if (opts.testnet) throw new Error(`--testnet was given but the RPC is Anvil (chain ${chainId})`);
    return "anvil";
  }
  const name = TESTNET_CHAIN_IDS.get(chainId);
  if (name === undefined) {
    throw new Error(`refusing chain ${chainId}: the activity tool runs only on Anvil (${ANVIL_CHAIN_ID}), Ethereum Sepolia (11155111) and Base Sepolia (84532)`);
  }
  if (!opts.testnet) throw new Error(`chain ${chainId} is ${name}: pass --testnet to send real test-network transactions`);
  return "testnet";
}

/**
 * Checks that the chain clock may move: only on an Anvil node (its chain id and its `web3_clientVersion`), never on
 * a test network or any other node that happens to use chain id 31337.
 */
export function assertClockMayMove(chainId: number, clientVersion: string): void {
  if (chainId !== ANVIL_CHAIN_ID) throw new Error(`--history-days moves the chain clock and runs only on Anvil (chain ${ANVIL_CHAIN_ID}), not chain ${chainId}`);
  if (!/^anvil\//i.test(clientVersion)) throw new Error(`--history-days needs an Anvil node; the RPC reports ${clientVersion}`);
}

/** The history schedule: `rounds` rounds `stepSeconds` apart, covering `days` days at `roundsPerDay`. */
export function historySchedule(days: number, roundsPerDay: number): { readonly rounds: number; readonly stepSeconds: number } {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error(`--history-days ${days}: a whole number of days from 1 to 365`);
  if (!Number.isInteger(roundsPerDay) || roundsPerDay < 1 || roundsPerDay > 48) throw new Error(`--rounds-per-day ${roundsPerDay}: from 1 to 48`);
  return { rounds: days * roundsPerDay, stepSeconds: Math.floor(86_400 / roundsPerDay) };
}

/** The gas the long-running mode may spend per UTC day, across every wallet; a zero limit means no transaction. */
export class DailyGasBudget {
  private day = "";
  private spent = 0n;

  constructor(
    readonly limitWei: bigint,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private roll(): void {
    const day = this.now().toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.spent = 0n;
    }
  }

  /** Gas spent today, in wei. */
  spentToday(): bigint {
    this.roll();
    return this.spent;
  }

  /** Whether today's budget has room left. */
  hasRoom(): boolean {
    this.roll();
    return this.spent < this.limitWei;
  }

  record(wei: bigint): void {
    this.roll();
    this.spent += wei;
  }
}
