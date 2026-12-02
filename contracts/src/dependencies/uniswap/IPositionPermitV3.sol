// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice Uniswap v3 (and Slipstream) NonfungiblePositionManager `permit` (ERC721Permit, v3-periphery 24ccf01).
interface IPositionPermitV3 {
    function permit(
        address spender,
        uint256 tokenId,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external payable;
}
