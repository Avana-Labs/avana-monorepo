// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {LiquidationModule} from "../../../src/LiquidationModule.sol";
import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {LiquidationMath} from "../../../src/libraries/LiquidationMath.sol";

/// @title LiquidationModuleHarness
/// @notice The LiquidationModule with an external wrapper of `LiquidationMath.feeUnits` and of the borrowed reserve
/// list, so one verified contract carries `liquidate`, the fee formula it is compared with and the reserves a
/// liquidation settles (certora/specs/LiquidationModule.spec). The other arithmetic steps are checked on their own
/// through LiquidationMathHarness (certora/specs/LiquidationMath.spec).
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
