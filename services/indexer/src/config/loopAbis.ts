// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The LoopHook's and its LoopExecutor's events and the Uniswap v4 integration's own events (beyond the LPVault
// interface), written from contracts/src/interfaces/ILoopExecutor.sol and IUniswapV4Integration.sol, and for the hook
// from the Uniswap interfaces whose events it emits (contracts/dependencies/uniswap-v4-hooks-public-d75a8bf:
// IStableFeeConfiguration, IVolatileFeeConfiguration, IVolatilePairHook). The two `FeeConfigUpdated` events share a
// name with different tuples, so each mode is its own ABI and Ponder source (`LoopHookStable`, `LoopHookVolatile`). Interim: packages/protocol
// generates Avana ABIs from the release build (TEST-149) and does not export these yet; once it does, abis.ts takes them
// from there and this file goes. test/loop.test.ts checks each event against the Solidity sources so a renamed or
// reordered field fails there.

import { getAbiItem, parseAbi } from "viem";

const totals =
  "(uint256 borrowed,uint256 swappedIn,uint256 swappedOut,uint256 repaid,uint256 refundedDebt,uint256 refundedOther,uint128 liquidityAdded,uint256 finalDebt,uint256 healthFactor,uint256[2] routedIn,uint256[2] routedOut,uint256[2] routedRefunded)";
const unwindTotals =
  "(uint256 flashed,uint256 premium,uint256 repaid,uint128 liquidityRemoved,uint256 swappedIn,uint256 swappedOut,uint256 refundedDebt,uint256 refundedOther,uint256 finalDebt,uint256 healthFactor,bool closed,uint256[2] routedIn,uint256[2] routedOut,uint256[2] routedRefunded)";
const stableFeeConfig = "(uint24 k,uint24 optimalFeeE6,uint8 targetMultiplier,uint160 referenceSqrtPriceX96)";
const volatileFeeConfig =
  "(uint24 restingSpreadE6,uint24 backrunCaptureFractionE6,uint24 midFadeRateE6,uint24 maxMidFadeE6,uint24 skewRateE6,uint24 maxSkewStepE6,uint24 maxSkewE6,uint24 backrunThresholdE6,uint24 restoreFractionE6,uint24 restoreThresholdE6)";

/** The hook's reads: the executor of its loops. */
export const loopHookAbi = parseAbi(["function EXECUTOR() view returns (address executor)"]);

/** A pool set to Uniswap's StablePair fee (`IStableFeeConfiguration.FeeConfigUpdated`; `PoolId` is bytes32). */
export const loopHookStableAbi = parseAbi([`event FeeConfigUpdated(bytes32 indexed poolId, ${stableFeeConfig} feeConfig)`]);

/**
 * A pool set to Uniswap's VolatilePair fee (`IVolatileFeeConfiguration.FeeConfigUpdated`), and its fee state at the first
 * swap of each block (`IVolatilePairHook.FeeStateUpdated`).
 */
export const loopHookVolatileAbi = parseAbi([
  `event FeeConfigUpdated(bytes32 indexed poolId, ${volatileFeeConfig} feeConfig)`,
  "event FeeStateUpdated(bytes32 indexed poolId, uint40 blockNumber, uint160 sqrtPriceTopX96, uint24 askPermFeeE6, uint24 bidPermFeeE6, uint24 tempFeeE6, bool tempOnBid)",
]);

/** The hook's executor: every loop, deleverage and close. */
export const loopExecutorAbi = parseAbi([
  `event LoopExecuted(address indexed wallet, bytes32 indexed positionKey, uint256 indexed marketId, uint256 reserveId, ${totals} totals)`,
  `event UnwindExecuted(address indexed wallet, bytes32 indexed positionKey, uint256 indexed marketId, uint256 reserveId, ${unwindTotals} totals)`,
  "function HOOK() view returns (address hook)",
]);

export const uniswapV4IntegrationAbi = parseAbi([
  "event PoolRegistered(bytes32 indexed poolId, address currency0, address currency1, uint24 fee, int24 tickSpacing)",
  "event HookApprovalSet(address indexed hook, bool approved)",
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key)",
]);

/** The Uniswap v4 integration's hook approval: the LoopHook source follows every hook it names (`hook`). */
export const hookApprovalSet = getAbiItem({ abi: uniswapV4IntegrationAbi, name: "HookApprovalSet" });

/** Uniswap v4's dynamic-fee flag in a pool key's `fee`. */
export const DYNAMIC_FEE_FLAG = 0x800000;
