// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {IAaveAdapter} from "../interfaces/IAaveAdapter.sol";
import {ILPVault} from "../interfaces/ILPVault.sol";
import {ILiquidationModule} from "../interfaces/ILiquidationModule.sol";
import {ILoopExecutor} from "../interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../interfaces/ILoopHook.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../interfaces/IUniswapV4Integration.sol";
import {IVaultToken} from "../interfaces/IVaultToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title AaveAdapterLogic
/// @notice The AaveAdapter's loop-executor check and supply-sync amount, kept out of the adapter's runtime code so it
/// stays within EIP-170 with its margin.
/// @dev External functions, linked into the AaveAdapter and run by `delegatecall`: `address(this)` is the adapter, and
/// every call made here is made by the adapter. Reverts with the adapter's own errors.
library AaveAdapterLogic {
    /// @notice The executor the market's pool hook names, checked for a loop (`loopCall`, active market only), a
    /// deleverage or a close: the hook is `expectedHook`, on the LPVault's approved list, and its executor was built for
    /// this adapter and this hook.
    /// @dev Reverts `MarketNotActive` or `NotApprovedLoopHook`.
    function loopExecutor(
        address riskModule,
        address lpVault,
        uint256 marketId,
        address expectedHook,
        bool loopCall
    ) external view returns (address executor) {
        IRiskModule.Market memory market = IRiskModule(riskModule).getMarket(marketId);
        if (loopCall && !market.active) revert IAaveAdapter.MarketNotActive(marketId);
        address hook = IUniswapV4Integration(lpVault).poolKey(market.pool).hooks;
        if (hook == address(0) || hook != expectedHook || !IUniswapV4Integration(lpVault).isApprovedHook(hook)) {
            revert IAaveAdapter.NotApprovedLoopHook(market.pool, expectedHook);
        }
        executor = ILoopHook(hook).EXECUTOR();
        // The executor must be the one built for this adapter and this hook.
        if (ILoopExecutor(executor).ADAPTER() != address(this) || ILoopExecutor(executor).HOOK() != hook) {
            revert IAaveAdapter.NotApprovedLoopHook(market.pool, expectedHook);
        }
    }

    /// @notice The vault tokens `syncSupply` re-mints for `account` in market `m` (`marketId`), with that amount of its
    /// re-mint entitlement consumed: the account's credit above its supply, capped by the entitlement and by the market's
    /// LP credit not yet issued. 0, with nothing consumed, when there is none.
    /// @dev Reverts `ReceiveSharesEnabled` when the market's reserve accepts share transfers.
    function syncAmount(
        address lpVault,
        IRiskModule.Market memory m,
        address account,
        uint256 marketId
    ) external returns (uint256 minted) {
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        if (spoke.getReserveConfig(m.reserveId).receiveSharesEnabled) {
            revert IAaveAdapter.ReceiveSharesEnabled(marketId);
        }
        ILiquidationModule liquidations = ILiquidationModule(IVaultToken(m.vaultToken).liquidationModule());
        uint256 entitlement = liquidations.remintEntitlement(account, marketId);
        if (entitlement == 0) return 0;
        uint256 credit = ILPVault(lpVault).accountCredit(account, marketId);
        uint256 supplied = spoke.getUserSuppliedAssets(m.reserveId, account);
        if (credit <= supplied) return 0;
        uint256 total = IERC20(m.vaultToken).totalSupply();
        uint256 backed = ILPVault(lpVault).getMarket(marketId).totalCredit;
        uint256 room = backed > total ? backed - total : 0;
        minted = credit - supplied;
        if (minted > entitlement) minted = entitlement;
        if (minted > room) minted = room;
        if (minted == 0) return 0;
        liquidations.consumeRemintEntitlement(account, marketId, minted);
    }
}
