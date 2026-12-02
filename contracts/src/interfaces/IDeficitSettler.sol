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

    /// @notice Reserves up to `amount` of the Spoke's deficit that stakers could be slashed for, after the liquidation
    /// paid the borrower's leftover liquidity worth it to the fee recipient (AvanaUmbrella: `DEFICIT_RESERVER_ROLE`).
    /// @return reserved The deficit reserved.
    function reserveDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256 reserved);

    /// @notice Covers the Spoke's offset deficit from escrow, then slashes and settles the rest. Return data ignored.
    function settle(
        address hub,
        uint256 assetId,
        address spoke
    ) external;
}
