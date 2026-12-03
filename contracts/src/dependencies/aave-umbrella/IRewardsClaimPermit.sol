// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice Aave Umbrella RewardsController's signed claim (`IRewardsDistributor.claimAllRewardsPermit`).
interface IRewardsClaimPermit {
    struct SignatureParams {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    function claimAllRewardsPermit(
        address asset,
        address user,
        address receiver,
        uint256 deadline,
        SignatureParams calldata sig
    ) external returns (address[] memory rewards, uint256[] memory amounts);
}
