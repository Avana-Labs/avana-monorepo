// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";
import {BandMath} from "../../../src/libraries/BandMath.sol";

/// @title BandMathHarness
/// @notice External wrappers of `BandMath`'s internal functions, with no RiskModule code, so the rules of
/// certora/specs/BandMath.spec run on the library alone. `customRangeRejection` returns the ticks a
/// `BandNotNarrowerThanFullRange` revert reports, which a rule cannot read from the revert itself.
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

    function customRange(
        int24 listingTick,
        IRiskModule.Width memory width,
        int24 spacing
    ) external pure returns (int24 lower, int24 upper) {
        return BandMath.customRange(listingTick, width, spacing);
    }

    /// @notice Whether `customRange` reverts with `BandNotNarrowerThanFullRange`, and the ticks that revert reports.
    function customRangeRejection(
        int24 listingTick,
        IRiskModule.Width memory width,
        int24 spacing
    ) external view returns (bool rejected, int24 lower, int24 upper) {
        try this.customRange(listingTick, width, spacing) returns (int24, int24) {
            return (false, 0, 0);
        } catch (bytes memory data) {
            if (data.length == 68 && bytes4(data) == IRiskModule.BandNotNarrowerThanFullRange.selector) {
                // The two ABI-encoded int24 arguments after the selector.
                assembly ("memory-safe") {
                    lower := mload(add(data, 36))
                    upper := mload(add(data, 68))
                }
                rejected = true;
            }
        }
    }
}
