// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {IV4Router} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/interfaces/IV4Router.sol";
import {Actions} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/Actions.sol";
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
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title LoopExecutor
/// @notice Runs a wallet's loop, deleverage and close on one pledged NFT of a LoopHook pool in one transaction.
/// @dev Not upgradeable, no admin. Only the AaveAdapter calls `loop` and `unwind`, inside the wallet's own call; the
/// adapter authorizes this executor because the pool's approved hook names it (`ILoopHook.EXECUTOR`). Holds tokens only
/// inside a call: every balance is measured as a delta from the start of the step or unwind, every allowance it grants
/// is cleared before the call returns, and what is left goes to the wallet. Each top-up is checked against the liquidity
/// the hook saw the PositionManager add to that pool and NFT (`ILoopHook.observedLiquidity`).
contract LoopExecutor is ILoopExecutor, IAaveV3FlashLoanReceiver {
    using SafeERC20 for IERC20;

    /// @inheritdoc ILoopExecutor
    uint256 public constant override MAX_STEPS = 8;
    /// @dev Universal Router command `V4_SWAP`.
    bytes1 private constant V4_SWAP = 0x10;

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

    /// @dev One loop's or unwind's resolved pool, position and debt reserve.
    struct LoopContext {
        PoolKey key;
        bytes32 pool;
        bytes32 positionKey;
        address wallet;
        address account;
        address spoke;
        uint256 reserveId;
        IERC20 debtToken;
        IERC20 otherToken;
        bool zeroForOne;
    }

    /// @dev Hash of the open flash loan's callback data; zero outside an unwind.
    bytes32 private transient _flashContext;
    /// @dev What the open unwind's callback swapped and paid, read back once the loan returns.
    uint256 private transient _flashSwappedIn;
    uint256 private transient _flashSwappedOut;
    uint256 private transient _flashPremium;

    /// @param hook The LoopHook's address; it is deployed after this executor and names it.
    /// @param adapter The AaveAdapter of the Uniswap v4 LPVault's markets.
    /// @param router Universal Router with the v4 exact-input-single ABI pinned in this repository (2.0).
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
        LoopContext memory ctx = _context(wallet, positionKey, reserveId, RISK_MODULE.getMarket(marketId));
        for (uint256 i; i < steps.length; ++i) {
            _step(ctx, steps[i], limits.deadline, totals);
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
    /// reserve registered on the market Spoke's own Hub and one of the two pool tokens.
    function _context(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        IRiskModule.Market memory market
    ) private view returns (LoopContext memory ctx) {
        UniswapV4PoolKey memory key = VAULT.poolKey(market.pool);
        if (key.hooks != HOOK || key.currency0 == address(0)) revert WrongPool(market.pool);
        IRiskModule.DebtReserve memory reserve = RISK_MODULE.getDebtReserve(market.spoke, reserveId);
        if (
            reserve.hub == address(0) || reserve.hub != RISK_MODULE.getSpoke(market.spoke).hub
                || (reserve.asset != key.currency0 && reserve.asset != key.currency1)
        ) revert UnsupportedDebtAsset(reserveId, reserve.asset);
        bool zeroForOne = reserve.asset == key.currency0;
        ctx = LoopContext({
            key: PoolKey({
                currency0: Currency.wrap(key.currency0),
                currency1: Currency.wrap(key.currency1),
                fee: key.fee,
                tickSpacing: key.tickSpacing,
                hooks: IHooks(key.hooks)
            }),
            pool: market.pool,
            positionKey: positionKey,
            wallet: wallet,
            account: VAULT.getPosition(positionKey).account,
            spoke: market.spoke,
            reserveId: reserveId,
            debtToken: IERC20(reserve.asset),
            otherToken: IERC20(zeroForOne ? key.currency1 : key.currency0),
            zeroForOne: zeroForOne
        });
    }

    // The eight-step limit bounds the external calls. Each step supplies collateral for the next draw, and a failed check
    // reverts the whole loop, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)
    function _step(
        LoopContext memory ctx,
        Step calldata step,
        uint256 deadline,
        Totals memory totals
    ) private {
        _checkStep(step);
        uint256 debtBefore = ctx.debtToken.balanceOf(address(this));
        uint256 otherBefore = ctx.otherToken.balanceOf(address(this));
        uint256 drawn =
            IAaveAdapter(ADAPTER).borrowForLoop(ctx.wallet, ctx.positionKey, ctx.reserveId, step.borrowAmount);
        // The measured delta must match the actual loan. Any prior balance is already in debtBefore.
        // forge-lint: disable-next-line(incorrect-strict-equality)
        if (drawn != step.borrowAmount || ctx.debtToken.balanceOf(address(this)) - debtBefore != drawn) {
            revert InvalidStep();
        }
        uint256 swappedOut = 0;
        if (step.swapAmount != 0) {
            swappedOut = _swap(ctx, true, step.swapAmount, step.minSwapOut, step.sqrtPriceLimitX96, deadline);
        }
        uint128 added = _topUp(ctx, step.minLiquidityAdded, drawn - step.swapAmount, swappedOut);
        _settle(ctx, debtBefore, otherBefore, totals);
        totals.borrowed += drawn;
        totals.swappedIn += step.swapAmount;
        totals.swappedOut += swappedOut;
        totals.liquidityAdded += added;
    }

    /// @dev A step borrows, adds at least some liquidity and swaps at most its loan. No swap (`swapAmount == 0`, a top-up
    /// in the debt token alone) carries no output minimum or price limit; a swap carries both, the limit strictly inside
    /// the pool's price range. `swapAmount == borrowAmount` tops up in the other token alone.
    function _checkStep(
        Step calldata step
    ) private pure {
        bool swaps = step.swapAmount != 0;
        if (
            step.borrowAmount == 0 || step.swapAmount > step.borrowAmount || step.minLiquidityAdded == 0
                || swaps != (step.minSwapOut != 0)
                || (swaps ? !_validLimit(step.sqrtPriceLimitX96) : step.sqrtPriceLimitX96 != 0)
        ) revert InvalidStep();
    }

    /// @dev Pays the debt token the pool did not take back on the account and refunds what that leaves, and sends the
    /// other token the pool did not take to the wallet.
    function _settle(
        LoopContext memory ctx,
        uint256 debtBefore,
        uint256 otherBefore,
        Totals memory totals
    ) private {
        uint256 unspent = ctx.debtToken.balanceOf(address(this)) - debtBefore;
        if (unspent != 0) {
            totals.repaid += _repay(ctx, unspent);
            unspent = ctx.debtToken.balanceOf(address(this)) - debtBefore;
            if (unspent != 0) {
                totals.refundedDebt += unspent;
                ctx.debtToken.safeTransfer(ctx.wallet, unspent);
            }
        }
        uint256 dust = ctx.otherToken.balanceOf(address(this)) - otherBefore;
        if (dust != 0) {
            totals.refundedOther += dust;
            ctx.otherToken.safeTransfer(ctx.wallet, dust);
        }
    }

    /// @dev Adds both amounts to the NFT through the adapter and checks the liquidity against the step's minimum and
    /// against the change in what the hook saw the PositionManager add to this pool and NFT.
    function _topUp(
        LoopContext memory ctx,
        uint128 minimum,
        uint256 debtIn,
        uint256 otherIn
    ) private returns (uint128 added) {
        ctx.debtToken.forceApprove(address(VAULT), debtIn);
        ctx.otherToken.forceApprove(address(VAULT), otherIn);
        uint256 before = ILoopHook(HOOK).observedLiquidity(ctx.pool, ctx.positionKey);
        (uint256 amount0, uint256 amount1) = ctx.zeroForOne ? (debtIn, otherIn) : (otherIn, debtIn);
        added = IAaveAdapter(ADAPTER).addForLoop(ctx.wallet, ctx.positionKey, ctx.reserveId, amount0, amount1);
        uint128 observed = SafeCast.toUint128(ILoopHook(HOOK).observedLiquidity(ctx.pool, ctx.positionKey) - before);
        if (added < minimum || added != observed) revert TopUpMismatch(minimum, added, observed);
        ctx.debtToken.forceApprove(address(VAULT), 0);
        ctx.otherToken.forceApprove(address(VAULT), 0);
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
        LoopContext memory ctx = _context(wallet, positionKey, reserveId, RISK_MODULE.getMarket(marketId));
        // Removing all the liquidity is a close, which releases the NFT.
        if (!close && params.liquidity >= VAULT.getPosition(positionKey).liquidity) revert InvalidUnwind();
        uint256 debt = IAaveV4Spoke(ctx.spoke).getUserTotalDebt(reserveId, ctx.account);
        if (debt == 0) revert NothingToRepay(ctx.account, reserveId);
        totals.flashed = params.repayAmount > debt ? debt : params.repayAmount;
        if (totals.flashed == 0) revert InvalidUnwind();
        uint256 debtBefore = ctx.debtToken.balanceOf(address(this));
        uint256 otherBefore = ctx.otherToken.balanceOf(address(this));
        _flash(ctx, params, totals.flashed, debtBefore);
        (totals.premium, totals.swappedIn, totals.swappedOut) = (_flashPremium, _flashSwappedIn, _flashSwappedOut);
        (_flashPremium, _flashSwappedIn, _flashSwappedOut) = (0, 0, 0);
        totals.liquidityRemoved = params.liquidity;
        totals.repaid = totals.flashed;
        _settleUnwind(ctx, debtBefore, otherBefore, totals, !close);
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

    /// @inheritdoc IAaveV3FlashLoanReceiver
    /// @dev Repays the account, removes the liquidity, swaps the other token when the quote asks, and approves the Pool
    /// for the loan and its premium out of this unwind's proceeds.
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
        uint256 otherBefore = ctx.otherToken.balanceOf(address(this));
        // The tokens removed are measured by balance.
        // forge-lint: disable-start(unused-return)
        IAaveAdapter(ADAPTER)
            .withdrawForLoop(
                ctx.wallet, ctx.positionKey, ctx.reserveId, params.liquidity, params.amount0Min, params.amount1Min
            );
        // forge-lint: disable-end(unused-return)
        if (params.minSwapOut != 0) {
            uint256 otherIn = ctx.otherToken.balanceOf(address(this)) - otherBefore;
            if (otherIn == 0) revert SwapOutsideLimits();
            _flashSwappedIn = otherIn;
            _flashSwappedOut = _swap(ctx, false, otherIn, params.minSwapOut, params.sqrtPriceLimitX96, params.deadline);
        }
        uint256 owed = amounts[0] + premiums[0];
        uint256 proceeds = ctx.debtToken.balanceOf(address(this)) - debtBefore;
        if (proceeds < owed) revert InsufficientProceeds(proceeds, owed);
        _flashPremium = premiums[0];
        ctx.debtToken.forceApprove(FLASH_POOL, owed);
        return true;
    }

    /// @dev After the loan: a deleverage (`repayMore`) repays more debt with the debt token left while any debt remains;
    /// a close repays only what its quote asked, so it never spends this NFT on debt the account's other NFTs back. Both
    /// tokens' leftovers then go to the wallet.
    function _settleUnwind(
        LoopContext memory ctx,
        uint256 debtBefore,
        uint256 otherBefore,
        UnwindTotals memory totals,
        bool repayMore
    ) private {
        uint256 left = ctx.debtToken.balanceOf(address(this)) - debtBefore;
        if (repayMore && left != 0 && IAaveV4Spoke(ctx.spoke).getUserTotalDebt(ctx.reserveId, ctx.account) != 0) {
            totals.repaid += _repay(ctx, left);
            left = ctx.debtToken.balanceOf(address(this)) - debtBefore;
        }
        if (left != 0) {
            totals.refundedDebt = left;
            ctx.debtToken.safeTransfer(ctx.wallet, left);
        }
        uint256 dust = ctx.otherToken.balanceOf(address(this)) - otherBefore;
        if (dust != 0) {
            totals.refundedOther = dust;
            ctx.otherToken.safeTransfer(ctx.wallet, dust);
        }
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

    /// @dev Swaps exactly `amountIn` of the debt token (`fromDebt`) or the other token and checks the input, the output
    /// and the pool's price afterwards.
    function _swap(
        LoopContext memory ctx,
        bool fromDebt,
        uint256 amountIn,
        uint256 minOut,
        uint160 sqrtPriceLimitX96,
        uint256 deadline
    ) private returns (uint256 out) {
        (IERC20 tokenIn, IERC20 tokenOut) = fromDebt ? (ctx.debtToken, ctx.otherToken) : (ctx.otherToken, ctx.debtToken);
        bool zeroForOne = fromDebt == ctx.zeroForOne;
        uint256 inBefore = tokenIn.balanceOf(address(this));
        uint256 outBefore = tokenOut.balanceOf(address(this));
        _route(ctx.key, zeroForOne, address(tokenIn), address(tokenOut), amountIn, minOut, deadline);
        out = tokenOut.balanceOf(address(this)) - outBefore;
        (uint160 price,) = UniswapV4State.slot0(POOL_MANAGER, ctx.pool);
        if (
            // Exact input spends the whole amount; inBefore includes any earlier balance.
            // forge-lint: disable-next-line(incorrect-strict-equality)
            tokenIn.balanceOf(address(this)) + amountIn != inBefore || out < minOut
                || (zeroForOne ? price < sqrtPriceLimitX96 : price > sqrtPriceLimitX96)
        ) {
            revert SwapOutsideLimits();
        }
    }

    /// @dev One Universal Router `V4_SWAP` (exact input single, settle all, take all), paid through Permit2 with an
    /// allowance of exactly `amountIn` for this block, cleared afterwards.
    function _route(
        PoolKey memory key,
        bool zeroForOne,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minOut,
        uint256 deadline
    ) private {
        IERC20(tokenIn).forceApprove(address(PERMIT2), amountIn);
        PERMIT2.approve(tokenIn, ROUTER, SafeCast.toUint160(amountIn), SafeCast.toUint48(block.timestamp));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            IV4Router.ExactInputSingleParams({
                poolKey: key,
                zeroForOne: zeroForOne,
                amountIn: SafeCast.toUint128(amountIn),
                amountOutMinimum: SafeCast.toUint128(minOut),
                hookData: ""
            })
        );
        params[1] = abi.encode(tokenIn, amountIn);
        params[2] = abi.encode(tokenOut, minOut);
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(
            abi.encodePacked(
                SafeCast.toUint8(Actions.SWAP_EXACT_IN_SINGLE),
                SafeCast.toUint8(Actions.SETTLE_ALL),
                SafeCast.toUint8(Actions.TAKE_ALL)
            ),
            params
        );
        IUniversalRouter(ROUTER).execute(abi.encodePacked(V4_SWAP), inputs, deadline);
        PERMIT2.approve(tokenIn, ROUTER, 0, 0);
        IERC20(tokenIn).forceApprove(address(PERMIT2), 0);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)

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
