// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice The Umbrella's registry of its stake tokens (`IUmbrellaStkManager`).
interface IUmbrellaStakeTokens {
    function isUmbrellaStkToken(
        address stakeToken
    ) external view returns (bool);
}
