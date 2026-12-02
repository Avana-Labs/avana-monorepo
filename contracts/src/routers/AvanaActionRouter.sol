// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IRewardsClaimPermit} from "../dependencies/aave-umbrella/IRewardsClaimPermit.sol";
import {IUmbrellaStakeTokenLike} from "../dependencies/aave-umbrella/IUmbrellaStakeTokenLike.sol";
import {IUmbrellaStakeTokens} from "../dependencies/aave-umbrella/IUmbrellaStakeTokens.sol";
import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {ISpokePositionManagers} from "../dependencies/aave/ISpokePositionManagers.sol";
import {IVault4626} from "../dependencies/erc4626/IVault4626.sol";
import {IAvanaActionRouter} from "../interfaces/IAvanaActionRouter.sol";
import {AvanaRouterBase} from "./AvanaRouterBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title AvanaActionRouter
/// @notice Lend and Umbrella actions in one call each, fee included: the router takes the wallet's tokens by one
/// signature, mints or credits the result to the wallet, and forwards the fee to the fee recipient.
/// @dev Not upgradeable; holds nothing after a call. On a Lend Spoke it acts as the wallet's position manager, only for
/// `msg.sender`.
contract AvanaActionRouter is IAvanaActionRouter, AvanaRouterBase {
    using SafeERC20 for IERC20;

    constructor(
        address authority,
        address permit2,
        address feeSource,
        address[] memory targets,
        TargetKind[] memory kinds
    ) AvanaRouterBase(authority, permit2, feeSource, targets, kinds) {}

    // ─── Lend ───

    /// @inheritdoc IAvanaActionRouter
    function supply(
        address spoke,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        ManagerApproval calldata approval,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 supplied) {
        _only(spoke, TargetKind.LendSpoke);
        if (amount == 0) revert InvalidAmount();
        _approveManager(spoke, approval);
        address token = IAaveV4Spoke(spoke).getReserve(reserveId).underlying;
        _pullWithFee(pull, token, amount, fee);
        IERC20(token).forceApprove(spoke, amount);
        // The supply shares are the wallet's; the amount supplied is returned.
        // forge-lint: disable-next-line(unused-return)
        (, supplied) = IAaveV4Spoke(spoke).supply(reserveId, amount, msg.sender);
        IERC20(token).forceApprove(spoke, 0);
        _cap(fee, amount);
        _forward(token, msg.sender);
    }

    /// @inheritdoc IAvanaActionRouter
    function withdraw(
        address spoke,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        ManagerApproval calldata approval
    ) external override nonReentrant returns (uint256 received) {
        _only(spoke, TargetKind.LendSpoke);
        _approveManager(spoke, approval);
        address token = IAaveV4Spoke(spoke).getReserve(reserveId).underlying;
        uint256 before = _balance(token);
        // The amount received is measured by the router's balance, which the fee cap uses.
        // forge-lint: disable-next-line(unused-return)
        IAaveV4Spoke(spoke).withdraw(reserveId, amount, msg.sender);
        _cap(fee, _balance(token) - before);
        _payFee(token, fee);
        received = _forward(token, msg.sender);
    }

    // ─── Umbrella ───

    /// @inheritdoc IAvanaActionRouter
    function stake(
        address stakeToken,
        bool fromShares,
        uint256 amount,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 staked) {
        if (amount == 0) revert InvalidAmount();
        (address staked_, address asset) = _stakePath(stakeToken);
        bool vault = staked_ != asset;
        if (fromShares && !vault) revert InvalidAddress(staked_);
        address input = fromShares ? staked_ : asset;
        Leg[] memory legs = new Leg[](2);
        legs[0] = Leg({token: input, amount: amount, to: address(this)});
        legs[1] = Leg({token: asset, amount: fee, to: _feeTo(fee)});
        _pull(pull, legs);
        uint256 deposit = amount;
        if (vault && !fromShares) {
            IERC20(asset).forceApprove(staked_, amount);
            deposit = IVault4626(staked_).deposit(amount, address(this));
            IERC20(asset).forceApprove(staked_, 0);
        }
        _cap(fee, fromShares ? IVault4626(staked_).previewRedeem(amount) : amount);
        IERC20(staked_).forceApprove(stakeToken, deposit);
        staked = IVault4626(stakeToken).deposit(deposit, msg.sender);
        IERC20(staked_).forceApprove(stakeToken, 0);
        // nonReentrant; the calls before are the wallet's pull and its deposits into the stake token it chose.
        // forge-lint: disable-next-line(reentrancy-events)
        if (fee != 0) emit FeePaid(msg.sender, msg.sig, asset, fee, legs[1].to);
    }

    /// @inheritdoc IAvanaActionRouter
    function unstake(
        address stakeToken,
        uint256 stakeShares,
        bool toShares,
        uint256 fee,
        TokenPermit calldata stakePermit
    ) external override nonReentrant returns (uint256 received) {
        if (stakeShares == 0) revert InvalidAmount();
        (address staked_, address asset) = _stakePath(stakeToken);
        if (stakePermit.token != address(0)) {
            if (stakePermit.token != stakeToken || stakePermit.value != stakeShares) revert PullMismatch();
            _permit(stakePermit, msg.sender);
        }
        uint256 out = IVault4626(stakeToken).redeem(stakeShares, address(this), msg.sender);
        address token = staked_;
        if (staked_ != asset && !toShares) {
            out = IVault4626(staked_).redeem(out, address(this), address(this));
            token = asset;
        }
        _cap(fee, out);
        _payFee(token, fee);
        received = _forward(token, msg.sender);
    }

    /// @inheritdoc IAvanaActionRouter
    function claimRewards(
        address stakeToken,
        uint256 deadline,
        SignatureParams calldata sig,
        uint256[] calldata fees
    ) external override nonReentrant returns (address[] memory rewards, uint256[] memory received) {
        _stakePath(stakeToken);
        uint256[] memory amounts;
        (rewards, amounts) = IRewardsClaimPermit(IUmbrellaStakeTokenLike(stakeToken).REWARDS_CONTROLLER())
            .claimAllRewardsPermit(
                stakeToken,
                msg.sender,
                address(this),
                deadline,
                IRewardsClaimPermit.SignatureParams({v: sig.v, r: sig.r, s: sig.s})
            );
        if (fees.length != rewards.length) revert FeesLength(rewards.length, fees.length);
        received = new uint256[](rewards.length);
        for (uint256 i = 0; i < rewards.length; ++i) {
            _cap(fees[i], amounts[i]);
            _payFee(rewards[i], fees[i]);
            received[i] = _forward(rewards[i], msg.sender);
        }
    }

    // ─── Internals ───

    /// @dev Runs the wallet's signed approval of this router as its position manager on `spoke`, when given; a failed
    /// one is skipped (it may have been submitted already), and the action then needs the approval either way.
    function _approveManager(
        address spoke,
        ManagerApproval calldata approval
    ) private {
        if (approval.signature.length == 0) return;
        ISpokePositionManagers.PositionManagerUpdate[] memory updates =
            new ISpokePositionManagers.PositionManagerUpdate[](1);
        updates[0] = ISpokePositionManagers.PositionManagerUpdate({positionManager: address(this), approve: true});
        try ISpokePositionManagers(spoke)
            .setUserPositionManagersWithSig(
                ISpokePositionManagers.SetUserPositionManagers({
                    onBehalfOf: msg.sender, updates: updates, nonce: approval.nonce, deadline: approval.deadline
                }),
                approval.signature
            ) {}
            catch {}
    }

    /// @dev Checks that a registered Umbrella lists `stakeToken` (its owner); returns the token it stakes and the hub
    /// asset behind it (the same token when the staked token is not an ERC-4626 vault).
    function _stakePath(
        address stakeToken
    ) private view returns (address staked, address asset) {
        address umbrella = IUmbrellaStakeTokenLike(stakeToken).owner();
        _only(umbrella, TargetKind.Umbrella);
        if (!IUmbrellaStakeTokens(umbrella).isUmbrellaStkToken(stakeToken)) {
            revert UnknownTarget(stakeToken, TargetKind.Umbrella);
        }
        staked = IVault4626(stakeToken).asset();
        asset = staked;
        try IVault4626(staked).asset() returns (address a) {
            asset = a;
        } catch {}
    }
}
