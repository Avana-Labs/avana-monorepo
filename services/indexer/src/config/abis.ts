// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// ABIs the indexer decodes with. Avana and Aave ABIs come only from packages/protocol, generated from the release
// build (TEST-149). The core contracts are not upgradeable; the ERC-1967 `Upgraded` event is added to the Aave Hubs
// and Spokes, which are.

import { mergeAbis } from "ponder";
import { getAbiItem, parseAbi } from "viem";
import {
  aaveAdapterAbi,
  aaveV4HubAbi,
  aaveV4SpokeAbi,
  accessManagerAbi,
  flashLiquidatorAbi,
  flashloanRepayAbi,
  liquidationModuleAbi,
  lpVaultAbi,
  riskModuleAbi,
  vaultTokenAbi,
} from "@avana/protocol/abis";
import { loopExecutorAbi, loopHookStableAbi, loopHookVolatileAbi, uniswapV4IntegrationAbi } from "./loopAbis.ts";

/** ERC-1967 `Upgraded`; drives the implementation table and the monitor's upgrade alert. */
export const upgradeEvents = parseAbi(["event Upgraded(address indexed implementation)"]);

export const abis = {
  AaveAdapter: aaveAdapterAbi,
  RiskModule: riskModuleAbi,
  LiquidationModule: liquidationModuleAbi,
  FlashloanRepay: flashloanRepayAbi,
  FlashLiquidator: flashLiquidatorAbi,
  LPVault: lpVaultAbi,
  VaultToken: vaultTokenAbi,
  AccessManager: accessManagerAbi,
  AaveSpoke: mergeAbis([aaveV4SpokeAbi, upgradeEvents]),
  AaveHub: mergeAbis([aaveV4HubAbi, upgradeEvents]),
  /** The Uniswap v4 LPVaults' own events (hooked-pool registration, hook approval); interim ABI (loopAbis.ts). */
  UniswapV4Integration: uniswapV4IntegrationAbi,
  /** Every hook a Uniswap v4 LPVault approves (LoopHook), once per fee mode's events; interim ABIs (loopAbis.ts). */
  LoopHookStable: loopHookStableAbi,
  LoopHookVolatile: loopHookVolatileAbi,
  /** Each approved LoopHook's executor (`EXECUTOR()`); interim ABI (loopAbis.ts). */
  LoopExecutor: loopExecutorAbi,
} as const;

/**
 * Events that announce contracts created after deployment; sources.ts follows each child address through them. They are
 * taken from the generated ABIs rather than written by hand, so a changed event signature (a different topic0) is a
 * type error here instead of a factory source that silently matches no log.
 */
export const factoryEvents = {
  /** RiskModule: an activated market; child address in `vaultToken`. */
  marketActivated: getAbiItem({ abi: riskModuleAbi, name: "MarketActivated" }),
  /** Aave V4 Hub: a Spoke added to one of its assets; child address in `spoke`. */
  addSpoke: getAbiItem({ abi: aaveV4HubAbi, name: "AddSpoke" }),
} as const;
