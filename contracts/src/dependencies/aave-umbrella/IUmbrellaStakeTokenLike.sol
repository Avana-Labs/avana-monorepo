// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice What the action router reads of an Aave Umbrella stake token (aave-umbrella b973d4f `StakeToken`).
interface IUmbrellaStakeTokenLike {
    function owner() external view returns (address);

    function REWARDS_CONTROLLER() external view returns (address);
}
