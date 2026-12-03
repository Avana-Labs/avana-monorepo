// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AccountProxy} from "./AccountProxy.sol";
import {IAaveV4Hub} from "./dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "./dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "./dependencies/aave/IAaveV4Spoke.sol";
import {IDeficitSettler} from "./interfaces/IDeficitSettler.sol";
import {ILPOracle} from "./interfaces/ILPOracle.sol";
import {ILPVault} from "./interfaces/ILPVault.sol";
import {ILiquidationModule} from "./interfaces/ILiquidationModule.sol";
import {IRiskModule} from "./interfaces/IRiskModule.sol";
import {IVaultToken} from "./interfaces/IVaultToken.sol";
import {AaveConfigLogic} from "./libraries/AaveConfigLogic.sol";
import {ClTickMath} from "./libraries/ClTickMath.sol";
import {LPPriceMath} from "./libraries/LPPriceMath.sol";
import {LiquidationMath} from "./libraries/LiquidationMath.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title LiquidationModule
/// @notice Partial liquidation in kind for every band market: Aave's `liquidationCall`, then an unwind of only the
/// liquidity worth the seized units, paid out in both pool tokens with Avana's share of the bonus split off.
/// @dev Not upgradeable, no admin. Holds tokens only inside `liquidate`.
contract LiquidationModule is ILiquidationModule, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @inheritdoc ILiquidationModule
    address public immutable override RISK_MODULE;
    /// @inheritdoc ILiquidationModule
    address public immutable override LP_VAULT;

    /// @inheritdoc ILiquidationModule
    mapping(address account => mapping(uint256 marketId => uint256 units)) public override remintEntitlement;
    mapping(uint256 marketId => uint256 units) private _reservedRemints;

    /// @dev An emptied account's position left with at most `cap / DUST_DIVISOR + 2` units of worth is unwound whole.
    uint256 internal constant DUST_DIVISOR = 1e9;

    /// @inheritdoc ILiquidationModule
    uint256 public constant override SETTLEMENT_GAS = 1_500_000;

    /// @inheritdoc ILiquidationModule
    uint256 public constant override COVER_GAS = 1_000_000;

    /// @dev One position of the plan, before ordering.
    struct Candidate {
        bytes32 key;
        uint256 credit;
        uint256 cap;
        uint256 ratio;
    }

    /// @dev Prices of one market at the oracle, read once per plan.
    struct Pricing {
        uint160 sqrtPrice;
        uint256 p0;
        uint256 p1;
        uint8 d0;
        uint8 d1;
        uint256 unitValue;
        uint256 unitScale;
    }

    /// @dev Reverts `InvalidAddress` for a zero RiskModule and `InvalidDeployment` unless the RiskModule names this
    /// module as its LiquidationModule and has an LPVault.
    constructor(
        address riskModule
    ) {
        if (riskModule == address(0)) revert InvalidAddress(riskModule);
        RISK_MODULE = riskModule;
        LP_VAULT = IRiskModule(riskModule).LP_VAULT();
        if (LP_VAULT == address(0) || IRiskModule(riskModule).LIQUIDATION_MODULE() != address(this)) {
            revert InvalidDeployment();
        }
    }

    /// @inheritdoc ILiquidationModule
    function liquidate(
        LiquidationParams calldata p
    ) external override nonReentrant returns (LiquidationResult memory r) {
        if (p.account == address(0)) revert InvalidAddress(p.account);
        if (p.receiver == address(0) || p.receiver == address(this)) revert InvalidAddress(p.receiver);
        if (p.debtToCover == 0) revert InvalidAmount();
        IRiskModule.Market memory m = IRiskModule(RISK_MODULE).getMarket(p.marketId);
        if (!m.active) revert MarketNotActive(p.marketId);

        uint256[] memory borrowed;
        address recipient;
        bool deficit;
        // Per borrowed reserve, the deficit the paid cover is worth (empty when no cover was paid).
        uint256[] memory covered;
        {
            uint256[] memory debts;
            uint256 bonusBps;
            (r.debtRepaid, r.seized, bonusBps, borrowed, debts) = _liquidationCall(m, p);
            IVaultToken(m.vaultToken).burn(address(this), r.seized);

            recipient = IRiskModule(RISK_MODULE).liquidationFeeRecipient(m.spoke, p.debtReserveId);
            if (recipient != address(0)) {
                r.feeUnits = LiquidationMath.feeUnits(r.seized, bonusBps, IRiskModule(RISK_MODULE).feeShareBps());
            }
            // An account Aave emptied also gives up its rounding dust. When debt is left, Aave reports it in every
            // borrowed reserve as a Hub deficit (`_evaluateDeficit`), and the rest of the account's liquidity covers
            // it, up to the deficit's worth. With one reserve borrowed, `debts[0]` is the debt reserve's debt before
            // the call.
            bool emptied = IAaveV4Spoke(m.spoke).getUserSuppliedAssets(m.reserveId, p.account) == 0;
            deficit = emptied && (borrowed.length > 1 || r.debtRepaid < debts[0]);
            (UnwindStep[] memory steps,) = _plan(p.account, p.marketId, m, r.seized, emptied, false);
            _unwind(steps, r);
            // A deficit's remainder goes to the fee recipient only, never to the liquidator: without one, or when it
            // refuses the tokens, the liquidity stays pledged to the borrower.
            if (deficit && recipient != address(0)) {
                uint256 deficitUnits = _deficitUnits(m, p.debtReserveId, borrowed, debts, r.debtRepaid);
                uint256 paid = _payRemainder(p, m, r, recipient, deficitUnits);
                covered = _coverShares(borrowed, debts, p.debtReserveId, r.debtRepaid, paid, deficitUnits);
            }
        }
        AaveConfigLogic.checkBacking(LP_VAULT, p.marketId, m.vaultToken);
        _settleRemintEntitlement(p.account, p.marketId, m.vaultToken, r.creditUnwound, r.seized, true);
        _payout(p, r, recipient);
        // Settling the deficits here leaves no block in which stakers can leave between a deficit and the slash. The
        // deficit the paid cover is worth is reserved first, so the Umbrella does not slash stakers for it.
        if (deficit) {
            for (uint256 i; i < borrowed.length; ++i) {
                _settleDeficit(m.spoke, borrowed[i], covered.length == 0 ? 0 : covered[i]);
            }
        }

        // forge-lint: disable-start(reentrancy-events)
        emit Liquidated(
            p.account,
            p.marketId,
            msg.sender,
            p.debtReserveId,
            r.debtRepaid,
            r.seized,
            r.creditUnwound,
            r.amount0,
            r.amount1
        );
        if (r.fee0 != 0 || r.fee1 != 0) emit FeePaid(p.account, p.marketId, recipient, r.feeUnits, r.fee0, r.fee1);
        // forge-lint: disable-end(reentrancy-events)
    }

    /// @inheritdoc ILiquidationModule
    function consumeRemintEntitlement(
        address account,
        uint256 marketId,
        uint256 amount
    ) external override nonReentrant {
        _checkAccountAdapter(account, marketId);
        remintEntitlement[account][marketId] -= amount;
        _reservedRemints[marketId] -= amount;
    }

    /// @inheritdoc ILiquidationModule
    function settleWithdrawal(
        address account,
        uint256 marketId,
        uint256 creditRemoved,
        uint256 burned
    ) external override nonReentrant {
        _checkAccountAdapter(account, marketId);
        address vaultToken = IRiskModule(RISK_MODULE).getMarket(marketId).vaultToken;
        _settleRemintEntitlement(account, marketId, vaultToken, creditRemoved, burned, false);
    }

    /// @inheritdoc ILiquidationModule
    function previewUnwind(
        address account,
        uint256 marketId,
        uint256 units
    ) external view override returns (UnwindStep[] memory steps, uint256 shortfall) {
        return _plan(account, marketId, IRiskModule(RISK_MODULE).getMarket(marketId), units, false, false);
    }

    // ─── Internals ───

    /// @dev Asks the debt reserve's Umbrella, if any, to settle a recorded deficit. The liquidator must leave it
    /// `SETTLEMENT_GAS`, so the call cannot be starved; a settlement that still fails never blocks the liquidation.
    function _settleDeficit(
        address spoke,
        uint256 debtReserveId,
        uint256 reserve
    ) internal {
        // liquidate runs this once per borrowed reserve of the account (Aave's own count). A starved settlement reverts
        // the liquidation on purpose, and a failed one only emits; the calls before that event are reads of the
        // RiskModule and the Hub and the settler's own call.
        // forge-lint: disable-start(calls-loop, require-revert-in-loop, reentrancy-events)
        address settler = IRiskModule(RISK_MODULE).deficitSettler(spoke, debtReserveId);
        if (settler == address(0)) return;
        IRiskModule.DebtReserve memory d = IRiskModule(RISK_MODULE).getDebtReserve(spoke, debtReserveId);
        if (IAaveV4Hub(d.hub).getSpokeDeficitRay(d.assetId, spoke) == 0) return;
        if (reserve != 0) {
            // The deficit the cover paid the fee recipient for is reserved before the settlement can slash for it.
            if (gasleft() < (SETTLEMENT_GAS * 64) / 63 + 10_000) revert InsufficientSettlementGas(SETTLEMENT_GAS);
            // The amount reserved is the Umbrella's own record; nothing here depends on it.
            // forge-lint: disable-next-line(unused-return)
            try IDeficitSettler(settler).reserveDeficit{gas: SETTLEMENT_GAS}(d.hub, d.assetId, spoke, reserve) {}
            catch {
                emit DeficitReservationFailed(spoke, debtReserveId, settler, reserve);
            }
        }
        // A call gets at most 63/64 of the gas left.
        if (gasleft() < (SETTLEMENT_GAS * 64) / 63 + 10_000) revert InsufficientSettlementGas(SETTLEMENT_GAS);
        try IDeficitSettler(settler).settle{gas: SETTLEMENT_GAS}(d.hub, d.assetId, spoke) {}
        catch {
            emit DeficitSettlementFailed(spoke, debtReserveId, settler);
        }
        // forge-lint: disable-end(calls-loop, require-revert-in-loop, reentrancy-events)
    }

    function _checkAccountAdapter(
        address account,
        uint256 marketId
    ) internal view {
        AccountProxy proxy = AccountProxy(account);
        if (proxy.ADAPTER() != msg.sender || proxy.MARKET_ID() != marketId) {
            revert NotAccountAdapter(account, marketId, msg.sender);
        }
    }

    /// @dev Only a liquidation burn can create an entitlement. Credit removed without a matching burn spends the
    /// account's own entitlement first. Remaining claims must still fit in the market's actual backing headroom.
    function _settleRemintEntitlement(
        address account,
        uint256 marketId,
        address vaultToken,
        uint256 removed,
        uint256 burned,
        bool liquidation
    ) internal {
        uint256 previous = remintEntitlement[account][marketId];
        uint256 entitlement = previous;
        if (removed > burned) {
            uint256 shortfall = removed - burned;
            entitlement = shortfall < entitlement ? entitlement - shortfall : 0;
        } else if (liquidation) {
            entitlement += burned - removed;
        }

        if (entitlement != 0) {
            uint256 remainingCredit = ILPVault(LP_VAULT).accountCredit(account, marketId);
            if (entitlement > remainingCredit) entitlement = remainingCredit;
        }
        uint256 reserved = _reservedRemints[marketId] - previous + entitlement;
        if (removed > burned && reserved != 0) {
            uint256 headroom =
                ILPVault(LP_VAULT).getMarket(marketId).totalCredit - IVaultToken(vaultToken).totalSupply();
            if (reserved > headroom) revert UnbackedRemintEntitlements(marketId, reserved, headroom);
        }
        if (entitlement != previous) {
            remintEntitlement[account][marketId] = entitlement;
            _reservedRemints[marketId] = reserved;
        }
    }

    /// @dev Pulls `debtToCover`, runs Aave's liquidation for this module, refunds what Aave did not take, and returns
    /// the debt repaid, the units seized, Aave's bonus at the account's health factor before the call, the reserves
    /// the account borrowed before the call and its debt in each of them before the call.
    function _liquidationCall(
        IRiskModule.Market memory m,
        LiquidationParams calldata p
    )
        internal
        returns (uint256 repaid, uint256 seized, uint256 bonusBps, uint256[] memory borrowed, uint256[] memory debts)
    {
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        (bonusBps, borrowed, debts) = _accountBefore(spoke, m.reserveId, p.account, p.debtReserveId);
        IERC20 debt = IERC20(spoke.getReserve(p.debtReserveId).underlying);
        IERC20 vt = IERC20(m.vaultToken);
        uint256 debtBefore = debt.balanceOf(address(this));
        uint256 vtBefore = vt.balanceOf(address(this));
        debt.safeTransferFrom(msg.sender, address(this), p.debtToCover);
        debt.forceApprove(address(spoke), p.debtToCover);
        spoke.liquidationCall(m.reserveId, p.debtReserveId, p.account, p.debtToCover, false);
        debt.forceApprove(address(spoke), 0);
        uint256 left = debt.balanceOf(address(this)) - debtBefore;
        repaid = p.debtToCover - left;
        if (left != 0) debt.safeTransfer(msg.sender, left);
        seized = vt.balanceOf(address(this)) - vtBefore;
        if (seized == 0) revert NothingSeized(p.account);
    }

    /// @dev Before the call: Aave's bonus at the account's health factor, the reserves it borrows and its debt in each.
    function _accountBefore(
        IAaveV4Spoke spoke,
        uint256 reserveId,
        address account,
        uint256 debtReserveId
    ) internal view returns (uint256 bonusBps, uint256[] memory borrowed, uint256[] memory debts) {
        IAaveV4Spoke.UserAccountData memory data = spoke.getUserAccountData(account);
        // Aave's bonus curve underflows at or above 1; such an account is refused by `liquidationCall` itself, with
        // Aave's own error.
        if (data.healthFactor < LiquidationMath.HEALTH_FACTOR_ONE) {
            bonusBps = spoke.getLiquidationBonus(reserveId, account, data.healthFactor);
        }
        borrowed = _borrowedReserves(spoke, account, debtReserveId, data.borrowCount);
        debts = new uint256[](borrowed.length);
        for (uint256 i; i < borrowed.length; ++i) {
            // forge-lint: disable-next-line(calls-loop)
            debts[i] = spoke.getUserTotalDebt(borrowed[i], account);
        }
    }

    /// @dev The deficit Aave reported when it emptied the account, in vault-token units at the market's oracle,
    /// rounded up and with a rounding margin so the units cover it in full. Each borrowed reserve's deficit is the debt
    /// the call did not repay: the debt reserve's debt before the call less the repayment, and the whole debt of any
    /// other reserve. Each is valued at the Spoke's own `AaveOracle`, the price Aave valued that debt at, in the
    /// 18-decimal USD of `_pricing`.
    function _deficitUnits(
        IRiskModule.Market memory m,
        uint256 debtReserveId,
        uint256[] memory borrowed,
        uint256[] memory debts,
        uint256 repaid
    ) internal view returns (uint256) {
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        IAaveV4Oracle oracle = IAaveV4Oracle(spoke.ORACLE());
        uint8 priceDecimals = oracle.decimals();
        uint256 usdValue;
        for (uint256 i; i < borrowed.length; ++i) {
            uint256 owed = debts[i];
            if (borrowed[i] == debtReserveId) owed = owed > repaid ? owed - repaid : 0;
            if (owed == 0) continue;
            // forge-lint: disable-start(calls-loop, uninitialized-local)
            uint256 price = oracle.getReservePrice(borrowed[i]);
            usdValue += LiquidationMath.debtValue(owed, price, spoke.getReserve(borrowed[i]).decimals, priceDecimals);
            // forge-lint: disable-end(calls-loop, uninitialized-local)
        }
        Pricing memory pr = _pricing(ILPOracle(m.lpOracle));
        // A rounding margin: one raw unit of each pool token, the most that rounding token amounts down (the pool's
        // payout, the valuation's amounts) can take from the cover, and one for each of the valuation's two floors.
        usdValue += LiquidationMath.value(1, 1, pr.p0, pr.p1, pr.d0, pr.d1) + 2;
        return LiquidationMath.unitsFor(usdValue, pr.unitValue, pr.unitScale);
    }

    /// @dev The reserves `account` borrows on `spoke`, in reserve order: the debt reserve alone unless Aave counts more.
    function _borrowedReserves(
        IAaveV4Spoke spoke,
        address account,
        uint256 debtReserveId,
        uint256 borrowCount
    ) internal view returns (uint256[] memory ids) {
        if (borrowCount <= 1) {
            ids = new uint256[](1);
            ids[0] = debtReserveId;
            return ids;
        }
        ids = new uint256[](borrowCount);
        uint256 reserveCount = spoke.getReserveCount();
        uint256 n = 0;
        // The reserve ids count from zero.
        // forge-lint: disable-next-line(uninitialized-local)
        for (uint256 id; id < reserveCount && n < borrowCount; ++id) {
            // Only the borrowing flag is needed; `n` counts the borrowed reserves found, from zero.
            // forge-lint: disable-start(calls-loop, unused-return, uninitialized-local)
            (, bool borrowing) = spoke.getUserReserveStatus(id, account);
            if (borrowing) ids[n++] = id;
            // forge-lint: disable-end(calls-loop, unused-return, uninitialized-local)
        }
    }

    /// @dev Unwinds the liquidity of an emptied account's positions in the market worth `units` at the oracle price,
    /// the deficit Aave reported (`_deficitUnits`), or all of it when it is worth less, and sends the tokens to
    /// `recipient`, which covers that deficit, or to the receiver when there is none or a transfer to it fails, so
    /// the recipient can never block a liquidation. The plan is the seizure's with each partial step's credit rounded
    /// up, so the tokens are worth at least the deficit. The rest of the account's credit stays pledged to the
    /// borrower without vault-token supply, and `_settleRemintEntitlement` lets it be re-supplied. The credit removed
    /// is added to `r.creditUnwound`.
    function _payRemainder(
        LiquidationParams calldata p,
        IRiskModule.Market memory m,
        LiquidationResult memory r,
        address recipient,
        uint256 units
    ) internal returns (uint256 paid) {
        (UnwindStep[] memory steps,) = _plan(p.account, p.marketId, m, units, true, true);
        uint256 credit;
        uint256 amount0;
        uint256 amount1;
        for (uint256 i; i < steps.length; ++i) {
            // Each step pays the recipient directly. A recipient that refuses the tokens reverts that step's unwind,
            // which leaves its liquidity pledged, and ends the cover there with `RemainderRefused`: the rest stays with
            // the borrower until governance points the fee recipient elsewhere, and nothing ever reaches the
            // liquidator. A step always has COVER_GAS, so a liquidator who passes too little gas
            // reverts the whole liquidation instead of skipping the cover (a call gets at most 63/64 of the gas left).
            // Reverting the whole liquidation is the intent here.
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (gasleft() < (COVER_GAS * 64) / 63 + 10_000) revert InsufficientCoverGas(COVER_GAS);
            // forge-lint: disable-start(calls-loop, unused-return, uninitialized-local)
            try ILPVault(LP_VAULT).unwind(steps[i].positionKey, steps[i].credit, 0, 0, recipient) returns (
                uint128, uint128 removed, uint256 a0, uint256 a1
            ) {
                credit += removed;
                amount0 += a0;
                amount1 += a1;
                paid += steps[i].units;
            } catch {
                // A refusing recipient never blocks a bad-debt liquidation; the monitor pages on the event so
                // governance can point the reserve's fee recipient elsewhere (design/umbrella.md, Decision 13).
                // forge-lint: disable-next-line(reentrancy-events)
                emit RemainderRefused(p.account, p.marketId, recipient, steps[i].positionKey, steps[i].credit);
                break;
            }
            // forge-lint: disable-end(calls-loop, unused-return, uninitialized-local)
        }
        if (credit == 0) return 0;
        r.creditUnwound += credit;
        // nonReentrant holds the lock across the calls before this event.
        // forge-lint: disable-next-line(reentrancy-events)
        emit RemainderPaid(p.account, p.marketId, recipient, credit, amount0, amount1);
    }

    /// @dev Each borrowed reserve's share of the deficit a cover worth `paid` units pays for: the reserve's deficit (the
    /// debt reserve's debt before the call less the repayment, the whole debt of any other) when the cover is worth the
    /// whole deficit (`deficitUnits`), else that deficit in proportion, rounded down.
    function _coverShares(
        uint256[] memory borrowed,
        uint256[] memory debts,
        uint256 debtReserveId,
        uint256 repaid,
        uint256 paid,
        uint256 deficitUnits
    ) internal pure returns (uint256[] memory shares) {
        shares = new uint256[](borrowed.length);
        if (paid == 0) return shares;
        for (uint256 i; i < borrowed.length; ++i) {
            uint256 owed = debts[i];
            if (borrowed[i] == debtReserveId) owed = owed > repaid ? owed - repaid : 0;
            shares[i] = paid >= deficitUnits ? owed : Math.mulDiv(owed, paid, deficitUnits);
        }
    }

    /// @dev Unwinds each step to this module; the sums land in `r.amount0` and `r.amount1` before the fee split.
    function _unwind(
        UnwindStep[] memory steps,
        LiquidationResult memory r
    ) internal {
        for (uint256 i; i < steps.length; ++i) {
            // The liquidity removed is not needed: the credit removed and the token amounts are.
            // forge-lint: disable-start(calls-loop, unused-return)
            (, uint128 removed, uint256 a0, uint256 a1) =
                ILPVault(LP_VAULT).unwind(steps[i].positionKey, steps[i].credit, 0, 0, address(this));
            // forge-lint: disable-end(calls-loop, unused-return)
            r.creditUnwound += removed;
            r.amount0 += a0;
            r.amount1 += a1;
        }
    }

    /// @dev Splits the unwound tokens: Avana's share of the bonus to `recipient`, the rest to the receiver.
    function _payout(
        LiquidationParams calldata p,
        LiquidationResult memory r,
        address recipient
    ) internal {
        r.fee0 = LiquidationMath.feePart(r.amount0, r.feeUnits, r.seized);
        r.fee1 = LiquidationMath.feePart(r.amount1, r.feeUnits, r.seized);
        ILPVault.Market memory pool = ILPVault(LP_VAULT).getMarket(p.marketId);
        // Resolve the actual fee split before enforcing the receiver's minimums and reporting its payout.
        if (!_trySend(pool.token0, recipient, r.fee0)) r.fee0 = 0;
        if (!_trySend(pool.token1, recipient, r.fee1)) r.fee1 = 0;
        if (r.fee0 == 0 && r.fee1 == 0) r.feeUnits = 0;
        r.amount0 -= r.fee0;
        r.amount1 -= r.fee1;
        if (r.amount0 < p.minAmount0) revert BelowMinimum(0, r.amount0, p.minAmount0);
        if (r.amount1 < p.minAmount1) revert BelowMinimum(1, r.amount1, p.minAmount1);
        _send(pool.token0, p.receiver, r.amount0);
        _send(pool.token1, p.receiver, r.amount1);
    }

    /// @dev The unwind plan: the account's positions in the market ordered by excess per credit unit, least first, each
    /// covering at most its worth at the oracle price. With `sweepDust`, a position left with only rounding dust of its
    /// worth is unwound whole. A partial step's credit is rounded down (the liquidator's payout), or up with `roundUp`
    /// (a deficit's cover, which must be worth at least the units).
    function _plan(
        address account,
        uint256 marketId,
        IRiskModule.Market memory m,
        uint256 units,
        bool sweepDust,
        bool roundUp
    ) internal view returns (UnwindStep[] memory steps, uint256 shortfall) {
        Candidate[] memory c = _candidates(account, marketId, m);
        _sort(c);
        UnwindStep[] memory all = new UnwindStep[](c.length);
        uint256 n = 0;
        for (uint256 i = 0; i < c.length && units != 0; ++i) {
            uint256 take = units < c[i].cap ? units : c[i].cap;
            units -= take;
            // Rounding dust: at most one part in 10^9 of the position's worth, plus two units.
            if (sweepDust && c[i].cap - take <= c[i].cap / DUST_DIVISOR + 2) take = c[i].cap;
            // A position whose whole worth is taken is unwound whole, with no rounding dust left behind.
            uint256 credit = take == c[i].cap
                ? c[i].credit
                : roundUp
                    ? LiquidationMath.creditForUp(take, c[i].credit, c[i].cap)
                    : LiquidationMath.creditFor(take, c[i].credit, c[i].cap);
            // Below one credit unit of this position: dust the liquidator forgoes.
            if (credit == 0) continue;
            // At most the record's uint128 credit (take <= cap).
            // forge-lint: disable-next-line(unsafe-typecast)
            all[n++] = UnwindStep({positionKey: c[i].key, credit: uint128(credit), units: take});
        }
        // Copied into an array of the final length (no in-place length rewrite, which formal tools cannot follow).
        steps = new UnwindStep[](n);
        for (uint256 i = 0; i < n; ++i) {
            steps[i] = all[i];
        }
        shortfall = units;
    }

    /// @dev The account's positions in the market with credit, valued at the market's oracle.
    function _candidates(
        address account,
        uint256 marketId,
        IRiskModule.Market memory m
    ) internal view returns (Candidate[] memory c) {
        ILPVault vault = ILPVault(LP_VAULT);
        bytes32[] memory keys = vault.positionsOf(account);
        if (keys.length == 0) return c;
        Candidate[] memory all = new Candidate[](keys.length);
        Pricing memory pr = _pricing(ILPOracle(m.lpOracle));
        uint256 n = 0;
        for (uint256 i; i < keys.length; ++i) {
            // forge-lint: disable-start(calls-loop, unused-return)
            ILPVault.Position memory pos = vault.getPosition(keys[i]);
            if (pos.marketId != marketId || pos.credit == 0) continue;
            // Only the ticks: the record's liquidity is what backs the credit.
            (, int24 lower, int24 upper,) = vault.positionInfo(keys[i]);
            // forge-lint: disable-end(calls-loop, unused-return)
            (uint256 a0, uint256 a1) = LPPriceMath.amounts(
                pr.sqrtPrice, ClTickMath.getSqrtPriceAtTick(lower), ClTickMath.getSqrtPriceAtTick(upper), pos.liquidity
            );
            uint256 cap = LiquidationMath.capacity(
                LiquidationMath.value(a0, a1, pr.p0, pr.p1, pr.d0, pr.d1), pr.unitValue, pr.unitScale, pos.credit
            );
            all[n++] = Candidate({
                key: keys[i], credit: pos.credit, cap: cap, ratio: LiquidationMath.excessRatio(cap, pos.credit)
            });
        }
        // Copied into an array of the final length (no in-place length rewrite).
        c = new Candidate[](n);
        for (uint256 i = 0; i < n; ++i) {
            c[i] = all[i];
        }
    }

    /// @dev The oracle's prices and the value of one whole vault token.
    function _pricing(
        ILPOracle oracle
    ) internal view returns (Pricing memory pr) {
        (pr.p0, pr.p1, pr.sqrtPrice) = oracle.getPrices();
        (address t0, address t1) = oracle.tokens();
        (pr.d0, pr.d1) = (IERC20Metadata(t0).decimals(), IERC20Metadata(t1).decimals());
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        pr.unitValue = LiquidationMath.value(u0, u1, pr.p0, pr.p1, pr.d0, pr.d1);
        if (pr.unitValue == 0) pr.unitValue = 1;
        pr.unitScale = 10 ** oracle.unitDecimals();
    }

    /// @dev Insertion sort by excess ratio, least first; ties keep the LPVault's order. At most `MAX_POSITIONS` items.
    function _sort(
        Candidate[] memory c
    ) internal pure {
        for (uint256 i = 1; i < c.length; ++i) {
            Candidate memory x = c[i];
            uint256 j = i;
            while (j != 0 && c[j - 1].ratio > x.ratio) {
                c[j] = c[j - 1];
                --j;
            }
            c[j] = x;
        }
    }

    function _send(
        address token,
        address to,
        uint256 amount
    ) internal {
        if (amount != 0) IERC20(token).safeTransfer(to, amount);
    }

    /// @dev `transfer` that reports failure instead of reverting. A token with no code, or one that returns false, fails.
    function _trySend(
        address token,
        address to,
        uint256 amount
    ) internal returns (bool) {
        if (amount == 0) return true;
        if (to == address(0)) return false;
        // solhint-disable-next-line avoid-low-level-calls
        (bool ok, bytes memory ret) = token.call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (ret.length == 0 && token.code.length == 0) || (ret.length != 0 && ret.length < 32)) return false;
        return ret.length == 0 || abi.decode(ret, (bool));
    }
}
