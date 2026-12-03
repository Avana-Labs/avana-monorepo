// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @notice The calls the Umbrella makes on an Aave Umbrella stake token, as its owner and rescue guardian (aave-umbrella
/// b973d4f `UmbrellaStakeToken`, `IERC4626StakeToken`; solidity-utils fdc69f9 `IRescuable`). `stakedToken` is the
/// token's `IERC20`, an address in the ABI.
interface IUmbrellaStakeTokenCalls {
    function initialize(
        address stakedToken,
        string calldata name,
        string calldata symbol,
        address owner,
        uint256 cooldown_,
        uint256 unstakeWindow_
    ) external;

    function slash(
        address destination,
        uint256 amount
    ) external returns (uint256);

    function setCooldown(
        uint256 cooldown
    ) external;

    function setUnstakeWindow(
        uint256 newUnstakeWindow
    ) external;

    function emergencyTokenTransfer(
        address erc20Token,
        address to,
        uint256 amount
    ) external;

    function emergencyEtherTransfer(
        address to,
        uint256 amount
    ) external;

    function pause() external;

    function unpause() external;
}
