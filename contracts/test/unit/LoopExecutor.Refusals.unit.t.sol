// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {IAaveV3FlashLoanReceiver} from "../../src/dependencies/aave/IAaveV3FlashLoanReceiver.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {LPVaultTestToken} from "../utils/mocks/LPVaultMocks.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Test} from "forge-std/Test.sol";

/// @dev Everything the executor talks to, in one contract: the adapter (its only caller), the RiskModule, the LPVault,
/// the hook, the Spoke and the flash-loan Pool. Each answers from values a test sets. The two calls that would move
/// funds stop with a marker error that reports what the executor asked for, so a test can tell a request that passed
/// every check from one that was refused; with `runFlash` the Pool instead lends and calls the executor back.
contract LoopWorldStub {
    error ReachedBorrow(uint256 amount);
    error ReachedFlash(address asset, uint256 amount);

    bytes32 public constant POOL = bytes32(uint256(0xF00D));
    address public constant ACCOUNT = address(0xACC0);

    LoopExecutor public executor;
    UniswapV4PoolKey internal _key;
    IRiskModule.DebtReserve internal _reserve;
    address public spokeHub;
    bool public routedAssetApproved;
    uint128 public positionLiquidity;
    uint256 public debt;
    bool public runFlash;
    bool public skipCallback;
    uint256[2] public removal;
    uint256 public removalOfDebtToken;

    function setExecutor(
        LoopExecutor executor_
    ) external {
        executor = executor_;
    }

    function setPool(
        UniswapV4PoolKey calldata key
    ) external {
        _key = key;
    }

    function setReserve(
        address hub,
        address asset,
        address spokeHub_,
        bool routedAssetApproved_
    ) external {
        (_reserve.hub, _reserve.asset) = (hub, asset);
        (spokeHub, routedAssetApproved) = (spokeHub_, routedAssetApproved_);
    }

    function setAccount(
        uint128 positionLiquidity_,
        uint256 debt_
    ) external {
        (positionLiquidity, debt) = (positionLiquidity_, debt_);
    }

    /// @dev Makes the Pool lend and call back (or, with `skipCallback_`, lend nothing and return), and sets what the
    /// removal inside the callback pays the executor of token0, token1 and the debt token.
    function setFlash(
        bool skipCallback_,
        uint256 removal0,
        uint256 removal1,
        uint256 removalOfDebtToken_
    ) external {
        (runFlash, skipCallback) = (true, skipCallback_);
        (removal, removalOfDebtToken) = ([removal0, removal1], removalOfDebtToken_);
    }

    // ─── The adapter ───

    function RISK_MODULE() external view returns (address) {
        return address(this);
    }

    function LP_VAULT() external view returns (address) {
        return address(this);
    }

    function loop(
        address wallet,
        bytes32 positionKey,
        ILoopExecutor.Step[] calldata steps,
        ILoopExecutor.Limits calldata limits
    ) external returns (ILoopExecutor.Totals memory) {
        return executor.loop(wallet, positionKey, 1, 2, steps, limits);
    }

    function unwind(
        address wallet,
        bytes32 positionKey,
        ILoopExecutor.Unwind calldata params,
        bool close
    ) external returns (ILoopExecutor.UnwindTotals memory) {
        return executor.unwind(wallet, positionKey, 1, 2, params, close);
    }

    function borrowForLoop(
        address,
        bytes32,
        uint256,
        uint256 amount
    ) external pure returns (uint256) {
        revert ReachedBorrow(amount);
    }

    function repayForLoop(
        address,
        bytes32,
        uint256,
        uint256 amount
    ) external returns (uint256) {
        IERC20(_reserve.asset).transferFrom(msg.sender, address(this), amount);
        return amount;
    }

    function withdrawForLoop(
        address,
        bytes32,
        uint256,
        uint128,
        uint256,
        uint256
    ) external returns (uint256) {
        if (removal[0] != 0) LPVaultTestToken(_key.currency0).mint(msg.sender, removal[0]);
        if (removal[1] != 0) LPVaultTestToken(_key.currency1).mint(msg.sender, removal[1]);
        if (removalOfDebtToken != 0) LPVaultTestToken(_reserve.asset).mint(msg.sender, removalOfDebtToken);
        return 0;
    }

    // ─── The RiskModule, the LPVault and the hook ───

    function getMarket(
        uint256
    ) external view returns (IRiskModule.Market memory m) {
        (m.pool, m.spoke) = (POOL, address(this));
    }

    function getDebtReserve(
        address,
        uint256
    ) external view returns (IRiskModule.DebtReserve memory) {
        return _reserve;
    }

    function getSpoke(
        address
    ) external view returns (IRiskModule.SpokeConfig memory c) {
        c.hub = spokeHub;
    }

    function POOL_MANAGER() external view returns (address) {
        return address(this);
    }

    function poolKey(
        bytes32
    ) external view returns (UniswapV4PoolKey memory) {
        return _key;
    }

    function getPosition(
        bytes32
    ) external view returns (ILPVault.Position memory p) {
        (p.account, p.liquidity) = (ACCOUNT, positionLiquidity);
    }

    function isRoutedDebtAsset(
        address
    ) external view returns (bool) {
        return routedAssetApproved;
    }

    // ─── The Spoke and the flash-loan Pool ───

    function getUserTotalDebt(
        uint256,
        address
    ) external view returns (uint256) {
        return debt;
    }

    function flashLoan(
        address receiver,
        address[] memory assets,
        uint256[] memory amounts,
        uint256[] memory,
        address,
        bytes memory params,
        uint16
    ) external {
        if (!runFlash) revert ReachedFlash(assets[0], amounts[0]);
        if (skipCallback) return;
        LPVaultTestToken(assets[0]).mint(receiver, amounts[0]);
        IAaveV3FlashLoanReceiver(receiver).executeOperation(assets, amounts, new uint256[](1), receiver, params);
    }
}

