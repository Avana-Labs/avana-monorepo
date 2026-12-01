// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {LiquidationModule} from "../../../src/LiquidationModule.sol";
import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {LiquidationMath} from "../../../src/libraries/LiquidationMath.sol";

/// @title LiquidationModuleHarness
/// @notice The LiquidationModule with external wrappers of the internal `LiquidationMath` steps and of the borrowed
/// reserve list, so one verified contract carries `liquidate`, each arithmetic step and the reserves a liquidation
/// settles (certora/specs/LiquidationModule.spec).
contract LiquidationModuleHarness is LiquidationModule {
    constructor(
        address riskModule
    ) LiquidationModule(riskModule) {}

    function feeUnits(
        uint256 seized,
        uint256 bonusBps,
        uint256 feeShareBps
    ) external pure returns (uint256) {
        return LiquidationMath.feeUnits(seized, bonusBps, feeShareBps);
    }

    function creditFor(
        uint256 units,
        uint256 credit,
        uint256 cap
    ) external pure returns (uint256) {
        return LiquidationMath.creditFor(units, credit, cap);
    }

    function feePart(
        uint256 amount,
        uint256 fee,
        uint256 seized
    ) external pure returns (uint256) {
        return LiquidationMath.feePart(amount, fee, seized);
    }

    /// @notice The reserves `liquidate` settles for `account` on `spoke`, as `_liquidationCall` lists them.
    function borrowedReserves(
        address spoke,
        address account,
        uint256 debtReserveId,
        uint256 borrowCount
    ) external view returns (uint256[] memory) {
        return _borrowedReserves(IAaveV4Spoke(spoke), account, debtReserveId, borrowCount);
    }
}
