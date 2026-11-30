// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @title IAaveV4TokenizationSpoke
/// @notice What AvanaUmbrella reads of an Aave V4 `TokenizationSpoke`, besides its ERC-4626 functions: the Hub asset
/// its shares represent.
/// @dev ABI-equal to the pinned Aave V4 `ITokenizationSpoke` (`a3ef63e`).
interface IAaveV4TokenizationSpoke {
    /// @notice The Hub the shares are supplied to.
    function hub() external view returns (address);

    /// @notice The Hub asset ID the shares are supplied as.
    function assetId() external view returns (uint256);
}
