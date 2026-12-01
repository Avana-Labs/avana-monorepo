// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaRouter} from "./IAvanaRouter.sol";

/// @title IAvanaActionRouter
/// @notice Lend, Umbrella and swap actions in one call each, with the front-end fee in the same transaction.
/// @dev Lend: the router is a position manager of each registered Lend Spoke (Aave's `updatePositionManager`), and the
/// wallet approves it once on that Spoke, by transaction or by the signature `ManagerApproval` carries. Supply mints to
/// the wallet; withdraw sends the router the assets, which pays the fee from them and sends the rest on. Umbrella: a
/// stake token is accepted when its owner is a registered Umbrella that lists it. A stake mints the stake token to the
/// wallet. An unstake redeems the wallet's stake token with its allowance (an EIP-2612 permit of the stake token), and a
/// claim uses the RewardsController's claim permit with this router as caller and receiver; both take the fee from the
/// proceeds. Swap: `exactInput` on a registered SwapRouter, output to the wallet (or unwrapped to it). Cooldown is not
/// here: it moves no tokens, pays no fee and is one call to the stake token.
interface IAvanaActionRouter is IAvanaRouter {
    /// @notice The wallet's Aave V4 signature approving this router as its position manager on a Spoke
    /// (`setUserPositionManagersWithSig`), run before the action. An empty `signature` means none.
    struct ManagerApproval {
        uint256 nonce;
        uint256 deadline;
        bytes signature;
    }

    /// @notice An Aave Umbrella RewardsController signature.
    struct SignatureParams {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice An `exactInput` swap.
    /// @param router A registered SwapRouter.
    /// @param path The route; its first 20 bytes are the input token.
    /// @param amountIn The input, fee excluded.
    /// @param minOut Least output.
    /// @param deadline The SwapRouter's deadline.
    /// @param unwrapNative Whether the output, the SwapRouter's WETH9, is sent to the wallet as the native token.
    struct SwapCall {
        address router;
        bytes path;
        uint256 amountIn;
        uint256 minOut;
        uint256 deadline;
        bool unwrapNative;
    }

    /// @notice `msg.value` is not the input plus the fee, or the input is not the SwapRouter's WETH9.
    error NativeMismatch();
    /// @notice One fee is needed per reward token.
    error FeesLength(uint256 rewards, uint256 fees);

    /// @notice Supplies `amount` to a Lend Spoke for the wallet.
    /// @dev `Pull` legs: the reserve's token `amount`, then the fee in it. Cap: `MAX_FEE_BPS` of `amount`.
    function supply(
        address spoke,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        ManagerApproval calldata approval,
        Pull calldata pull
    ) external returns (uint256 supplied);

    /// @notice Withdraws up to `amount` of the wallet's Lend supply and sends it the assets less the fee.
    /// @dev Cap: `MAX_FEE_BPS` of the assets withdrawn.
    function withdraw(
        address spoke,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        ManagerApproval calldata approval
    ) external returns (uint256 received);

    /// @notice Stakes in an Umbrella stake token for the wallet: from the hub asset, supplied to its TokenizationSpoke
    /// first, or (`fromShares`) from TokenizationSpoke shares the wallet holds.
    /// @dev The fee is in the hub asset. `Pull` legs: the input `amount`, then the fee. Cap: `MAX_FEE_BPS` of the input's
    /// value in the hub asset. A stake token whose asset is not an ERC-4626 vault takes that asset directly.
    function stake(
        address stakeToken,
        bool fromShares,
        uint256 amount,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint256 staked);

    /// @notice Redeems `stakeShares` of the wallet's stake token and sends it the hub asset, or (`toShares`) the
    /// TokenizationSpoke shares, less the fee in that token.
    /// @dev `stakePermit` is an EIP-2612 permit of the stake token for exactly `stakeShares` (a zero `token` means the
    /// allowance is already given). Cooldown rules apply to the wallet. Cap: `MAX_FEE_BPS` of the output.
    function unstake(
        address stakeToken,
        uint256 stakeShares,
        bool toShares,
        uint256 fee,
        TokenPermit calldata stakePermit
    ) external returns (uint256 received);

    /// @notice Claims every reward of the wallet's stake and sends each, less its fee.
    /// @dev `sig` is the wallet's `claimAllRewardsPermit` signature with this router as caller and receiver. `fees`
    /// follow the controller's reward list, each capped at `MAX_FEE_BPS` of that reward claimed.
    function claimRewards(
        address stakeToken,
        uint256 deadline,
        SignatureParams calldata sig,
        uint256[] calldata fees
    ) external returns (address[] memory rewards, uint256[] memory received);

    /// @notice Swaps on a registered SwapRouter, output to the wallet.
    /// @dev The fee is in the input token. `Pull` legs: `amountIn`, then the fee. With `msg.value`, the input is native:
    /// `msg.value` must be `amountIn + fee`, the path must start at the SwapRouter's WETH9, and the fee is paid as WETH.
    /// Cap: `MAX_FEE_BPS` of `amountIn`.
    function swap(
        SwapCall calldata call,
        uint256 fee,
        Pull calldata pull
    ) external payable returns (uint256 amountOut);
}
