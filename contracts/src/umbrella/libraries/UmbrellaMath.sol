// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @title UmbrellaMath
/// @notice The arithmetic AvanaUmbrella shares with Aave V4, written here with the same results so no Aave V4 code is
/// compiled into it: subtraction floored at zero, basis-point multiplication rounded down, and ray to units rounded up.
library UmbrellaMath {
    /// @notice 100% in basis points.
    uint256 internal constant PERCENTAGE_FACTOR = 1e4;
    /// @notice Aave's deficit scale: asset units times 1e27.
    uint256 internal constant RAY = 1e27;
    /// @notice Decimals of an Aave V4 Spoke oracle's prices.
    uint8 internal constant ORACLE_DECIMALS = 8;

    /// @notice `a - b`, or zero if `b` is larger.
    function zeroFloorSub(
        uint256 a,
        uint256 b
    ) internal pure returns (uint256) {
        return a > b ? a - b : 0;
    }

    /// @notice `floor(value · percentage / 10^4)`.
    function percentMulDown(
        uint256 value,
        uint256 percentage
    ) internal pure returns (uint256) {
        return (value * percentage) / PERCENTAGE_FACTOR;
    }

    /// @notice `ceil(a / 10^27)`.
    function fromRayUp(
        uint256 a
    ) internal pure returns (uint256) {
        return a / RAY + (a % RAY == 0 ? 0 : 1);
    }
}
