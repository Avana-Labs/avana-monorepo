// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ISignatureTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/ISignatureTransfer.sol";

/// @title IAvanaRouter
/// @notice What Avana's two routers share: the registry of the contracts they may call, how they take a wallet's tokens
/// and how they forward the app's front-end fee. Every app action is one call to a router, signed by the wallet that
/// acts, with its fee in the same transaction.
/// @dev Neither router holds tokens or approvals after a call, and each acts only for `msg.sender`. The fee is an amount
/// the wallet signs; the router forwards it to the fee recipient the `FEE_SOURCE` RiskModule names and reverts it above
/// `MAX_FEE_BPS` of the action's basis, measured on chain. The design record is `contracts/design/routers.md`.
interface IAvanaRouter {
    /// @notice What a registered contract is to the routers. `None` is not registered.
    /// @dev `Adapter`: an AaveAdapter whose `ROUTER` is the borrow router. `Operator`: a contract `allowWithdraw` may
    /// name (FlashloanRepay). `PositionManagerV3`: an NFT manager with Uniswap v3's `permit(spender, tokenId, deadline,
    /// v, r, s)` (Uniswap v3, Slipstream). `PositionManagerV4`: Uniswap v4's PositionManager. `LendSpoke`: an Aave V4
    /// Spoke that lists the action router as a position manager. `Umbrella`: an AvanaUmbrella, whose stake tokens are
    /// accepted. `SwapRouter`: a Uniswap v3 or Slipstream SwapRouter (`exactInput` with a deadline).
    enum TargetKind {
        None,
        Adapter,
        Operator,
        PositionManagerV3,
        PositionManagerV4,
        LendSpoke,
        Umbrella,
        SwapRouter
    }

    /// @notice An EIP-2612 `permit` the wallet signed for the router, run before the router pulls the token.
    /// @param token The token.
    /// @param value The allowance; must equal what the call pulls of the token.
    /// @param deadline The permit's deadline.
    struct TokenPermit {
        address token;
        uint256 value;
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice How a call takes the wallet's tokens: one Permit2 signature-transfer for all of them, or EIP-2612
    /// permits (or allowances already given to the router).
    /// @dev With `permit2.permitted` non-empty, its entries are the call's non-zero legs in the order the function
    /// documents, each the same token; the router names each leg's destination (itself, or the fee recipient for the
    /// fee). Otherwise the router runs each `permits` entry (a failed one is skipped, as a permit someone else already
    /// submitted) and pulls each token's legs with `transferFrom`.
    /// @param permit2 The Permit2 batch the wallet signed with the router as spender.
    /// @param signature The wallet's Permit2 signature.
    /// @param permits EIP-2612 permits, used when `permit2.permitted` is empty.
    struct Pull {
        ISignatureTransfer.PermitBatchTransferFrom permit2;
        bytes signature;
        TokenPermit[] permits;
    }

    /// @notice A zero address where one is needed.
    error InvalidAddress(address account);
    /// @notice A zero amount where one is needed.
    error InvalidAmount();
    /// @notice The address is not registered as `expected`.
    error UnknownTarget(address target, TargetKind expected);
    /// @notice The fee is above `MAX_FEE_BPS` of the action's basis.
    error FeeAboveCap(uint256 fee, uint256 cap);
    /// @notice The Permit2 batch or the EIP-2612 permits do not match the tokens and amounts the call pulls.
    error PullMismatch();
    /// @notice A fee is due but the `FEE_SOURCE` names no fee recipient.
    error NoFeeRecipient();

    /// @notice A contract was registered as `kind`, or removed (`None`).
    event TargetSet(address indexed target, TargetKind kind);
    /// @notice `wallet` paid `amount` of `token` as the fee of the router function `action`.
    event FeePaid(address indexed wallet, bytes4 indexed action, address indexed token, uint256 amount, address recipient);

    /// @notice Registers `target` as `kind`.
    /// @dev Restricted (governance role). Reverts `InvalidAddress` for a zero target and `UnknownTarget` for `None`.
    function setTarget(
        address target,
        TargetKind kind
    ) external;

    /// @notice Removes `target` from the registry.
    /// @dev Restricted (tighten role): removing a contract only stops calls to it.
    function removeTarget(
        address target
    ) external;

    /// @notice What `target` is registered as; `None` when not registered.
    function targetKind(
        address target
    ) external view returns (TargetKind kind);

    /// @notice Where fees go now: the `FEE_SOURCE` RiskModule's `feeRecipient`.
    function feeRecipient() external view returns (address recipient);

    /// @notice The fee ceiling of the listing ARFC, 25 basis points of the action's basis.
    function MAX_FEE_BPS() external view returns (uint256 maxFeeBps);

    /// @notice Uniswap's Permit2.
    function PERMIT2() external view returns (ISignatureTransfer permit2);

    /// @notice The RiskModule whose `feeRecipient` receives every fee.
    function FEE_SOURCE() external view returns (address riskModule);
}
