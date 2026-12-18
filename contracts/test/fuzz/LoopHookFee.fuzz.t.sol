// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/libraries/StableFeeCalculation.sol";
import {Test} from "forge-std/Test.sol";

/// @title LoopHookFeeFuzzTest
/// @notice `toFeeE6`, the conversion every StablePair fee goes through: the clamped ceiling of `feeE12 / 1e6`, and
/// never falling as the fee rises. The fuzzed counterpart of the `check_toFeeE6...` Halmos checks, two of which do not
/// finish in a ten-minute local budget.
contract LoopHookFeeFuzzTest is Test {
    uint256 internal constant MAX_FEE_E6 = 999_998;
    /// @dev Above the clamp (MAX_FEE_E6 * 1e6) with room on both sides of it.
    uint256 internal constant RANGE = 4e12;

    function _reference(
        uint256 feeE12
    ) internal pure returns (uint256 fee) {
        fee = feeE12 / 1e6 + (feeE12 % 1e6 == 0 ? 0 : 1);
        if (fee > MAX_FEE_E6) fee = MAX_FEE_E6;
    }

    function testFuzz_toFeeE6_isTheClampedCeiling(
        uint256 feeE12
    ) public pure {
        feeE12 = bound(feeE12, 0, RANGE);
        uint256 fee = StableFeeCalculation.toFeeE6(feeE12);
        assertEq(fee, _reference(feeE12));
        assertLe(fee, MAX_FEE_E6);
        assertEq(fee == 0, feeE12 == 0);
        if (fee < MAX_FEE_E6) {
            assertGe(fee * 1e6, feeE12);
            if (fee != 0) assertLt((fee - 1) * 1e6, feeE12);
        }
    }

    function testFuzz_toFeeE6_neverFallsAsTheFeeRises(
        uint256 a,
        uint256 b
    ) public pure {
        a = bound(a, 0, RANGE);
        b = bound(b, a, RANGE);
        assertLe(StableFeeCalculation.toFeeE6(a), StableFeeCalculation.toFeeE6(b));
    }

    /// @notice One step at a time around every kind of boundary: a multiple of 1e6, and the clamp.
    function testFuzz_toFeeE6_stepsByAtMostOneAcrossAMultiple(
        uint256 q,
        uint256 d
    ) public pure {
        q = bound(q, 1, 2 * MAX_FEE_E6);
        d = bound(d, 0, 2);
        uint256 x = q * 1e6 + d - 1;
        uint256 lo = StableFeeCalculation.toFeeE6(x);
        uint256 hi = StableFeeCalculation.toFeeE6(x + 1);
        assertLe(lo, hi);
        assertLe(hi - lo, 1);
        assertEq(StableFeeCalculation.toFeeE6(q * 1e6), q > MAX_FEE_E6 ? MAX_FEE_E6 : q);
        assertEq(StableFeeCalculation.toFeeE6(q * 1e6 + 1), q + 1 > MAX_FEE_E6 ? MAX_FEE_E6 : q + 1);
    }

    function test_toFeeE6_atTheClamp() public pure {
        assertEq(StableFeeCalculation.toFeeE6(0), 0);
        assertEq(StableFeeCalculation.toFeeE6(1), 1);
        assertEq(StableFeeCalculation.toFeeE6((MAX_FEE_E6 - 1) * 1e6), MAX_FEE_E6 - 1);
        assertEq(StableFeeCalculation.toFeeE6((MAX_FEE_E6 - 1) * 1e6 + 1), MAX_FEE_E6);
        assertEq(StableFeeCalculation.toFeeE6(MAX_FEE_E6 * 1e6 + 1), MAX_FEE_E6);
        assertEq(StableFeeCalculation.toFeeE6(type(uint64).max), MAX_FEE_E6);
    }
}
