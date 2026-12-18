// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {
    VolatileFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {UniswapV4PoolActor} from "../../script/deploy/local/UniswapV4PoolActor.sol";
import {FlashloanRepay} from "../../src/FlashloanRepay.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IUniswapV4PositionManager} from "../../src/dependencies/uniswap-v4/IUniswapV4PositionManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {LoopHook} from "../../src/hooks/LoopHook.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {UniswapV4State} from "../../src/integrations/UniswapV4State.sol";
import {IFlashloanRepay} from "../../src/interfaces/IFlashloanRepay.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {Swap} from "../../src/libraries/SwapCalls.sol";
import {MainnetStackFixture} from "../utils/fixtures/MainnetStackFixture.sol";
import {IForkV4Initialize} from "./LiveAave.fork.t.sol";
import {UniswapV3RealPoolForkTest} from "./RealPools.fork.t.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IActionsV4Manager is IUniswapV4PositionManager {
    function nextTokenId() external view returns (uint256);
}

interface IActionsPermit2 {
    function approve(
        address token,
        address spender,
        uint160 amount,
        uint48 expiration
    ) external;
}

/// @title LiveAaveActionsForkTest
/// @notice Every action a wallet has on a pledged position, in one life of one Uniswap v3 USDC/WETH position on Aave's
/// own Core Hub and Main Spoke: pledge, add liquidity, borrow, repay, collect fees, withdraw part, repay with
/// collateral through an Aave V3 flash loan, get liquidated, have the retained credit supplied again, repay the rest
/// and take the NFT back. Aave V4, Aave V3, Uniswap and the tokens are the ones on mainnet at the pinned block.
contract LiveAaveActionsForkTest is UniswapV3RealPoolForkTest {
    using SafeERC20 for IERC20;

    address internal constant AAVE_V3_POOL = 0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2;

    function _deployAaveWithMainnetFeeds() internal override {
        _useLiveAave();
    }

    function test_everyAction_onOnePosition() public {
        // 1. Pledge.
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, 100_000);
        (, uint128 credit) = _pledge(alice, key);
        address account = _account(alice, full);
        assertEq(_supplied(account), credit, "pledge: credit supplied");

        // 2. Add liquidity to the pledged position.
        deal(USDC, alice, 5000e6);
        deal(WETH, alice, 3 ether);
        vm.startPrank(alice);
        IERC20(USDC).forceApprove(address(vault), 5000e6);
        IERC20(WETH).forceApprove(address(vault), 3 ether);
        (uint128 added, uint128 moreCredit,,) = adapter.addLiquidity(key, 5000e6, 3 ether, 0, 0);
        vm.stopPrank();
        assertGt(added, 0, "add liquidity: liquidity added");
        assertEq(_supplied(account), uint256(credit) + moreCredit, "add liquidity: new credit supplied");
        deal(USDC, alice, 0);

        // 3. Borrow.
        _borrow(alice, full, 30_000e6);
        assertEq(IERC20(USDC).balanceOf(alice), 30_000e6, "borrow: USDC paid out");

        // 4. Repay part.
        vm.startPrank(alice);
        IERC20(USDC).forceApprove(address(adapter), 5000e6);
        assertEq(adapter.repay(full.id, debtReserveId, 5000e6, alice), 5000e6, "repay: taken in full");
        vm.stopPrank();
        assertApproxEqAbs(_debt(account), 25_000e6, 2, "repay: debt down");

        // 5. Collect the fees the position earned from real swaps; collateral does not move.
        _swapTo(_shifted(_fairSqrt(), 300));
        _swapTo(_fairSqrt());
        uint256 suppliedBefore = _supplied(account);
        bytes32[] memory keys = new bytes32[](1);
        keys[0] = key;
        (uint256 usdcBefore, uint256 wethBefore) = (IERC20(USDC).balanceOf(alice), IERC20(WETH).balanceOf(alice));
        vm.prank(alice);
        (uint256[] memory f0, uint256[] memory f1) = adapter.collectFees(full.id, keys);
        assertGt(f0[0] + f1[0], 0, "collect fees: fees earned");
        assertEq(IERC20(USDC).balanceOf(alice) - usdcBefore, f0[0], "collect fees: USDC to the owner");
        assertEq(IERC20(WETH).balanceOf(alice) - wethBefore, f1[0], "collect fees: WETH to the owner");
        assertEq(_supplied(account), suppliedBefore, "collect fees: collateral unchanged");

        // 6. Withdraw a tenth of the liquidity as tokens.
        (,,, uint128 liquidity) = vault.positionInfo(key);
        (usdcBefore, wethBefore) = (IERC20(USDC).balanceOf(alice), IERC20(WETH).balanceOf(alice));
        vm.prank(alice);
        uint256 burned = adapter.withdraw(key, liquidity / 10, 0, 0, alice);
        assertGt(burned, 0, "withdraw part: vault tokens burned");
        assertGt(IERC20(USDC).balanceOf(alice), usdcBefore, "withdraw part: USDC out");
        assertGt(IERC20(WETH).balanceOf(alice), wethBefore, "withdraw part: WETH out");
        assertEq(_supplied(account), suppliedBefore - burned, "withdraw part: supply follows the credit");

        // 7. Repay with collateral: an Aave V3 flash loan repays 2,000 USDC, funded by 5% of the liquidity.
        _repayWithCollateral(key, account);

        // 8. Liquidation after ETH falls; 9. the retained credit is supplied again.
        _borrow(alice, full, _maxBorrow(full, uint128(_supplied(account))) * 97 / 100 - _debt(account));
        _moveEthPrice(-1500);
        _swapTo(_fairSqrt());
        assertLt(_healthFactor(alice, full), 1e18, "liquidatable");
        uint256 owed = _debt(account);
        ILiquidationModule.LiquidationResult memory r = _liquidate(alice, full, owed);
        assertGt(r.debtRepaid, 0, "liquidation: debt repaid");
        assertLt(_debt(account), owed, "liquidation: the account owes less");
        vm.prank(stranger);
        adapter.syncSupply(alice, full.id);
        assertLe(_supplied(account), vault.accountCredit(account, full.id), "sync supply: within the credit");

        // 10. Repay the rest and take the NFT back.
        owed = _debt(account);
        deal(USDC, alice, owed);
        vm.startPrank(alice);
        IERC20(USDC).forceApprove(address(adapter), owed);
        adapter.repay(full.id, debtReserveId, type(uint256).max, alice);
        assertEq(_debt(account), 0, "repay all: no debt");
        adapter.withdraw(key, type(uint128).max, 0, 0, alice);
        vm.stopPrank();
        (IERC721 nft, uint256 id) = _nftOf(key);
        assertEq(nft.ownerOf(id), alice, "withdraw all: NFT back");
        assertEq(_supplied(account), 0);
    }

    function _repayWithCollateral(
        bytes32 key,
        address account
    ) private {
        FlashloanRepay helper = new FlashloanRepay(address(adapter), AAVE_V3_POOL);
        (,,, uint128 liquidity) = vault.positionInfo(key);
        uint256 debtBefore = _debt(account);
        uint256 hf = _healthFactor(alice, full);
        IFlashloanRepay.RepayParams memory p = IFlashloanRepay.RepayParams({
            reserveId: debtReserveId,
            amount: 2000e6,
            liquidity: liquidity / 20,
            amount0Min: 0,
            amount1Min: 0,
            swaps: new Swap[](0)
        });
        vm.prank(alice);
        adapter.allowWithdraw(address(helper), key, liquidity / 20, abi.encode(p));
        assertApproxEqAbs(debtBefore - _debt(account), 2000e6, 2, "repay with collateral: debt down by the loan");
        assertGe(_healthFactor(alice, full), hf, "repay with collateral: health factor not lower");
        assertEq(IERC20(USDC).balanceOf(address(helper)), 0, "repay with collateral: the helper keeps nothing");
        assertEq(IERC20(WETH).balanceOf(address(helper)), 0);
    }

    function _supplied(
        address account
    ) private view returns (uint256) {
        return spoke.getUserSuppliedAssets(full.reserveId, account);
    }

    function _debt(
        address account
    ) private view returns (uint256) {
        return spoke.getUserTotalDebt(debtReserveId, account);
    }
}

