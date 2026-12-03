// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The calls the bot makes: Avana's from the ABIs generated in packages/protocol (the core contracts and the
// FlashLiquidator), the Aave V4 Spoke views, ERC-20, the Universal Router, the V4Quoter and the Uniswap v4 LPVault's pool
// key as minimal fragments.

import { parseAbi } from "viem";

export { aaveAdapterAbi as adapterAbi, flashLiquidatorAbi, liquidationModuleAbi, lpVaultAbi, riskModuleAbi } from "@avana/protocol/abis";

export const spokeAbi = parseAbi([
  "function ORACLE() view returns (address)",
  "function getUserAccountData(address user) view returns ((uint256 riskPremium, uint256 avgCollateralFactor, uint256 healthFactor, uint256 totalCollateralValue, uint256 totalDebtValueRay, uint256 activeCollateralCount, uint256 borrowCount))",
  "function getUserTotalDebt(uint256 reserveId, address user) view returns (uint256)",
  "function getReserve(uint256 reserveId) view returns ((address underlying, address hub, uint16 assetId, uint8 decimals, uint24 collateralRisk, uint8 flags, uint32 dynamicConfigKey))",
]);

export const aaveOracleAbi = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
]);

/** Uniswap Universal Router `execute` with a deadline (the overload every Universal Router and the local stand-in have). */
export const universalRouterAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);

/** Uniswap V4Quoter `quoteExactInput`; it reverts internally to compute the result, so it is read with eth_call. */
export const v4QuoterAbi = parseAbi([
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }",
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) view returns (uint256 amountOut, uint256 gasEstimate)",
]);

/** A Uniswap v4 LPVault's pool key of a market's pool id; other LPVaults revert. */
export const v4IntegrationAbi = parseAbi([
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key)",
]);
