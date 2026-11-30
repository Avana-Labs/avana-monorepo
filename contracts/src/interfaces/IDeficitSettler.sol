// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @title IDeficitSettler
/// @notice What the RiskModule and LiquidationModule use of `AvanaUmbrella`: whether it covers a Spoke, and its
/// permissionless settlement of a Spoke's deficit.
interface IDeficitSettler {
    /// @notice Whether the Umbrella covers `spoke`'s deficit of `(hub, assetId)`.
    function isSpokeCovered(
        address hub,
        uint256 assetId,
        address spoke
    ) external view returns (bool);

    /// @notice Covers the Spoke's offset deficit from escrow, then slashes and settles the rest. Return data ignored.
    function settle(
        address hub,
        uint256 assetId,
        address spoke
    ) external;
}
