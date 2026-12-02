// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice Uniswap v4 PositionManager `permit` (ERC721Permit_v4, v4-periphery ea2bf2e).
interface IPositionPermitV4 {
    function permit(
        address spender,
        uint256 tokenId,
        uint256 deadline,
        uint256 nonce,
        bytes calldata signature
    ) external payable;
}
