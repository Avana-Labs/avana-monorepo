// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ISignatureTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/ISignatureTransfer.sol";
import {IAaveAdapter} from "../interfaces/IAaveAdapter.sol";
import {IAvanaRouter} from "../interfaces/IAvanaRouter.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {AccessManaged} from "@openzeppelin/contracts/access/manager/AccessManaged.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title AvanaRouterBase
/// @notice The registry, the token pulls and the fee legs both routers share.
/// @dev Not upgradeable. The registry is restricted through Avana's AccessManager: `setTarget` to the governance role,
/// the revoke-only `removeTarget` to the tighten role. Every pull is from `msg.sender`, and every token the router takes
/// in a call leaves it in the same call.
abstract contract AvanaRouterBase is IAvanaRouter, AccessManaged, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @inheritdoc IAvanaRouter
    uint256 public constant override MAX_FEE_BPS = 25;
    uint256 internal constant BPS = 10_000;

    /// @inheritdoc IAvanaRouter
    ISignatureTransfer public immutable override PERMIT2;
    /// @inheritdoc IAvanaRouter
    address public immutable override FEE_SOURCE;

    /// @inheritdoc IAvanaRouter
    mapping(address target => TargetKind kind) public override targetKind;

    /// @notice A transfer the call makes from the wallet: `amount` of `token` to `to` (the router, or the fee recipient).
    struct Leg {
        address token;
        uint256 amount;
        address to;
    }

    /// @param authority Avana's AccessManager.
    /// @param permit2 Uniswap's Permit2.
    /// @param feeSource The RiskModule whose `feeRecipient` receives the fees.
    /// @param targets Contracts registered at deployment, with `kinds`.
    // Permit2 and the fee source must hold code, which a zero address does not.
    // forge-lint: disable-start(missing-zero-check)
    constructor(
        address authority,
        address permit2,
        address feeSource,
        address[] memory targets,
        TargetKind[] memory kinds
    ) AccessManaged(authority) {
        // forge-lint: disable-end(missing-zero-check)
        if (permit2.code.length == 0) revert InvalidAddress(permit2);
        if (feeSource.code.length == 0) revert InvalidAddress(feeSource);
        if (targets.length != kinds.length) revert InvalidAmount();
        PERMIT2 = ISignatureTransfer(permit2);
        FEE_SOURCE = feeSource;
        // The deployment's own target list; a bad entry reverts the deployment, as intended. Down to _setTarget, the
        // calls before each event are the AccessManager's `canCall` check (`restricted`) and a view of the adapter being
        // registered.
        // forge-lint: disable-start(calls-loop, require-revert-in-loop, reentrancy-events)
        for (uint256 i = 0; i < targets.length; ++i) {
            _setTarget(targets[i], kinds[i]);
        }
    }

    // ─── Registry ───

    /// @inheritdoc IAvanaRouter
    function setTarget(
        address target,
        TargetKind kind
    ) external override restricted {
        _setTarget(target, kind);
    }

    /// @inheritdoc IAvanaRouter
    function removeTarget(
        address target
    ) external override restricted {
        delete targetKind[target];
        emit TargetSet(target, TargetKind.None);
    }

    /// @inheritdoc IAvanaRouter
    function feeRecipient() public view override returns (address) {
        return IRiskModule(FEE_SOURCE).feeRecipient();
    }

    function _setTarget(
        address target,
        TargetKind kind
    ) private {
        if (target == address(0)) revert InvalidAddress(target);
        if (kind == TargetKind.None) revert UnknownTarget(target, kind);
        // An adapter that forwards for another router would read this router as the wallet.
        if (kind == TargetKind.Adapter && IAaveAdapter(target).ROUTER() != address(this)) {
            revert UnknownTarget(target, kind);
        }
        targetKind[target] = kind;
        emit TargetSet(target, kind);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop, reentrancy-events)

    /// @dev Reverts `UnknownTarget` unless `target` is registered as `kind`.
    function _only(
        address target,
        TargetKind kind
    ) internal view {
        if (targetKind[target] != kind) revert UnknownTarget(target, kind);
    }

    // ─── Fees ───

    // claimRewards runs the fee and balance helpers once per reward of a stake token, a list the Umbrella's
    // RewardsController governance bounds; a fee above its cap reverts the whole claim, as intended. The call before the
    // fee event is the transfer of that fee, inside the caller's nonReentrant entry point.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop, reentrancy-events)

    /// @dev Reverts `FeeAboveCap` when `fee` is above `MAX_FEE_BPS` of `basis`.
    function _cap(
        uint256 fee,
        uint256 basis
    ) internal pure {
        uint256 cap = basis * MAX_FEE_BPS / BPS;
        if (fee > cap) revert FeeAboveCap(fee, cap);
    }

    /// @dev The fee recipient for a fee of `fee`: zero when there is no fee, else the recipient, which must exist.
    function _feeTo(
        uint256 fee
    ) internal view returns (address to) {
        if (fee == 0) return address(0);
        to = feeRecipient();
        if (to == address(0)) revert NoFeeRecipient();
    }

    /// @dev Pays `fee` of `token` from the router's balance (proceeds it holds) to the fee recipient.
    function _payFee(
        address token,
        uint256 fee
    ) internal {
        if (fee == 0) return;
        address to = _feeTo(fee);
        IERC20(token).safeTransfer(to, fee);
        emit FeePaid(msg.sender, msg.sig, token, fee, to);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop, reentrancy-events)

    /// @dev Pulls `fee` of `token` from the wallet to the fee recipient (the call's only `Pull` leg).
    function _pullFee(
        Pull calldata pull,
        address token,
        uint256 fee
    ) internal {
        if (fee == 0) return;
        Leg[] memory legs = new Leg[](1);
        legs[0] = Leg({token: token, amount: fee, to: _feeTo(fee)});
        _pull(pull, legs);
        // The calls before are the wallet's own pull (Permit2 or the token), inside the caller's nonReentrant entry point.
        // forge-lint: disable-next-line(reentrancy-events)
        emit FeePaid(msg.sender, msg.sig, token, fee, legs[0].to);
    }

    /// @dev Pulls an amount to the router and a fee in the same token to the fee recipient.
    function _pullWithFee(
        Pull calldata pull,
        address token,
        uint256 amount,
        uint256 fee
    ) internal {
        Leg[] memory legs = new Leg[](2);
        legs[0] = Leg({token: token, amount: amount, to: address(this)});
        legs[1] = Leg({token: token, amount: fee, to: _feeTo(fee)});
        _pull(pull, legs);
        // The calls before are the wallet's own pull (Permit2 or the token), inside the caller's nonReentrant entry point.
        // forge-lint: disable-next-line(reentrancy-events)
        if (fee != 0) emit FeePaid(msg.sender, msg.sig, token, fee, legs[1].to);
    }

    // ─── Pulls ───

    // A call has at most three legs and as many permits; a leg or permit that does not match reverts the whole pull, as
    // intended. `j` counts the Permit2 entries matched, from zero. One branch per way to pay, each with its checks.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop, uninitialized-local)

    /// @dev Makes the call's non-zero `legs` from `msg.sender`: by one Permit2 batch whose entries match the legs in
    /// order, or by `transferFrom` of each token's total to the router (after any EIP-2612 permit, whose value must be
    /// that total) and then the legs that go elsewhere from the router.
    // forge-lint: disable-next-line(cyclomatic-complexity)
    function _pull(
        Pull calldata pull,
        Leg[] memory legs
    ) internal {
        uint256 entries = pull.permit2.permitted.length;
        if (entries != 0) {
            ISignatureTransfer.SignatureTransferDetails[] memory details =
                new ISignatureTransfer.SignatureTransferDetails[](entries);
            uint256 j;
            for (uint256 i = 0; i < legs.length; ++i) {
                if (legs[i].amount == 0) continue;
                if (j == entries || pull.permit2.permitted[j].token != legs[i].token) revert PullMismatch();
                details[j++] =
                    ISignatureTransfer.SignatureTransferDetails({to: legs[i].to, requestedAmount: legs[i].amount});
            }
            if (j != entries) revert PullMismatch();
            PERMIT2.permitTransferFrom(pull.permit2, details, msg.sender, pull.signature);
            return;
        }
        for (uint256 k = 0; k < pull.permits.length; ++k) {
            TokenPermit calldata p = pull.permits[k];
            if (p.value == 0 || p.value != _total(legs, p.token, legs.length)) revert PullMismatch();
            _permit(p, msg.sender);
        }
        for (uint256 i = 0; i < legs.length; ++i) {
            // The first leg of each token pulls that token's total.
            if (legs[i].amount == 0 || _total(legs, legs[i].token, i) != 0) continue;
            IERC20(legs[i].token).safeTransferFrom(msg.sender, address(this), _total(legs, legs[i].token, legs.length));
        }
        for (uint256 i = 0; i < legs.length; ++i) {
            if (legs[i].amount != 0 && legs[i].to != address(this)) {
                IERC20(legs[i].token).safeTransfer(legs[i].to, legs[i].amount);
            }
        }
    }

    /// @dev Runs an EIP-2612 permit of `owner` for the router; a failed permit is skipped (someone may have submitted
    /// it already), and the pull that follows needs the allowance either way.
    function _permit(
        TokenPermit calldata p,
        address owner
    ) internal {
        try IERC20Permit(p.token).permit(owner, address(this), p.value, p.deadline, p.v, p.r, p.s) {} catch {}
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop, uninitialized-local)

    /// @dev Sum of the legs of `token` before index `end`.
    function _total(
        Leg[] memory legs,
        address token,
        uint256 end
    ) private pure returns (uint256 sum) {
        for (uint256 i = 0; i < end; ++i) {
            if (legs[i].token == token) sum += legs[i].amount;
        }
    }

    // ─── Balances ───

    // Once per reward of a claim at most (see the fee helpers above).
    // forge-lint: disable-start(calls-loop)

    function _balance(
        address token
    ) internal view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    /// @dev Sends the router's whole balance of `token` to `to`; returns the amount.
    function _forward(
        address token,
        address to
    ) internal returns (uint256 amount) {
        amount = _balance(token);
        if (amount != 0) IERC20(token).safeTransfer(to, amount);
    }

    // forge-lint: disable-end(calls-loop)
}
