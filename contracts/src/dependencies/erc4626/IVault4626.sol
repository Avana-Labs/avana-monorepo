// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice The ERC-4626 calls the routers make on TokenizationSpokes and Umbrella stake tokens.
interface IVault4626 {
    function asset() external view returns (address);

    function deposit(
        uint256 assets,
        address receiver
    ) external returns (uint256 shares);

    function redeem(
        uint256 shares,
        address receiver,
        address owner
    ) external returns (uint256 assets);

    function previewRedeem(
        uint256 shares
    ) external view returns (uint256 assets);
}
