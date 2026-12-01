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

/// @notice Aave V4 Spoke's signed position-manager approval (aave-v4 a3ef63e `ISpoke`).
interface ISpokePositionManagers {
    struct PositionManagerUpdate {
        address positionManager;
        bool approve;
    }

    struct SetUserPositionManagers {
        address onBehalfOf;
        PositionManagerUpdate[] updates;
        uint256 nonce;
        uint256 deadline;
    }

    function setUserPositionManagersWithSig(
        SetUserPositionManagers calldata params,
        bytes calldata signature
    ) external;
}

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

/// @notice What the action router reads of an Aave Umbrella stake token (aave-umbrella b973d4f `StakeToken`).
interface IUmbrellaStakeTokenLike {
    function owner() external view returns (address);

    function REWARDS_CONTROLLER() external view returns (address);
}

/// @notice The Umbrella's registry of its stake tokens (`IUmbrellaStkManager`).
interface IUmbrellaStakeTokens {
    function isUmbrellaStkToken(
        address stakeToken
    ) external view returns (bool);
}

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

/// @notice The Uniswap v3 SwapRouter and Slipstream SwapRouter calls the action router makes (`exactInput` with a
/// deadline, and PeripheryPayments).
interface ISwapRouterExactInput {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(
        ExactInputParams calldata params
    ) external payable returns (uint256 amountOut);

    function unwrapWETH9(
        uint256 amountMinimum,
        address recipient
    ) external payable;

    function WETH9() external view returns (address);
}

/// @notice WETH9's `deposit`.
interface IWrappedNative {
    function deposit() external payable;
}
