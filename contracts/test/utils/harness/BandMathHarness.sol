// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {BandMath} from "../../../src/libraries/BandMath.sol";

/// @title BandMathHarness
/// @notice External wrappers of `BandMath`'s internal functions, with no RiskModule code, so the rules of
/// certora/specs/BandMath.spec run on the library alone.
contract BandMathHarness {
    function unitDecimals(
        uint160 s,
        int24 bandLower,
        int24 bandUpper,
        uint256 p0,
        uint256 p1,
        uint8 d0,
        uint8 d1
    ) external pure returns (uint8) {
        return BandMath.unitDecimals(s, bandLower, bandUpper, p0, p1, d0, d1);
    }
}