/// @title LiveAaveLoopForkTest
/// @notice The three one-call loop actions on Aave's own Core Hub and Main Spoke: loop, deleverage and close, on a
/// pledged NFT of a USDC/WETH pool of Avana's LoopHook on the canonical PoolManager. The swaps go through Uniswap's
/// Universal Router, the debt is the Main Spoke's USDC, and deleverage and close repay first with an Aave V3 flash
/// loan. The hook, its executor and the pool are new; everything else is on mainnet at the pinned block.
contract LiveAaveLoopForkTest is MainnetStackFixture {
    using SafeERC20 for IERC20;

    address internal constant POSM = 0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant UNIVERSAL_ROUTER = 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af;
    address internal constant AAVE_V3_POOL = 0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2;
    /// @dev v4-core `Hooks`: before and after add liquidity, before swap.
    uint160 internal constant HOOK_FLAGS = (1 << 11) | (1 << 10) | (1 << 7);
    uint24 internal constant DYNAMIC_FEE = 0x800000;
    uint256 private constant Q96 = 1 << 96;

    IUniswapV4PoolManager internal pm;
    UniswapV4PoolKey internal poolKey;
    bytes32 internal poolId;
    UniswapV4PoolActor internal actor;
    LoopHook internal hook;
    LoopExecutor internal executor;

    function setUp() public {
        _forkMainnet();
        _useLiveAave();
        am = new AccessManager(address(this));
        UniswapV4Integration v4 = new UniswapV4Integration(address(am), POSM);
        pm = IUniswapV4PoolManager(v4.POOL_MANAGER());
        _deployStack(address(v4));

        address hookAddress = address(uint160(0x4444) << 144 | HOOK_FLAGS);
        executor = new LoopExecutor(
            hookAddress, address(adapter), UNIVERSAL_ROUTER, IAllowanceTransfer(PERMIT2), AAVE_V3_POOL
        );
        deployCodeTo(
            "LoopHook.sol:LoopHook",
            abi.encode(address(pm), address(adapter), address(executor), uint256(1), address(am)),
            hookAddress
        );
        hook = LoopHook(hookAddress);
        v4.setHookApproval(hookAddress, true);
        poolKey = UniswapV4PoolKey(USDC, WETH, DYNAMIC_FEE, 10, hookAddress);
        IForkV4Initialize(address(pm)).initialize(poolKey, _fairSqrt());
        // Uniswap Labs' Ethereum ETH/USDC VolatilePair parameters.
        hook.setVolatileFeeConfig(
            poolKey,
            VolatileFeeConfig({
                restingSpreadE6: 800,
                backrunCaptureFractionE6: 500_000,
                midFadeRateE6: 4_000_000,
                maxMidFadeE6: 200,
                skewRateE6: 1_000_000,
                maxSkewStepE6: 300,
                maxSkewE6: 800,
                backrunThresholdE6: 500,
                restoreFractionE6: 1_000_000,
                restoreThresholdE6: 500
            })
        );
        poolId = v4.registerHookedPool(poolKey);
        _listPool(poolId, 10);
        _mint(makeAddr("firstLp"), full.lower, full.upper, 5_000_000);
    }

    function test_loopDeleverageAndClose_onAavesOwnHubAndSpoke() public {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, 100_000);
        _pledge(alice, key);
        address account = _account(alice, full);
        (,,, uint128 liquidity) = vault.positionInfo(key);

        // Loop: borrow 20,000 USDC, swap half into WETH through the Universal Router, add both to the NFT.
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        uint256 wethOut = uint256(10_000e6) * 1e12 * 1e8 / _chainlink(WETH);
        steps[0] = ILoopExecutor.Step({
            borrowAmount: 20_000e6,
            swapAmount: 10_000e6,
            minSwapOut: uint128(wethOut * 97 / 100),
            sqrtPriceLimitX96: _shifted(_poolSqrt(), -1000),
            minLiquidityAdded: 1,
            legs: new ILoopExecutor.Leg[](0)
        });
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(
            key,
            address(hook),
            full.id,
            debtReserveId,
            steps,
            ILoopExecutor.Limits(20_001e6, 1.1e18, 1, uint48(block.timestamp + 60))
        );
        assertEq(t.borrowed, 20_000e6, "loop: drew the Core Hub's USDC");
        assertEq(t.finalDebt, spoke.getUserTotalDebt(debtReserveId, account), "loop: the debt Aave holds");
        (,,, uint128 looped) = vault.positionInfo(key);
        assertEq(looped, liquidity + t.liquidityAdded, "loop: liquidity added to the same NFT");
        assertEq(t.healthFactor, spoke.getUserAccountData(account).healthFactor, "loop: Aave's health factor");
        emit log_named_decimal_uint("loop: debt, USDC", t.finalDebt, 6);
        emit log_named_decimal_uint("loop: health factor", t.healthFactor, 18);

        // Deleverage: an Aave V3 flash loan repays 5,000 USDC, paid back from 5% of the liquidity.
        ILoopExecutor.Unwind memory u;
        u.repayAmount = 5000e6;
        u.liquidity = looped / 20;
        u.minSwapOut = 1;
        u.sqrtPriceLimitX96 = _shifted(_poolSqrt(), 1000);
        u.maxFinalDebt = type(uint256).max;
        u.minHealthFactor = 1e18;
        u.deadline = uint48(block.timestamp + 60);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory d = adapter.deleverage(key, address(hook), full.id, debtReserveId, u);
        assertEq(d.flashed, 5000e6, "deleverage: flash-borrowed from Aave V3");
        assertLt(d.finalDebt, t.finalDebt - 5000e6 + 3, "deleverage: debt down by at least the loan");
        assertGt(d.healthFactor, t.healthFactor, "deleverage: health factor up");

        // Close: the rest of the debt is repaid from the NFT and the NFT goes back with what is left in it.
        u.repayAmount = type(uint256).max;
        u.liquidity = looped / 4;
        u.maxFinalDebt = 0;
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory c = adapter.close(key, address(hook), full.id, debtReserveId, u);
        assertTrue(c.closed, "close: closed");
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "close: no debt");
        assertEq(IERC721(POSM).ownerOf(uint256(key)), alice, "close: NFT back");
        assertEq(spoke.getUserSuppliedAssets(full.reserveId, account), 0, "close: nothing left on Aave");
        address[3] memory path = [address(executor), address(hook), address(adapter)];
        for (uint256 i; i < path.length; ++i) {
            assertEq(IERC20(USDC).balanceOf(path[i]) + IERC20(WETH).balanceOf(path[i]), 0, "nothing stays on the path");
        }
    }

    // ─── The pool ───

    function _poolTokens() internal pure override returns (address, address) {
        return (USDC, WETH);
    }

    function _mint(
        address who,
        int24 lower,
        int24 upper,
        uint256 usd
    ) internal override returns (bytes32 key, uint256 used0, uint256 used1) {
        uint256 a0 = usd / 2 * 1e8 * 1e6 / _chainlink(USDC);
        uint256 a1 = usd / 2 * 1e8 * 1e18 / _chainlink(WETH);
        uint128 liquidity = _liquidityFor(lower, upper, a0, a1);
        deal(USDC, who, a0);
        deal(WETH, who, a1);
        uint256 id = IActionsV4Manager(POSM).nextTokenId();
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(poolKey, lower, upper, uint256(liquidity), uint128(a0), uint128(a1), who, bytes(""));
        params[1] = abi.encode(USDC, WETH);
        vm.startPrank(who);
        IERC20(USDC).forceApprove(PERMIT2, a0);
        IERC20(WETH).forceApprove(PERMIT2, a1);
        IActionsPermit2(PERMIT2).approve(USDC, POSM, uint160(a0), uint48(block.timestamp));
        IActionsPermit2(PERMIT2).approve(WETH, POSM, uint160(a1), uint48(block.timestamp));
        // MINT_POSITION, SETTLE_PAIR.
        IActionsV4Manager(POSM).modifyLiquidities(abi.encode(hex"020d", params), block.timestamp);
        IERC721(POSM).setApprovalForAll(address(vault), true);
        vm.stopPrank();
        (used0, used1) = (a0 - IERC20(USDC).balanceOf(who), a1 - IERC20(WETH).balanceOf(who));
        deal(USDC, who, 0);
        deal(WETH, who, 0);
        key = bytes32(id);
    }

    function _removeAll(
        address,
        bytes32
    ) internal pure override returns (uint256, uint256) {
        revert("unused");
    }

    function _poolSqrt() internal view override returns (uint160 s) {
        (s,) = UniswapV4State.slot0(pm, poolId);
    }

    function _swapTo(
        uint160
    ) internal pure override {
        revert("unused");
    }

    /// @dev Uniswap's `getLiquidityForAmounts` at the pool's price, rounded down.
    function _liquidityFor(
        int24 lower,
        int24 upper,
        uint256 a0,
        uint256 a1
    ) private view returns (uint128) {
        uint256 s = _poolSqrt();
        uint256 sa = ClTickMath.getSqrtPriceAtTick(lower);
        uint256 sb = ClTickMath.getSqrtPriceAtTick(upper);
        if (s <= sa) return uint128(Math.mulDiv(a0, Math.mulDiv(sa, sb, Q96), sb - sa));
        if (s >= sb) return uint128(Math.mulDiv(a1, Q96, sb - sa));
        uint256 l0 = Math.mulDiv(a0, Math.mulDiv(s, sb, Q96), sb - s);
        uint256 l1 = Math.mulDiv(a1, Q96, s - sa);
        return uint128(l0 < l1 ? l0 : l1);
    }
}
