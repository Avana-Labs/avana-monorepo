// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {IV4Router} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/interfaces/IV4Router.sol";
import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {IAaveV3FlashLoanReceiver} from "../dependencies/aave/IAaveV3FlashLoanReceiver.sol";
import {IAaveV3Pool} from "../dependencies/aave/IAaveV3Pool.sol";
import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IUniversalRouter} from "../dependencies/uniswap-v4/IUniversalRouter.sol";
import {UniswapV4State} from "../integrations/UniswapV4State.sol";
import {IAaveAdapter} from "../interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../interfaces/ILoopHook.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../interfaces/IUniswapV4Integration.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @title LoopExecutor
/// @notice Runs a wallet's loop, deleverage and close on one pledged NFT of a LoopHook pool in one transaction.
/// @dev Not upgradeable, no admin. Only the AaveAdapter calls `loop` and `unwind`, inside the wallet's own call; the
/// adapter authorizes this executor because the pool's approved hook names it (`ILoopHook.EXECUTOR`). Holds tokens only
/// inside a call: every balance is measured as a delta from the start of the step or unwind, every allowance it grants
/// is cleared before the call returns, and what is left goes to the wallet. Each top-up is checked against the liquidity
/// the hook saw the PositionManager add to that pool and NFT (`ILoopHook.observedLiquidity`). A debt reserve that is a
/// pool token swaps through the Loop pool itself; any other (a routed debt asset the hook approves, GHO first) swaps
/// into and out of both pool tokens by quoted multi-hop paths.
contract LoopExecutor is ILoopExecutor, IAaveV3FlashLoanReceiver {
    using SafeERC20 for IERC20;

    /// @inheritdoc ILoopExecutor
    uint256 public constant override MAX_STEPS = 8;
    /// @inheritdoc ILoopExecutor
    uint256 public constant override MAX_HOPS = 3;
    /// @dev Universal Router command `V4_SWAP`.
    bytes1 private constant V4_SWAP = 0x10;
    /// @dev The v4 router actions of one swap: `Actions.SWAP_EXACT_IN` (0x07), `SETTLE_ALL` (0x0c), `TAKE_ALL` (0x0f).
    bytes private constant SWAP_ACTIONS = hex"070c0f";

    /// @inheritdoc ILoopExecutor
    address public immutable override HOOK;
    /// @inheritdoc ILoopExecutor
    address public immutable override ADAPTER;
    /// @inheritdoc ILoopExecutor
    address public immutable override ROUTER;
    /// @inheritdoc ILoopExecutor
    address public immutable override FLASH_POOL;
    /// @notice The RiskModule of the adapter's markets.
    IRiskModule public immutable RISK_MODULE;
    /// @notice The Uniswap v4 LPVault that holds the pledged NFTs.
    IUniswapV4Integration public immutable VAULT;
    /// @notice The PoolManager, whose price each swap is checked against.
    IUniswapV4PoolManager public immutable POOL_MANAGER;
    /// @notice Permit2, through which the router pulls the swap input.
    IAllowanceTransfer public immutable PERMIT2;

    /// @dev One loop's or unwind's resolved pool (its fee, spacing, `PoolId` and tokens), position, debt reserve and
    /// deadline. `routed` when the debt token is neither pool token.
    struct LoopContext {
        uint24 fee;
        int24 tickSpacing;
        bytes32 pool;
        bytes32 positionKey;
        address wallet;
        address account;
        address spoke;
        uint256 reserveId;
        IERC20 debtToken;
        IERC20 token0;
        IERC20 token1;
        bool routed;
        uint256 deadline;
    }

    /// @dev Hash of the open flash loan's callback data; zero outside an unwind.
    bytes32 private transient _flashContext;
    /// @dev What the open unwind's callback swapped from each pool token and paid, read back once the loan returns.
    uint256 private transient _flashIn0;
    uint256 private transient _flashOut0;
    uint256 private transient _flashIn1;
    uint256 private transient _flashOut1;
    uint256 private transient _flashPremium;

    /// @param hook The LoopHook's address; it is deployed after this executor and names it.
    /// @param adapter The AaveAdapter of the Uniswap v4 LPVault's markets.
    /// @param router Universal Router with the v4 exact-input ABI pinned in this repository (2.0).
    /// @param permit2 Permit2.
    /// @param flashPool The Aave V3 Pool that lends the unwind's flash loan.
    // Each address but the hook must hold code, which a zero address does not; the hook's constructor checks this one.
    // forge-lint: disable-start(missing-zero-check)
    constructor(
        address hook,
        address adapter,
        address router,
        IAllowanceTransfer permit2,
        address flashPool
    ) {
        if (
            hook == address(0) || adapter.code.length == 0 || router.code.length == 0
                || address(permit2).code.length == 0 || flashPool.code.length == 0
        ) revert InvalidDeployment();
        HOOK = hook;
        ADAPTER = adapter;
        RISK_MODULE = IRiskModule(IAaveAdapter(adapter).RISK_MODULE());
        VAULT = IUniswapV4Integration(IAaveAdapter(adapter).LP_VAULT());
        POOL_MANAGER = IUniswapV4PoolManager(VAULT.POOL_MANAGER());
        ROUTER = router;
        PERMIT2 = permit2;
        FLASH_POOL = flashPool;
    }

    // forge-lint: disable-end(missing-zero-check)

    // ─── Loop ───

    /// @inheritdoc ILoopExecutor
    function loop(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        Step[] calldata steps,
        Limits calldata limits
    ) external override returns (Totals memory totals) {
        if (msg.sender != ADAPTER) revert OnlyAdapter();
        if (
            block.timestamp > limits.deadline || steps.length == 0 || steps.length > MAX_STEPS
                || limits.minHealthFactor < 1e18 || limits.minTotalLiquidityAdded == 0 || limits.maxFinalDebt == 0
        ) revert InvalidLimits();
        LoopContext memory ctx = _context(wallet, positionKey, marketId, reserveId, true, limits.deadline);
        for (uint256 i; i < steps.length; ++i) {
            _step(ctx, steps[i], totals);
        }
        (totals.finalDebt, totals.healthFactor) = _accountState(ctx);
        if (
            totals.liquidityAdded < limits.minTotalLiquidityAdded || totals.finalDebt > limits.maxFinalDebt
                || totals.healthFactor < limits.minHealthFactor
        ) revert FinalLimits(totals.liquidityAdded, totals.finalDebt, totals.healthFactor);
        // Only the adapter can enter the loop, and it holds its reentrancy lock through this event.
        // forge-lint: disable-next-line(reentrancy-events)
        emit LoopExecuted(wallet, positionKey, marketId, reserveId, totals);
    }

    /// @dev Resolves the market's pool and the debt reserve: the pool must be the hook's and hold no native ETH, the
    /// reserve registered on the market Spoke's own Hub, and for a loop (`opening`) one of the two pool tokens or a
    /// routed debt asset the hook approves. An unwind only lowers risk and accepts any reserve on that Hub.
    function _context(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        bool opening,
        uint256 deadline
    ) private view returns (LoopContext memory ctx) {
        IRiskModule.Market memory market = RISK_MODULE.getMarket(marketId);
        UniswapV4PoolKey memory key = VAULT.poolKey(market.pool);
        if (key.hooks != HOOK || key.currency0 == address(0)) revert WrongPool(market.pool);
        IRiskModule.DebtReserve memory reserve = RISK_MODULE.getDebtReserve(market.spoke, reserveId);
        bool routed = reserve.asset != key.currency0 && reserve.asset != key.currency1;
        if (
            reserve.hub == address(0) || reserve.hub != RISK_MODULE.getSpoke(market.spoke).hub
                || (routed && opening && !ILoopHook(HOOK).isRoutedDebtAsset(reserve.asset))
        ) revert UnsupportedDebtAsset(reserveId, reserve.asset);
        ctx = LoopContext({
            fee: key.fee,
            tickSpacing: key.tickSpacing,
            pool: market.pool,
            positionKey: positionKey,
            wallet: wallet,
            account: VAULT.getPosition(positionKey).account,
            spoke: market.spoke,
            reserveId: reserveId,
            debtToken: IERC20(reserve.asset),
            token0: IERC20(key.currency0),
            token1: IERC20(key.currency1),
            routed: routed,
            deadline: deadline
        });
    }

    // The eight-step limit bounds the external calls, and two legs of at most three hops bound each step's swaps. Each
    // step supplies collateral for the next draw, and a failed check reverts the whole loop, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)
    function _step(
        LoopContext memory ctx,
        Step calldata step,
        Totals memory totals
    ) private {
        _checkStep(ctx, step);
        uint256[3] memory before = _balances(ctx);
        uint256 drawn =
            IAaveAdapter(ADAPTER).borrowForLoop(ctx.wallet, ctx.positionKey, ctx.reserveId, step.borrowAmount);
        // The measured delta must match the actual loan. Any prior balance is already in `before`.
        // forge-lint: disable-next-line(incorrect-strict-equality)
        if (drawn != step.borrowAmount || ctx.debtToken.balanceOf(address(this)) - before[0] != drawn) {
            revert InvalidStep();
        }
        uint256[2] memory amounts;
        if (ctx.routed) {
            for (uint256 i; i < 2; ++i) {
                Leg calldata leg = step.legs[i];
                if (leg.amountIn == 0) continue;
                amounts[i] = _swap(
                    ctx, ctx.debtToken, _token(ctx, i), leg.amountIn, leg.minOut, leg.sqrtPriceLimitX96, leg.path
                );
                totals.routedIn[i] += leg.amountIn;
                totals.routedOut[i] += amounts[i];
            }
        } else {
            uint256 debtSide = ctx.debtToken == ctx.token0 ? 0 : 1;
            if (step.swapAmount != 0) {
                IERC20 other = _token(ctx, 1 - debtSide);
                amounts[1 - debtSide] = _swap(
                    ctx,
                    ctx.debtToken,
                    other,
                    step.swapAmount,
                    step.minSwapOut,
                    step.sqrtPriceLimitX96,
                    _poolPath(ctx, other)
                );
            }
            amounts[debtSide] = drawn - step.swapAmount;
            totals.swappedIn += step.swapAmount;
            totals.swappedOut += amounts[1 - debtSide];
        }
        totals.liquidityAdded += _topUp(ctx, step.minLiquidityAdded, amounts);
        _settle(ctx, before, totals);
        totals.borrowed += drawn;
    }

    /// @dev A step borrows and adds at least some liquidity. On the single-pool path it carries no legs and swaps at
    /// most its loan: no swap (`swapAmount == 0`, a top-up in the debt token alone) carries no output minimum or price
    /// limit, a swap carries both, the limit strictly inside the pool's price range. A routed step carries no
    /// single-pool swap and two legs that spend exactly its loan.
    function _checkStep(
        LoopContext memory ctx,
        Step calldata step
    ) private view {
        bool swaps = step.swapAmount != 0;
        if (
            step.borrowAmount == 0 || step.minLiquidityAdded == 0 || step.swapAmount > step.borrowAmount
                || swaps != (step.minSwapOut != 0)
                || (swaps ? ctx.routed || !_validLimit(step.sqrtPriceLimitX96) : step.sqrtPriceLimitX96 != 0)
        ) revert InvalidStep();
        if (!ctx.routed) {
            if (step.legs.length != 0) revert InvalidRoute();
            return;
        }
        if (step.legs.length != 2 || uint256(step.legs[0].amountIn) + step.legs[1].amountIn != step.borrowAmount) {
            revert InvalidRoute();
        }
        for (uint256 i; i < 2; ++i) {
            _checkLeg(step.legs[i], step.legs[i].amountIn != 0, address(_token(ctx, i)));
        }
    }

    /// @dev A leg that swaps carries a minimum, a valid price limit and a path of one to `MAX_HOPS` hops ending at
    /// `tokenOut`, each hop through a hookless pool or a Loop pool of this executor's hook, with no hook data; a leg that
    /// does not swap carries none of these.
    function _checkLeg(
        Leg calldata leg,
        bool swaps,
        address tokenOut
    ) private view {
        uint256 hops = leg.path.length;
        if (
            swaps != (leg.minOut != 0)
                || (swaps
                        ? !_validLimit(leg.sqrtPriceLimitX96) || hops == 0 || hops > MAX_HOPS
                        || Currency.unwrap(leg.path[hops - 1].intermediateCurrency) != tokenOut
                        : leg.sqrtPriceLimitX96 != 0 || hops != 0)
        ) revert InvalidRoute();
        for (uint256 i; i < hops; ++i) {
            address hooks = address(leg.path[i].hooks);
            if ((hooks != address(0) && hooks != HOOK) || leg.path[i].hookData.length != 0) revert InvalidRoute();
        }
    }

    /// @dev Pays the debt token the pool did not take back on the account and refunds what that leaves, and sends each
    /// pool token the pool did not take to the wallet.
    function _settle(
        LoopContext memory ctx,
        uint256[3] memory before,
        Totals memory totals
    ) private {
        (uint256 repaid, uint256 refunded, uint256[2] memory dust) = _leftovers(ctx, before, true);
        totals.repaid += repaid;
        totals.refundedDebt += refunded;
        if (ctx.routed) {
            totals.routedRefunded[0] += dust[0];
            totals.routedRefunded[1] += dust[1];
        } else {
            totals.refundedOther += dust[0] + dust[1];
        }
    }

    /// @dev Adds both amounts to the NFT through the adapter and checks the liquidity against the step's minimum and
    /// against the change in what the hook saw the PositionManager add to this pool and NFT.
    function _topUp(
        LoopContext memory ctx,
        uint128 minimum,
        uint256[2] memory amounts
    ) private returns (uint128 added) {
        ctx.token0.forceApprove(address(VAULT), amounts[0]);
        ctx.token1.forceApprove(address(VAULT), amounts[1]);
        uint256 before = ILoopHook(HOOK).observedLiquidity(ctx.pool, ctx.positionKey);
        added = IAaveAdapter(ADAPTER).addForLoop(ctx.wallet, ctx.positionKey, ctx.reserveId, amounts[0], amounts[1]);
        uint128 observed = SafeCast.toUint128(ILoopHook(HOOK).observedLiquidity(ctx.pool, ctx.positionKey) - before);
        if (added < minimum || added != observed) revert TopUpMismatch(minimum, added, observed);
        ctx.token0.forceApprove(address(VAULT), 0);
        ctx.token1.forceApprove(address(VAULT), 0);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)

    // ─── Deleverage and close ───

    /// @inheritdoc ILoopExecutor
    function unwind(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        Unwind calldata params,
        bool close
    ) external override returns (UnwindTotals memory totals) {
        if (msg.sender != ADAPTER) revert OnlyAdapter();
        bool swaps = params.minSwapOut != 0;
        if (
            block.timestamp > params.deadline || params.liquidity == 0 || params.minHealthFactor < 1e18
                || (swaps ? !_validLimit(params.sqrtPriceLimitX96) : params.sqrtPriceLimitX96 != 0)
        ) revert InvalidUnwind();
        LoopContext memory ctx = _context(wallet, positionKey, marketId, reserveId, false, params.deadline);
        _checkUnwind(ctx, params);
        // Removing all the liquidity is a close, which releases the NFT.
        if (!close && params.liquidity >= VAULT.getPosition(positionKey).liquidity) revert InvalidUnwind();
        uint256 debt = IAaveV4Spoke(ctx.spoke).getUserTotalDebt(reserveId, ctx.account);
        if (debt == 0) revert NothingToRepay(ctx.account, reserveId);
        totals.flashed = params.repayAmount > debt ? debt : params.repayAmount;
        if (totals.flashed == 0) revert InvalidUnwind();
        uint256[3] memory before = _balances(ctx);
        _flash(ctx, params, totals.flashed, before[0]);
        _readFlash(ctx, totals);
        totals.liquidityRemoved = params.liquidity;
        totals.repaid = totals.flashed;
        _settleUnwind(ctx, before, totals, !close);
        if (close) {
            // The release burns the remaining supply; the burned count is not part of the totals.
            // forge-lint: disable-next-line(unused-return)
            IAaveAdapter(ADAPTER).withdrawForLoop(wallet, positionKey, reserveId, 0, 0, 0);
            totals.closed = true;
        }
        (totals.finalDebt, totals.healthFactor) = _accountState(ctx);
        if (totals.finalDebt > params.maxFinalDebt || totals.healthFactor < params.minHealthFactor) {
            revert FinalLimits(params.liquidity, totals.finalDebt, totals.healthFactor);
        }
        // Only the adapter can enter the unwind, and it holds its reentrancy lock through this event.
        // forge-lint: disable-next-line(reentrancy-events)
        emit UnwindExecuted(wallet, positionKey, marketId, reserveId, totals);
    }

    /// @dev A single-pool unwind carries no legs. A routed one carries no single-pool swap and two legs, each swapping
    /// all of its token removed into the debt token (`amountIn` zero, measured) or nothing.
    function _checkUnwind(
        LoopContext memory ctx,
        Unwind calldata params
    ) private view {
        if (!ctx.routed) {
            if (params.legs.length != 0) revert InvalidRoute();
            return;
        }
        if (params.minSwapOut != 0) revert InvalidUnwind();
        if (params.legs.length != 2) revert InvalidRoute();
        for (uint256 i; i < 2; ++i) {
            if (params.legs[i].amountIn != 0) revert InvalidRoute();
            _checkLeg(params.legs[i], params.legs[i].minOut != 0, address(ctx.debtToken));
        }
    }

    /// @dev Takes the flash loan; the callback data is bound to this call by its hash in transient storage.
    function _flash(
        LoopContext memory ctx,
        Unwind calldata params,
        uint256 amount,
        uint256 debtBefore
    ) private {
        bytes memory data = abi.encode(ctx, params, debtBefore);
        // A transient binding of this call's loan, cleared before the call returns: no lasting state to report.
        // forge-lint: disable-next-line(missing-events-access-control)
        _flashContext = keccak256(data);
        address[] memory assets = new address[](1);
        assets[0] = address(ctx.debtToken);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = amount;
        IAaveV3Pool(FLASH_POOL).flashLoan(address(this), assets, amounts, new uint256[](1), address(this), data, 0);
        if (_flashContext != bytes32(0)) revert InvalidFlashCallback();
        ctx.debtToken.forceApprove(FLASH_POOL, 0);
    }

    /// @dev Copies what the callback swapped and paid into the totals and clears it.
    function _readFlash(
        LoopContext memory ctx,
        UnwindTotals memory totals
    ) private {
        totals.premium = _flashPremium;
        if (ctx.routed) {
            totals.routedIn = [_flashIn0, _flashIn1];
            totals.routedOut = [_flashOut0, _flashOut1];
        } else {
            // One side is zero: the single-pool swap sells the one pool token that is not the debt token.
            totals.swappedIn = _flashIn0 + _flashIn1;
            totals.swappedOut = _flashOut0 + _flashOut1;
        }
        (_flashPremium, _flashIn0, _flashOut0, _flashIn1, _flashOut1) = (0, 0, 0, 0, 0);
    }

    /// @inheritdoc IAaveV3FlashLoanReceiver
    /// @dev Repays the account, removes the liquidity, swaps the other token (routed: each pool token whose leg asks)
    /// when the quote asks, and approves the Pool for the loan and its premium out of this unwind's proceeds.
    function executeOperation(
        address[] calldata assets,
        uint256[] calldata amounts,
        uint256[] calldata premiums,
        address initiator,
        bytes calldata data
    ) external override returns (bool) {
        if (
            msg.sender != FLASH_POOL || initiator != address(this) || assets.length != 1
                || _flashContext != keccak256(data)
        ) revert InvalidFlashCallback();
        // The binding is consumed by its one callback; an event would record nothing lasting.
        // forge-lint: disable-next-line(missing-events-access-control)
        _flashContext = bytes32(0);
        (LoopContext memory ctx, Unwind memory params, uint256 debtBefore) =
            abi.decode(data, (LoopContext, Unwind, uint256));
        // The whole loan repays debt: it is at most the debt, and any refund is measured by the balance below.
        // forge-lint: disable-next-line(unused-return)
        _repay(ctx, amounts[0]);
        uint256[3] memory before = _balances(ctx);
        // The tokens removed are measured by balance.
        // forge-lint: disable-start(unused-return)
        IAaveAdapter(ADAPTER)
            .withdrawForLoop(
                ctx.wallet, ctx.positionKey, ctx.reserveId, params.liquidity, params.amount0Min, params.amount1Min
            );
        // forge-lint: disable-end(unused-return)
        if (ctx.routed) {
            for (uint256 i; i < 2; ++i) {
                Leg memory leg = params.legs[i];
                if (leg.minOut != 0) _unwindSwap(ctx, i, before[i + 1], leg.minOut, leg.sqrtPriceLimitX96, leg.path);
            }
        } else if (params.minSwapOut != 0) {
            uint256 i = ctx.debtToken == ctx.token0 ? 1 : 0;
            _unwindSwap(
                ctx, i, before[i + 1], params.minSwapOut, params.sqrtPriceLimitX96, _poolPath(ctx, ctx.debtToken)
            );
        }
        uint256 owed = amounts[0] + premiums[0];
        uint256 proceeds = ctx.debtToken.balanceOf(address(this)) - debtBefore;
        if (proceeds < owed) revert InsufficientProceeds(proceeds, owed);
        _flashPremium = premiums[0];
        ctx.debtToken.forceApprove(FLASH_POOL, owed);
        return true;
    }

    /// @dev Swaps all of pool token `i` the removal returned into the debt token and records it for the totals.
    function _unwindSwap(
        LoopContext memory ctx,
        uint256 i,
        uint256 tokenBefore,
        uint256 minOut,
        uint160 sqrtPriceLimitX96,
        PathKey[] memory path
    ) private {
        IERC20 token = _token(ctx, i);
        uint256 amountIn = token.balanceOf(address(this)) - tokenBefore;
        if (amountIn == 0) revert SwapOutsideLimits();
        uint256 out = _swap(ctx, token, ctx.debtToken, amountIn, minOut, sqrtPriceLimitX96, path);
        if (i == 0) (_flashIn0, _flashOut0) = (amountIn, out);
        else (_flashIn1, _flashOut1) = (amountIn, out);
    }

    /// @dev After the loan: a deleverage (`repayMore`) repays more debt with the debt token left while any debt remains;
    /// a close repays only what its quote asked, so it never spends this NFT on debt the account's other NFTs back. The
    /// debt token's and each pool token's leftovers then go to the wallet.
    function _settleUnwind(
        LoopContext memory ctx,
        uint256[3] memory before,
        UnwindTotals memory totals,
        bool repayMore
    ) private {
        (uint256 repaid, uint256 refunded, uint256[2] memory dust) = _leftovers(ctx, before, repayMore);
        totals.repaid += repaid;
        totals.refundedDebt = refunded;
        if (ctx.routed) totals.routedRefunded = dust;
        else totals.refundedOther = dust[0] + dust[1];
    }

    // ─── Shared ───

    // The loop calls these once per step of at most eight; a failed check reverts the whole call, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)

    /// @dev Repays up to `amount` of the wallet's debt through the adapter, paid by this executor.
    function _repay(
        LoopContext memory ctx,
        uint256 amount
    ) private returns (uint256 repaid) {
        ctx.debtToken.forceApprove(ADAPTER, amount);
        repaid = IAaveAdapter(ADAPTER).repayForLoop(ctx.wallet, ctx.positionKey, ctx.reserveId, amount);
        ctx.debtToken.forceApprove(ADAPTER, 0);
    }

    /// @dev With `repay`, repays debt with the debt token gained over `before` while the account owes any; then sends
    /// what is left of it, and each other pool token's gain, to the wallet. Returns what it repaid, what it refunded of
    /// the debt token and what it sent of each pool token.
    function _leftovers(
        LoopContext memory ctx,
        uint256[3] memory before,
        bool repay
    ) private returns (uint256 repaid, uint256 refunded, uint256[2] memory dust) {
        refunded = ctx.debtToken.balanceOf(address(this)) - before[0];
        if (repay && refunded != 0 && IAaveV4Spoke(ctx.spoke).getUserTotalDebt(ctx.reserveId, ctx.account) != 0) {
            repaid = _repay(ctx, refunded);
            refunded = ctx.debtToken.balanceOf(address(this)) - before[0];
        }
        if (refunded != 0) ctx.debtToken.safeTransfer(ctx.wallet, refunded);
        for (uint256 i; i < 2; ++i) {
            IERC20 token = _token(ctx, i);
            if (token == ctx.debtToken) continue;
            dust[i] = token.balanceOf(address(this)) - before[i + 1];
            if (dust[i] != 0) token.safeTransfer(ctx.wallet, dust[i]);
        }
    }

    /// @dev Swaps exactly `amountIn` of `tokenIn` into `tokenOut` along `path` and checks the input, the output and the
    /// Loop pool's price afterwards, in the direction the swap moves it: up when it buys token0 or sells token1.
    function _swap(
        LoopContext memory ctx,
        IERC20 tokenIn,
        IERC20 tokenOut,
        uint256 amountIn,
        uint256 minOut,
        uint160 sqrtPriceLimitX96,
        PathKey[] memory path
    ) private returns (uint256 out) {
        uint256 inBefore = tokenIn.balanceOf(address(this));
        uint256 outBefore = tokenOut.balanceOf(address(this));
        _route(address(tokenIn), address(tokenOut), path, amountIn, minOut, ctx.deadline);
        out = tokenOut.balanceOf(address(this)) - outBefore;
        (uint160 price,) = UniswapV4State.slot0(POOL_MANAGER, ctx.pool);
        bool up = tokenOut == ctx.token0 || tokenIn == ctx.token1;
        if (
            // Exact input spends the whole amount; inBefore includes any earlier balance.
            // forge-lint: disable-next-line(incorrect-strict-equality)
            tokenIn.balanceOf(address(this)) + amountIn != inBefore || out < minOut
                || (up ? price > sqrtPriceLimitX96 : price < sqrtPriceLimitX96)
        ) {
            revert SwapOutsideLimits();
        }
    }

    /// @dev One Universal Router `V4_SWAP` (exact input along `path`, settle all, take all), paid through Permit2 with
    /// an allowance of exactly `amountIn` for this block, cleared afterwards.
    function _route(
        address tokenIn,
        address tokenOut,
        PathKey[] memory path,
        uint256 amountIn,
        uint256 minOut,
        uint256 deadline
    ) private {
        IERC20(tokenIn).forceApprove(address(PERMIT2), amountIn);
        PERMIT2.approve(tokenIn, ROUTER, SafeCast.toUint160(amountIn), SafeCast.toUint48(block.timestamp));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            IV4Router.ExactInputParams({
                currencyIn: Currency.wrap(tokenIn),
                path: path,
                amountIn: SafeCast.toUint128(amountIn),
                amountOutMinimum: SafeCast.toUint128(minOut)
            })
        );
        params[1] = abi.encode(tokenIn, amountIn);
        params[2] = abi.encode(tokenOut, minOut);
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(SWAP_ACTIONS, params);
        IUniversalRouter(ROUTER).execute(abi.encodePacked(V4_SWAP), inputs, deadline);
        PERMIT2.approve(tokenIn, ROUTER, 0, 0);
        IERC20(tokenIn).forceApprove(address(PERMIT2), 0);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)

    /// @dev The one-hop path through the Loop pool itself into `tokenOut`: the single-pool swap.
    function _poolPath(
        LoopContext memory ctx,
        IERC20 tokenOut
    ) private view returns (PathKey[] memory path) {
        path = new PathKey[](1);
        path[0] = PathKey({
            intermediateCurrency: Currency.wrap(address(tokenOut)),
            fee: ctx.fee,
            tickSpacing: ctx.tickSpacing,
            hooks: IHooks(HOOK),
            hookData: ""
        });
    }

    /// @dev This executor's balances of the debt token, token0 and token1.
    function _balances(
        LoopContext memory ctx
    ) private view returns (uint256[3] memory b) {
        b = [
            ctx.debtToken.balanceOf(address(this)),
            ctx.token0.balanceOf(address(this)),
            ctx.token1.balanceOf(address(this))
        ];
    }

    /// @dev Pool token `i` (0 or 1).
    function _token(
        LoopContext memory ctx,
        uint256 i
    ) private pure returns (IERC20) {
        return i == 0 ? ctx.token0 : ctx.token1;
    }

    /// @dev The account's debt of the reserve and its health factor.
    function _accountState(
        LoopContext memory ctx
    ) private view returns (uint256 debt, uint256 healthFactor) {
        IAaveV4Spoke spoke = IAaveV4Spoke(ctx.spoke);
        debt = spoke.getUserTotalDebt(ctx.reserveId, ctx.account);
        healthFactor = spoke.getUserAccountData(ctx.account).healthFactor;
    }

    /// @dev A price limit strictly inside the pool's price range.
    function _validLimit(
        uint160 sqrtPriceLimitX96
    ) private pure returns (bool) {
        return sqrtPriceLimitX96 > TickMath.MIN_SQRT_PRICE && sqrtPriceLimitX96 < TickMath.MAX_SQRT_PRICE;
    }
}