/// @notice Every refusal of the LoopExecutor before it borrows, flashes or swaps, on the executor alone: who may call
/// it, which pool and debt asset it accepts, the shape of a step, of a route leg and of an unwind, and how much it
/// flash-borrows. Each valid counterpart is shown to pass the same checks and reach the borrow or the flash loan.
contract LoopExecutorRefusalsUnitTest is Test {
    uint160 internal constant LIMIT = uint160(1 << 96);
    bytes32 internal constant KEY = bytes32(uint256(77));

    LoopWorldStub internal world;
    LoopExecutor internal executor;
    LPVaultTestToken internal token0;
    LPVaultTestToken internal token1;
    LPVaultTestToken internal usdc;
    address internal hub = makeAddr("hub");
    address internal wallet = makeAddr("wallet");

    function setUp() public {
        world = new LoopWorldStub();
        token0 = new LPVaultTestToken("T0");
        token1 = new LPVaultTestToken("T1");
        usdc = new LPVaultTestToken("USDC");
        executor = new LoopExecutor(
            address(world), address(world), address(world), IAllowanceTransfer(address(world)), address(world)
        );
        world.setExecutor(executor);
        world.setPool(_poolKey(address(token0), address(world)));
        _singlePool(token0);
        world.setAccount(1000, 500);
    }

    // ─── Fixtures ───

    function _poolKey(
        address currency0,
        address hooks
    ) internal view returns (UniswapV4PoolKey memory) {
        return UniswapV4PoolKey({
            currency0: currency0, currency1: address(token1), fee: 1 << 23, tickSpacing: 10, hooks: hooks
        });
    }

    /// @dev The debt reserve is one of the pool's tokens.
    function _singlePool(
        LPVaultTestToken debtToken
    ) internal {
        world.setReserve(hub, address(debtToken), hub, false);
    }

    /// @dev The debt reserve is a third asset the hook approves as routed.
    function _routed() internal {
        world.setReserve(hub, address(usdc), hub, true);
    }

    function _limits() internal view returns (ILoopExecutor.Limits memory) {
        return ILoopExecutor.Limits({
            maxFinalDebt: 1e18, minHealthFactor: 1.1e18, minTotalLiquidityAdded: 1, deadline: uint48(block.timestamp)
        });
    }

    /// @dev A single-pool step: borrow 100, swap 40 of it.
    function _step() internal pure returns (ILoopExecutor.Step memory s) {
        s.borrowAmount = 100;
        s.swapAmount = 40;
        s.minSwapOut = 39;
        s.sqrtPriceLimitX96 = LIMIT;
        s.minLiquidityAdded = 1;
    }

    function _hop(
        address tokenOut
    ) internal pure returns (PathKey memory) {
        return PathKey({
            intermediateCurrency: Currency.wrap(tokenOut),
            fee: 500,
            tickSpacing: 10,
            hooks: IHooks(address(0)),
            hookData: ""
        });
    }

    /// @dev A leg that swaps `amountIn` in one hookless hop into `tokenOut`.
    function _leg(
        uint128 amountIn,
        address tokenOut
    ) internal pure returns (ILoopExecutor.Leg memory leg) {
        leg.amountIn = amountIn;
        leg.minOut = 1;
        leg.sqrtPriceLimitX96 = LIMIT;
        leg.path = new PathKey[](1);
        leg.path[0] = _hop(tokenOut);
    }

    /// @dev A routed step: borrow 100 of the routed asset, swap 60 into token0 and 40 into token1.
    function _routedStep() internal view returns (ILoopExecutor.Step memory s) {
        s.borrowAmount = 100;
        s.minLiquidityAdded = 1;
        s.legs = new ILoopExecutor.Leg[](2);
        s.legs[0] = _leg(60, address(token0));
        s.legs[1] = _leg(40, address(token1));
    }

    /// @dev A deleverage of 400 of the 1000 liquidity, repaying 300 of the 500 debt, with no swap.
    function _unwind() internal view returns (ILoopExecutor.Unwind memory u) {
        u.repayAmount = 300;
        u.liquidity = 400;
        u.maxFinalDebt = 1e18;
        u.minHealthFactor = 1.1e18;
        u.deadline = uint48(block.timestamp);
    }

    /// @dev A routed unwind: each pool token removed is swapped whole into the routed asset.
    function _routedUnwind() internal view returns (ILoopExecutor.Unwind memory u) {
        u = _unwind();
        u.legs = new ILoopExecutor.Leg[](2);
        u.legs[0] = _leg(0, address(usdc));
        u.legs[1] = _leg(0, address(usdc));
    }

    function _loop(
        ILoopExecutor.Step memory step
    ) internal {
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = step;
        world.loop(wallet, KEY, steps, _limits());
    }

    function _expectLoop(
        ILoopExecutor.Step memory step,
        bytes4 selector
    ) internal {
        vm.expectRevert(selector);
        _loop(step);
    }

    function _expectUnwind(
        ILoopExecutor.Unwind memory params,
        bool close,
        bytes4 selector
    ) internal {
        vm.expectRevert(selector);
        world.unwind(wallet, KEY, params, close);
    }

    function _expectFlash(
        ILoopExecutor.Unwind memory params,
        bool close,
        address asset,
        uint256 amount
    ) internal {
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedFlash.selector, asset, amount));
        world.unwind(wallet, KEY, params, close);
    }

    // ─── Who may call ───

    /// @notice Only the adapter, which has checked the wallet owns the position, may start a loop or an unwind.
    function test_loopAndUnwind_refuseAnyCallerButTheAdapter() public {
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = _step();
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.loop(wallet, KEY, 1, 2, steps, _limits());
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.unwind(wallet, KEY, 1, 2, _unwind(), false);
    }

    /// @notice The flash-loan callback answers only the Pool, for a loan this executor took in this call.
    function test_executeOperation_refusesACallOutsideItsOwnFlashLoan() public {
        address[] memory assets = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        executor.executeOperation(assets, amounts, amounts, address(executor), "");
        vm.prank(address(world));
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        executor.executeOperation(assets, amounts, amounts, address(executor), "");
    }

    // ─── Loop limits ───

    /// @notice A loop must carry a live deadline, one to eight steps and all three final limits.
    function test_loop_refusesMissingOrLooseLimits() public {
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = _step();
        ILoopExecutor.Limits memory limits = _limits();

        limits.deadline = uint48(block.timestamp - 1);
        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, steps, limits);

        limits = _limits();
        limits.minHealthFactor = 1e18 - 1;
        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, steps, limits);

        limits = _limits();
        limits.minTotalLiquidityAdded = 0;
        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, steps, limits);

        limits = _limits();
        limits.maxFinalDebt = 0;
        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, steps, limits);

        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, new ILoopExecutor.Step[](0), _limits());
        vm.expectRevert(ILoopExecutor.InvalidLimits.selector);
        world.loop(wallet, KEY, new ILoopExecutor.Step[](9), _limits());
    }

    // ─── Pool and debt asset ───

    /// @notice A valid single-pool step passes every check and reaches the borrow of exactly its amount.
    function test_loop_validSinglePoolStepReachesTheBorrow() public {
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedBorrow.selector, 100));
        _loop(_step());
    }

    /// @notice The market's pool must be one of this executor's hook, and hold no native ETH.
    function test_loop_refusesAPoolOfAnotherHookOrWithNativeEth() public {
        world.setPool(_poolKey(address(token0), makeAddr("another hook")));
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.WrongPool.selector, world.POOL()));
        _loop(_step());

        world.setPool(_poolKey(address(0), address(world)));
        _singlePool(token1);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.WrongPool.selector, world.POOL()));
        _loop(_step());
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.WrongPool.selector, world.POOL()));
        world.unwind(wallet, KEY, _unwind(), false);
    }

    /// @notice The debt reserve must be listed, and on the market Spoke's own Hub.
    function test_loop_refusesAnUnlistedReserveOrOneOnAnotherHub() public {
        world.setReserve(address(0), address(token0), hub, false);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, 2, address(token0)));
        _loop(_step());

        world.setReserve(makeAddr("another hub"), address(token0), hub, false);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, 2, address(token0)));
        _loop(_step());
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, 2, address(token0)));
        world.unwind(wallet, KEY, _unwind(), false);
    }

    /// @notice A loop borrows a third asset only when the hook approves it as routed; an unwind, which only lowers
    /// risk, repays any reserve of the Hub.
    function test_loop_refusesAnUnapprovedRoutedAsset_unwindAcceptsIt() public {
        world.setReserve(hub, address(usdc), hub, false);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, 2, address(usdc)));
        _loop(_routedStep());

        _expectFlash(_routedUnwind(), false, address(usdc), 300);

        _routed();
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedBorrow.selector, 100));
        _loop(_routedStep());
    }

    // ─── Step shape ───

    /// @notice A step borrows something, adds something, swaps at most its loan, and a swap carries both an output
    /// minimum and a price limit strictly inside the pool's range, so no step can be sandwiched without bound.
    function test_loop_refusesAMalformedStep() public {
        ILoopExecutor.Step memory s = _step();
        s.borrowAmount = 0;
        s.swapAmount = 0;
        s.minSwapOut = 0;
        s.sqrtPriceLimitX96 = 0;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        s = _step();
        s.minLiquidityAdded = 0;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        s = _step();
        s.swapAmount = 101;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        // A swap without an output minimum.
        s = _step();
        s.minSwapOut = 0;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        // An output minimum or a price limit without a swap.
        s = _step();
        s.swapAmount = 0;
        s.sqrtPriceLimitX96 = 0;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);
        s = _step();
        s.swapAmount = 0;
        s.minSwapOut = 0;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        // A swap without a price limit, or with one at an end of the range.
        uint160[3] memory limits = [uint160(0), TickMath.MIN_SQRT_PRICE, TickMath.MAX_SQRT_PRICE];
        for (uint256 i; i < limits.length; ++i) {
            s = _step();
            s.sqrtPriceLimitX96 = limits[i];
            _expectLoop(s, ILoopExecutor.InvalidStep.selector);
        }
    }

    /// @notice A step with no swap (a top-up in the debt token alone) is valid without minimum or limit.
    function test_loop_stepWithoutASwapReachesTheBorrow() public {
        ILoopExecutor.Step memory s = _step();
        (s.swapAmount, s.minSwapOut, s.sqrtPriceLimitX96) = (0, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedBorrow.selector, 100));
        _loop(s);
    }

    /// @notice On the single-pool path the swap goes through the Loop pool itself: a step that brings route legs is
    /// refused, so no caller-chosen path can stand in for it.
    function test_loop_refusesLegsOnASinglePoolStep() public {
        ILoopExecutor.Step memory s = _step();
        s.legs = new ILoopExecutor.Leg[](1);
        s.legs[0] = _leg(40, address(token1));
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
    }

    /// @notice A routed step has no single-pool swap, and exactly two legs that spend exactly its loan: nothing of the
    /// borrowed asset is left unaccounted.
    function test_loop_refusesARoutedStepThatDoesNotSpendItsLoanInTwoLegs() public {
        _routed();
        ILoopExecutor.Step memory s = _routedStep();
        s.swapAmount = 40;
        s.minSwapOut = 39;
        s.sqrtPriceLimitX96 = LIMIT;
        _expectLoop(s, ILoopExecutor.InvalidStep.selector);

        for (uint256 n; n < 4; ++n) {
            if (n == 2) continue;
            s = _routedStep();
            s.legs = new ILoopExecutor.Leg[](n);
            for (uint256 i; i < n; ++i) {
                s.legs[i] = _leg(i == 0 ? 100 : 0, address(token0));
            }
            _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        }

        s = _routedStep();
        s.legs[1].amountIn = 39;
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        s = _routedStep();
        s.legs[0].amountIn = 61;
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
    }

    // ─── Leg shape ───

    /// @notice A leg that swaps carries a minimum, a valid price limit and one to three hops ending at its pool token
    /// (leg 0 at token0, leg 1 at token1); a leg that does not swap carries none of them.
    function test_loop_refusesAMalformedLeg() public {
        _routed();
        ILoopExecutor.Step memory s = _routedStep();
        s.legs[0].minOut = 0;
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        uint160[3] memory limits = [uint160(0), TickMath.MIN_SQRT_PRICE, TickMath.MAX_SQRT_PRICE];
        for (uint256 i; i < limits.length; ++i) {
            s = _routedStep();
            s.legs[1].sqrtPriceLimitX96 = limits[i];
            _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        }

        s = _routedStep();
        s.legs[0].path = new PathKey[](0);
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        s = _routedStep();
        s.legs[0].path = new PathKey[](4);
        for (uint256 i; i < 4; ++i) {
            s.legs[0].path[i] = _hop(address(token0));
        }
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        // A path ending at the other pool token, or at a token that is not the pool's.
        s = _routedStep();
        s.legs[0].path[0] = _hop(address(token1));
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        s = _routedStep();
        s.legs[1].path[0] = _hop(address(usdc));
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        // A leg that swaps nothing but still names a minimum, a limit or a path.
        s = _routedStep();
        (s.legs[0].amountIn, s.legs[1].amountIn) = (100, 0);
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        s.legs[1].minOut = 0;
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        s.legs[1].sqrtPriceLimitX96 = 0;
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);
        s.legs[1].path = new PathKey[](0);
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedBorrow.selector, 100));
        _loop(s);
    }

    /// @notice Bug hunted: a hop through a pool with someone else's hook, or one that passes hook data, could run
    /// arbitrary code in the middle of the loop. Every hop is hookless or a Loop pool of this hook, with no hook data.
    function test_loop_refusesAHopThroughAForeignHookOrWithHookData() public {
        _routed();
        ILoopExecutor.Step memory s = _routedStep();
        s.legs[0].path[0].hooks = IHooks(makeAddr("foreign hook"));
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        s = _routedStep();
        s.legs[1].path[0].hookData = hex"01";
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        // A three-hop leg whose middle hop is the foreign one.
        s = _routedStep();
        s.legs[0].path = new PathKey[](3);
        s.legs[0].path[0] = _hop(address(token1));
        s.legs[0].path[1] = _hop(address(usdc));
        s.legs[0].path[1].hooks = IHooks(makeAddr("foreign hook"));
        s.legs[0].path[2] = _hop(address(token0));
        _expectLoop(s, ILoopExecutor.InvalidRoute.selector);

        // The same three hops through this executor's own hook and hookless pools are accepted.
        s.legs[0].path[1].hooks = IHooks(address(world));
        vm.expectRevert(abi.encodeWithSelector(LoopWorldStub.ReachedBorrow.selector, 100));
        _loop(s);
    }

    // ─── Unwind shape ───

    /// @notice An unwind carries a live deadline, some liquidity, a health-factor floor of at least 1, and a price
    /// limit exactly when it swaps.
    function test_unwind_refusesMissingOrLooseParameters() public {
        ILoopExecutor.Unwind memory u = _unwind();
        u.deadline = uint48(block.timestamp - 1);
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        u = _unwind();
        u.liquidity = 0;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        u = _unwind();
        u.minHealthFactor = 1e18 - 1;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        u = _unwind();
        u.sqrtPriceLimitX96 = LIMIT;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        u = _unwind();
        u.minSwapOut = 1;
        u.sqrtPriceLimitX96 = TickMath.MAX_SQRT_PRICE;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);
    }

    /// @notice A single-pool unwind swaps through the Loop pool itself and brings no legs.
    function test_unwind_refusesLegsOnASinglePoolUnwind() public {
        ILoopExecutor.Unwind memory u = _routedUnwind();
        _expectUnwind(u, false, ILoopExecutor.InvalidRoute.selector);
    }

    /// @notice A routed unwind has no single-pool swap and exactly two legs, each selling all of its token removed
    /// (no amount of its own) into the debt asset.
    function test_unwind_refusesAMalformedRoutedUnwind() public {
        _routed();
        ILoopExecutor.Unwind memory u = _routedUnwind();
        u.minSwapOut = 1;
        u.sqrtPriceLimitX96 = LIMIT;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        u = _routedUnwind();
        u.legs = new ILoopExecutor.Leg[](1);
        u.legs[0] = _leg(0, address(usdc));
        _expectUnwind(u, false, ILoopExecutor.InvalidRoute.selector);
        u = _unwind();
        _expectUnwind(u, true, ILoopExecutor.InvalidRoute.selector);

        u = _routedUnwind();
        u.legs[0].amountIn = 1;
        _expectUnwind(u, false, ILoopExecutor.InvalidRoute.selector);

        // A leg must end at the debt asset, not at a pool token.
        u = _routedUnwind();
        u.legs[1].path[0] = _hop(address(token0));
        _expectUnwind(u, false, ILoopExecutor.InvalidRoute.selector);

        u = _routedUnwind();
        u.legs[0].path[0].hooks = IHooks(makeAddr("foreign hook"));
        _expectUnwind(u, false, ILoopExecutor.InvalidRoute.selector);
    }

    /// @notice Bug hunted: a deleverage that removes all the liquidity would leave an empty NFT pledged. Removing
    /// everything is a close, which releases it.
    function test_unwind_deleverageCannotRemoveAllTheLiquidity() public {
        ILoopExecutor.Unwind memory u = _unwind();
        u.liquidity = 1000;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);
        u.liquidity = 1001;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);

        // One unit less is a deleverage; all of it is accepted as a close.
        u.liquidity = 999;
        _expectFlash(u, false, address(token0), 300);
        u.liquidity = 1000;
        _expectFlash(u, true, address(token0), 300);
    }

    /// @notice An account that owes nothing of the reserve has nothing to unwind.
    function test_unwind_refusesAnAccountWithoutDebt() public {
        world.setAccount(1000, 0);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.NothingToRepay.selector, world.ACCOUNT(), 2));
        world.unwind(wallet, KEY, _unwind(), false);
    }

    /// @notice The flash loan is the amount asked, capped at the debt: an unwind never borrows more than it can repay
    /// on the account, and never flashes zero.
    function test_unwind_flashesTheAmountAskedCappedAtTheDebt() public {
        ILoopExecutor.Unwind memory u = _unwind();
        _expectFlash(u, false, address(token0), 300);

        u.repayAmount = 500;
        _expectFlash(u, false, address(token0), 500);
        u.repayAmount = 501;
        _expectFlash(u, false, address(token0), 500);
        u.repayAmount = type(uint256).max;
        _expectFlash(u, false, address(token0), 500);

        u.repayAmount = 0;
        _expectUnwind(u, false, ILoopExecutor.InvalidUnwind.selector);
    }

    // ─── Inside the flash loan ───

    /// @notice A Pool that returns without calling back leaves the loan's binding open: the unwind reverts instead of
    /// going on as if it had repaid.
    function test_unwind_refusesAFlashLoanWithoutItsCallback() public {
        world.setFlash(true, 0, 0, 0);
        _expectUnwind(_unwind(), false, ILoopExecutor.InvalidFlashCallback.selector);
    }

    /// @notice The swap of an unwind sells the pool token that is not the debt token. When the removal returned none
    /// of it there is nothing to sell, and an unwind that asked for a swap is refused: with token0 as the debt token
    /// that is token1, and the other way round.
    function test_unwind_refusesASwapWhenTheRemovalReturnedNothingToSell() public {
        ILoopExecutor.Unwind memory u = _unwind();
        u.minSwapOut = 1;
        u.sqrtPriceLimitX96 = LIMIT;

        // Debt in token0: the removal pays token0 only, nothing of token1.
        world.setFlash(false, 0, 0, 400);
        _expectUnwind(u, false, ILoopExecutor.SwapOutsideLimits.selector);

        // Debt in token1: the removal pays token1 only, nothing of token0.
        _singlePool(token1);
        _expectUnwind(u, false, ILoopExecutor.SwapOutsideLimits.selector);
    }

    /// @notice The removal must pay for the loan: proceeds below the amount owed stop the unwind with both figures.
    function test_unwind_refusesProceedsBelowTheLoan() public {
        world.setFlash(false, 0, 500, 299);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.InsufficientProceeds.selector, 299, 300));
        world.unwind(wallet, KEY, _unwind(), false);
    }
}
