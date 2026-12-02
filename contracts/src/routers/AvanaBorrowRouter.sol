// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Oracle} from "../dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {IPositionPermitV4} from "../dependencies/uniswap-v4/IPositionPermitV4.sol";
import {IPositionPermitV3} from "../dependencies/uniswap/IPositionPermitV3.sol";
import {IAaveAdapter} from "../interfaces/IAaveAdapter.sol";
import {IAvanaBorrowRouter} from "../interfaces/IAvanaBorrowRouter.sol";
import {ILPVault} from "../interfaces/ILPVault.sol";
import {ILoopExecutor} from "../interfaces/ILoopExecutor.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {AvanaRouterBase} from "./AvanaRouterBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title AvanaBorrowRouter
/// @notice Borrow and Loop actions in one call each, fee included: the router calls a registered AaveAdapter as the
/// wallet that called it (the adapter's `ROUTER` forwarding), takes the wallet's tokens by one signature, and forwards
/// the fee to the fee recipient.
/// @dev Not upgradeable; holds nothing after a call. Every adapter call carries `msg.sender` as its 20-byte suffix and
/// nothing else, so the router can only act for its own caller.
contract AvanaBorrowRouter is IAvanaBorrowRouter, AvanaRouterBase {
    using SafeERC20 for IERC20;

    constructor(
        address authority,
        address permit2,
        address feeSource,
        address[] memory targets,
        TargetKind[] memory kinds
    ) AvanaRouterBase(authority, permit2, feeSource, targets, kinds) {}

    // ─── Collateral ───

    /// @inheritdoc IAvanaBorrowRouter
    function pledge(
        address adapter,
        bytes32 positionKey,
        NftPermit calldata nft,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 marketId, uint128 credit) {
        _only(adapter, TargetKind.Adapter);
        if (nft.manager != address(0)) _permitNft(nft, IAaveAdapter(adapter).LP_VAULT(), uint256(positionKey));
        (marketId, credit) =
            abi.decode(_act(adapter, abi.encodeCall(IAaveAdapter.pledge, (positionKey))), (uint256, uint128));
        _lpFee(adapter, marketId, credit, feeReserveId, fee, pull);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function addLiquidity(
        address adapter,
        bytes32 positionKey,
        uint256[4] calldata amounts,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint128 liquidity, uint128 credit) {
        _only(adapter, TargetKind.Adapter);
        (Leg[] memory legs, uint256 basisPerUnit) = _addLegs(adapter, positionKey, amounts, feeReserveId, fee);
        _pull(pull, legs);
        (liquidity, credit) = _addFor(adapter, legs[0].token, legs[1].token, positionKey, amounts);
        if (fee != 0) {
            _cap(fee, Math.mulDiv(credit, basisPerUnit, 1e18));
            // nonReentrant; the calls before are the wallet's pull and the adapter's top-up of its own position.
            // forge-lint: disable-next-line(reentrancy-events)
            emit FeePaid(msg.sender, msg.sig, legs[2].token, fee, legs[2].to);
        }
    }

    /// @dev The legs of an added liquidity: token0, token1, the fee; and the fee basis per 1e18 vault-token units.
    function _addLegs(
        address adapter,
        bytes32 positionKey,
        uint256[4] calldata amounts,
        uint256 feeReserveId,
        uint256 fee
    ) private view returns (Leg[] memory legs, uint256 basisPerUnit) {
        address vault = IAaveAdapter(adapter).LP_VAULT();
        uint256 marketId = ILPVault(vault).getPosition(positionKey).marketId;
        ILPVault.Market memory pool = ILPVault(vault).getMarket(marketId);
        address feeToken;
        if (fee != 0) (feeToken, basisPerUnit) = _lpFeeToken(adapter, marketId, feeReserveId);
        legs = new Leg[](3);
        legs[0] = Leg({token: pool.token0, amount: amounts[0], to: address(this)});
        legs[1] = Leg({token: pool.token1, amount: amounts[1], to: address(this)});
        // Without a fee the fee leg is empty (zero token, amount and recipient) and the pull skips it.
        // forge-lint: disable-next-line(uninitialized-local)
        legs[2] = Leg({token: feeToken, amount: fee, to: _feeTo(fee)});
    }

    /// @dev Adds the pulled tokens to the position through the adapter, paid by the router, and sends what the pool
    /// did not take back to the wallet.
    function _addFor(
        address adapter,
        address token0,
        address token1,
        bytes32 positionKey,
        uint256[4] calldata amounts
    ) private returns (uint128 liquidity, uint128 credit) {
        address vault = IAaveAdapter(adapter).LP_VAULT();
        IERC20(token0).forceApprove(vault, amounts[0]);
        IERC20(token1).forceApprove(vault, amounts[1]);
        bytes memory call =
            abi.encodeCall(IAaveAdapter.addLiquidity, (positionKey, amounts[0], amounts[1], amounts[2], amounts[3]));
        (liquidity, credit,,) = abi.decode(_act(adapter, call), (uint128, uint128, uint256, uint256));
        IERC20(token0).forceApprove(vault, 0);
        IERC20(token1).forceApprove(vault, 0);
        _forward(token0, msg.sender);
        _forward(token1, msg.sender);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function withdrawCollateral(
        address adapter,
        bytes32 positionKey,
        uint128 liquidity,
        uint256[2] calldata minAmounts,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 burned) {
        _only(adapter, TargetKind.Adapter);
        uint256 marketId = ILPVault(IAaveAdapter(adapter).LP_VAULT()).getPosition(positionKey).marketId;
        burned = abi.decode(
            _act(
                adapter,
                abi.encodeCall(
                    IAaveAdapter.withdraw, (positionKey, liquidity, minAmounts[0], minAmounts[1], msg.sender)
                )
            ),
            (uint256)
        );
        _lpFee(adapter, marketId, burned, feeReserveId, fee, pull);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function collectFees(
        address adapter,
        uint256 marketId,
        bytes32[] calldata positionKeys,
        uint256[2] calldata fees
    ) external override nonReentrant returns (uint256 received0, uint256 received1) {
        _only(adapter, TargetKind.Adapter);
        ILPVault.Market memory pool = ILPVault(IAaveAdapter(adapter).LP_VAULT()).getMarket(marketId);
        uint256 before0 = _balance(pool.token0);
        uint256 before1 = _balance(pool.token1);
        _act(adapter, abi.encodeCall(IAaveAdapter.collectFees, (marketId, positionKeys)));
        _cap(fees[0], _balance(pool.token0) - before0);
        _cap(fees[1], _balance(pool.token1) - before1);
        _payFee(pool.token0, fees[0]);
        _payFee(pool.token1, fees[1]);
        received0 = _forward(pool.token0, msg.sender);
        received1 = _forward(pool.token1, msg.sender);
    }

    // ─── Debt ───

    /// @inheritdoc IAvanaBorrowRouter
    function borrow(
        address adapter,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        uint256 fee
    ) external override nonReentrant returns (uint256 received) {
        _only(adapter, TargetKind.Adapter);
        address token = _reserveToken(adapter, marketId, reserveId);
        uint256 before = _balance(token);
        _act(adapter, abi.encodeCall(IAaveAdapter.borrow, (marketId, reserveId, amount, address(this))));
        _cap(fee, _balance(token) - before);
        _payFee(token, fee);
        received = _forward(token, msg.sender);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function repay(
        address adapter,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 repaid) {
        _only(adapter, TargetKind.Adapter);
        if (amount == 0) revert InvalidAmount();
        address token = _reserveToken(adapter, marketId, reserveId);
        _pullWithFee(pull, token, amount, fee);
        IERC20(token).forceApprove(adapter, amount);
        repaid = IAaveAdapter(adapter).repay(marketId, reserveId, amount, msg.sender);
        IERC20(token).forceApprove(adapter, 0);
        _cap(fee, repaid);
        _forward(token, msg.sender);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function repayWithCollateral(
        address adapter,
        address operator,
        bytes32 positionKey,
        uint128 maxLiquidity,
        bytes calldata data,
        uint256 reserveId,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (uint256 repaid) {
        _only(adapter, TargetKind.Adapter);
        _only(operator, TargetKind.Operator);
        ILPVault.Position memory p = ILPVault(IAaveAdapter(adapter).LP_VAULT()).getPosition(positionKey);
        IAaveV4Spoke spoke = IAaveV4Spoke(IRiskModule(IAaveAdapter(adapter).RISK_MODULE()).getMarket(p.marketId).spoke);
        uint256 debtBefore = spoke.getUserTotalDebt(reserveId, p.account);
        _act(adapter, abi.encodeCall(IAaveAdapter.allowWithdraw, (operator, positionKey, maxLiquidity, data)));
        uint256 debtAfter = spoke.getUserTotalDebt(reserveId, p.account);
        repaid = debtBefore > debtAfter ? debtBefore - debtAfter : 0;
        _cap(fee, repaid);
        _pullFee(pull, spoke.getReserve(reserveId).underlying, fee);
    }

    // ─── Loop ───

    /// @inheritdoc IAvanaBorrowRouter
    function loop(
        address adapter,
        LoopTarget calldata t,
        ILoopExecutor.Step[] calldata steps,
        ILoopExecutor.Limits calldata limits,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (ILoopExecutor.Totals memory totals) {
        _only(adapter, TargetKind.Adapter);
        totals = abi.decode(
            _act(
                adapter,
                abi.encodeCall(IAaveAdapter.loop, (t.positionKey, t.hook, t.marketId, t.reserveId, steps, limits))
            ),
            (ILoopExecutor.Totals)
        );
        _cap(fee, totals.borrowed);
        _pullFee(pull, _reserveToken(adapter, t.marketId, t.reserveId), fee);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function deleverage(
        address adapter,
        LoopTarget calldata t,
        ILoopExecutor.Unwind calldata params,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (ILoopExecutor.UnwindTotals memory totals) {
        totals = _unwind(adapter, t, params, fee, pull, false);
    }

    /// @inheritdoc IAvanaBorrowRouter
    function close(
        address adapter,
        LoopTarget calldata t,
        ILoopExecutor.Unwind calldata params,
        uint256 fee,
        Pull calldata pull
    ) external override nonReentrant returns (ILoopExecutor.UnwindTotals memory totals) {
        totals = _unwind(adapter, t, params, fee, pull, true);
    }

    function _unwind(
        address adapter,
        LoopTarget calldata t,
        ILoopExecutor.Unwind calldata params,
        uint256 fee,
        Pull calldata pull,
        bool closing
    ) private returns (ILoopExecutor.UnwindTotals memory totals) {
        _only(adapter, TargetKind.Adapter);
        bytes memory call = closing
            ? abi.encodeCall(IAaveAdapter.close, (t.positionKey, t.hook, t.marketId, t.reserveId, params))
            : abi.encodeCall(IAaveAdapter.deleverage, (t.positionKey, t.hook, t.marketId, t.reserveId, params));
        totals = abi.decode(_act(adapter, call), (ILoopExecutor.UnwindTotals));
        _cap(fee, totals.repaid);
        _pullFee(pull, _reserveToken(adapter, t.marketId, t.reserveId), fee);
    }

    // ─── Internals ───

    /// @dev Calls the adapter as `msg.sender`: the call with the wallet appended (the adapter's `ROUTER` forwarding).
    function _act(
        address adapter,
        bytes memory call
    ) private returns (bytes memory) {
        return Address.functionCall(adapter, bytes.concat(call, bytes20(msg.sender)));
    }

    /// @dev Runs a v3 or v4 manager's NFT permit for `spender`; a failed permit is skipped (it may have been submitted
    /// already), and the pledge then needs the approval either way.
    function _permitNft(
        NftPermit calldata nft,
        address spender,
        uint256 tokenId
    ) private {
        TargetKind kind = targetKind[nft.manager];
        if (kind == TargetKind.PositionManagerV4) {
            try IPositionPermitV4(nft.manager).permit(spender, tokenId, nft.deadline, nft.nonce, nft.signature) {}
                catch {}
            return;
        }
        if (kind != TargetKind.PositionManagerV3) revert UnknownTarget(nft.manager, TargetKind.PositionManagerV3);
        if (nft.signature.length != 65) revert InvalidAmount();
        bytes32 r = bytes32(nft.signature[0:32]);
        bytes32 s = bytes32(nft.signature[32:64]);
        uint8 v = uint8(nft.signature[64]);
        try IPositionPermitV3(nft.manager).permit(spender, tokenId, nft.deadline, v, r, s) {} catch {}
    }

    /// @dev The underlying of a reserve of the market's Spoke.
    function _reserveToken(
        address adapter,
        uint256 marketId,
        uint256 reserveId
    ) private view returns (address) {
        address spoke = IRiskModule(IAaveAdapter(adapter).RISK_MODULE()).getMarket(marketId).spoke;
        return IAaveV4Spoke(spoke).getReserve(reserveId).underlying;
    }

    /// @dev Pulls an LP-value fee: `fee` of `feeReserveId`'s token, capped at `MAX_FEE_BPS` of `units` vault tokens
    /// valued by the Spoke's AaveOracle.
    function _lpFee(
        address adapter,
        uint256 marketId,
        uint256 units,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) private {
        if (fee == 0) return;
        (address token, uint256 capPerUnit) = _lpFeeToken(adapter, marketId, feeReserveId);
        _cap(fee, Math.mulDiv(units, capPerUnit, 1e18));
        _pullFee(pull, token, fee);
    }

    /// @dev The fee token of an LP-value action, a registered debt reserve of the market's Spoke, and the basis in that
    /// token of 1e18 vault-token units: `price(vault token) · 10^feeDecimals / (price(fee token) · 10^unitDecimals)`,
    /// so `MAX_FEE_BPS` of `units · basis / 1e18` is the cap.
    function _lpFeeToken(
        address adapter,
        uint256 marketId,
        uint256 feeReserveId
    ) private view returns (address token, uint256 basisPerUnit) {
        IRiskModule risk = IRiskModule(IAaveAdapter(adapter).RISK_MODULE());
        IRiskModule.Market memory m = risk.getMarket(marketId);
        if (risk.getDebtReserve(m.spoke, feeReserveId).hub == address(0)) revert NotDebtReserve(m.spoke, feeReserveId);
        IAaveV4Spoke.Reserve memory r = IAaveV4Spoke(m.spoke).getReserve(feeReserveId);
        IAaveV4Oracle oracle = IAaveV4Oracle(IAaveV4Spoke(m.spoke).ORACLE());
        token = r.underlying;
        basisPerUnit = Math.mulDiv(
            oracle.getReservePrice(m.reserveId) * 1e18,
            10 ** r.decimals,
            oracle.getReservePrice(feeReserveId) * 10 ** m.unitDecimals
        );
    }
}
