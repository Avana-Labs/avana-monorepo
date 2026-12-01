// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {LiquidationMath} from "../../../src/libraries/LiquidationMath.sol";

/// @title LiquidationMathHarness
/// @notice External wrappers of the internal `LiquidationMath` steps the LiquidationModule takes, with no module code, so
/// the arithmetic rules of certora/specs/LiquidationMath.spec run on the library alone.
contract LiquidationMathHarness {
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
}
