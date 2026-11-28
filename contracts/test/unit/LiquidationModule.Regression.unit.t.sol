// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {BandMath} from "../../src/libraries/BandMath.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {FloorCreditMath} from "../../src/libraries/FloorCreditMath.sol";
import {LPPriceMath} from "../../src/libraries/LPPriceMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {console2} from "forge-std/console2.sol";

/// @notice Covers valuation and verifies that an emptying liquidation preserves the borrower's excess liquidity.
contract LiquidationModuleRegressionTest is LiquidationModuleTestBase {
    function test_syncSupply_onlyRemintsTheLiquidatedBorrowersEntitlement() public {
        _pledge(bob, _mint(bob, -100, 100, 1000e18));
        address bobAccount = _account(bob, CUSTOM);
        // Model a share assignment that remains recorded after the reserve turns receiveShares off.
        spoke.seize(bobAccount, CUSTOM, 3e18, liquidator, true);
        uint256 bobSupply = spoke.supplied(bobAccount, CUSTOM);

        (, address aliceAccount) = _openUnhealthy(alice, _mint(alice, -100, 100, 1000e18), 9900, 1000);
        ILiquidationModule.LiquidationResult memory result = _liquidate(CUSTOM, aliceAccount, 1e18);
        uint256 entitlement = result.seized - result.creditUnwound;
        uint256 aliceSupply = spoke.supplied(aliceAccount, CUSTOM);
        assertGt(entitlement, 0);
        assertEq(module.remintEntitlement(aliceAccount, CUSTOM), entitlement);
        assertEq(module.remintEntitlement(bobAccount, CUSTOM), 0);
        assertGt(vault.accountCredit(bobAccount, CUSTOM), bobSupply);
        assertEq(vault.getMarket(CUSTOM).totalCredit - vtCustom.totalSupply(), entitlement);

        vm.prank(bob);
        assertEq(adapter.syncSupply(bob, CUSTOM), 0);
        assertEq(spoke.supplied(bobAccount, CUSTOM), bobSupply);
        assertEq(module.remintEntitlement(aliceAccount, CUSTOM), entitlement);

        vm.prank(alice);
        assertEq(adapter.syncSupply(alice, CUSTOM), entitlement);
        assertEq(spoke.supplied(aliceAccount, CUSTOM), aliceSupply + entitlement);
        assertEq(module.remintEntitlement(aliceAccount, CUSTOM), 0);
        assertEq(adapter.syncSupply(alice, CUSTOM), 0);
        assertEq(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit);
    }

    function test_withdraw_retiresEntitlementWhenBackingLeaves() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        spoke.setBonus(13_000);
        _liquidate(CUSTOM, account, 10_000e18);
        assertGt(module.remintEntitlement(account, CUSTOM), 0);

        vm.prank(alice);
        adapter.withdraw(key, 0, 0, 0, alice);

        assertEq(pm.ownerOf(uint256(key)), alice);
        assertEq(vault.accountCredit(account, CUSTOM), 0);
        assertEq(module.remintEntitlement(account, CUSTOM), 0);
        assertEq(adapter.syncSupply(alice, CUSTOM), 0);
    }

    function _cap(
        address account
    ) internal view returns (uint256 cap) {
        (ILiquidationModule.UnwindStep[] memory steps,) = module.previewUnwind(account, CUSTOM, type(uint256).max);
        for (uint256 i; i < steps.length; ++i) {
            cap += steps[i].units;
        }
    }

    /// @dev Excess per credit unit (cap / credit, 1e4 = none) across position shapes and oracle prices.
    function test_reportsCapacityToCreditAcrossCustomRangePrices() public {
        int24[2][6] memory shapes = [
            [int24(-1000), int24(1000)],
            [int24(-100), int24(100)],
            [int24(-1000), int24(-800)],
            [int24(800), int24(1000)],
            [int24(-1000), int24(0)],
            [int24(-10), int24(10)]
        ];
        int256[5] memory prices0 = [int256(0.92e8), 0.96e8, 1e8, 1.04e8, 1.08e8];
        for (uint256 s; s < shapes.length; ++s) {
            address w = makeAddr(string(abi.encode("w", s)));
            vm.prank(w);
            pm.setApprovalForAll(address(vault), true);
            bytes32 key = _mint(w, shapes[s][0], shapes[s][1], 1000e18);
            _pledge(w, key);
            address account = _account(w, CUSTOM);
            uint256 credit = vault.getPosition(key).credit;
            for (uint256 p; p < prices0.length; ++p) {
                feed0.set(prices0[p]);
                uint256 cap = _cap(account);
                console2.log(
                    string.concat(
                        vm.toString(shapes[s][0]),
                        ",",
                        vm.toString(shapes[s][1]),
                        " p0=",
                        vm.toString(prices0[p]),
                        " capBps=",
                        vm.toString(cap * 1e4 / credit)
                    )
                );
            }
            feed0.set(1e8);
        }
    }

    /// @dev Same ratio on the production Volatile band (about 0.345x to 2.898x, ticks -10,640 to 10,640).
    function test_reportsCapacityToCreditAcrossVolatileBandTicks() public pure {
        (int24 bl, int24 bu) = (-10_640, 10_640);
        int24[2][5] memory shapes = [
            [int24(-10_640), int24(-8000)],
            [int24(-2000), int24(2000)],
            [int24(-200), int24(200)],
            [int24(8000), int24(10_640)],
            [int24(-10_640), int24(0)]
        ];
        int24[5] memory ticks = [int24(-9000), -4000, 0, 4000, 9000];
        uint128 liq = 1e24;
        for (uint256 s; s < shapes.length; ++s) {
            uint256 credit = FloorCreditMath.credit(shapes[s][0], shapes[s][1], bl, bu, liq);
            for (uint256 t; t < ticks.length; ++t) {
                uint160 sp = ClTickMath.getSqrtPriceAtTick(ticks[t]);
                uint256 posV = _v(sp, shapes[s][0], shapes[s][1], liq);
                uint256 unitV = _v(sp, bl, bu, 1e18);
                uint256 cap = posV * 1e18 / unitV;
                console2.log(
                    string.concat(
                        vm.toString(shapes[s][0]),
                        ",",
                        vm.toString(shapes[s][1]),
                        " tick=",
                        vm.toString(ticks[t]),
                        " capBps=",
                        vm.toString(cap * 1e4 / credit)
                    )
                );
            }
        }
    }

    /// @dev Reports unit decimals for pairs of 18-decimal tokens priced at $1.
    function test_reportsUnitDecimalsForEqualPrice18DecimalTokens() public pure {
        uint160 s = ClTickMath.getSqrtPriceAtTick(0);
        // Stable ±1% (101/100 ticks), Correlated ±5% (513/488), Volatile, Full range.
        int24[2][4] memory bands = [
            [int24(-101), int24(100)],
            [int24(-513), int24(488)],
            [int24(-10_643), int24(10_641)],
            [int24(-887_270), int24(887_270)]
        ];
        for (uint256 i; i < bands.length; ++i) {
            uint8 d = BandMath.unitDecimals(s, bands[i][0], bands[i][1], 1e8, 1e8, 18, 18);
            (uint256 a0, uint256 a1) = LPPriceMath.amounts(
                s, ClTickMath.getSqrtPriceAtTick(bands[i][0]), ClTickMath.getSqrtPriceAtTick(bands[i][1]), 1e18
            );
            console2.log(
                string.concat(
                    vm.toString(bands[i][0]),
                    ",",
                    vm.toString(bands[i][1]),
                    " unitDecimals=",
                    vm.toString(d),
                    " usd8 of 1e18 units=",
                    vm.toString(LPPriceMath.value(a0, a1, 1e8, 1e8, 18, 18))
                )
            );
        }
    }

    /// @dev Value in token1 of `l` liquidity on `[lo, hi]` at `sp`, both tokens 18 decimals.
    function _v(
        uint160 sp,
        int24 lo,
        int24 hi,
        uint128 l
    ) internal pure returns (uint256) {
        (uint256 a0, uint256 a1) =
            LPPriceMath.amounts(sp, ClTickMath.getSqrtPriceAtTick(lo), ClTickMath.getSqrtPriceAtTick(hi), l);
        return Math.mulDiv(a0, Math.mulDiv(sp, sp, 1 << 96), 1 << 96) + a1;
    }

    /// @dev A liquidation that seizes the whole supply preserves liquidity beyond the seized value, up to dust.
    function test_emptyingLiquidation_preservesExcessLiquidity() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint128 liquidity = vault.getPosition(key).liquidity;
        uint256 credit = vault.getPosition(key).credit;
        uint256 cap = _cap(account);
        spoke.setBonus(13_000);

        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);

        uint256 fair = uint256(liquidity) * r.seized / cap;
        uint256 taken = liquidity - vault.getPosition(key).liquidity;
        console2.log("credit", credit);
        console2.log("cap (units)", cap);
        console2.log("seized", r.seized);
        console2.log("liquidity taken", taken);
        console2.log("liquidity worth seized", fair);
        assertEq(r.seized, credit, "Aave seized the whole supply");
        assertGt(cap, credit, "the narrow position is worth more than its credit");
        assertGt(vault.getPosition(key).liquidity, 0, "the excess stays with the borrower");
        assertLe(taken, fair + liquidity / 1e9 + 2, "only dust above the seized worth is taken");
    }

    /// @dev A partial liquidation can leave credit above supply. A later emptying liquidation still preserves excess liquidity.
    function test_emptyingAfterPartialLiquidation_preservesExcessLiquidity() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);

        _liquidate(CUSTOM, account, 1e18);
        uint256 supplied = spoke.supplied(account, CUSTOM);
        uint256 creditLeft = vault.getPosition(key).credit;
        console2.log("after partial: supplied", supplied);
        console2.log("after partial: credit", creditLeft);
        assertGt(creditLeft, supplied, "credit now exceeds what Aave sees");

        uint128 liquidityMid = vault.getPosition(key).liquidity;
        uint256 capMid = _cap(account);
        spoke.setBonus(13_000);
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        uint256 fair = uint256(liquidityMid) * r.seized / capMid;
        uint256 taken = liquidityMid - vault.getPosition(key).liquidity;
        console2.log("second: seized", r.seized);
        console2.log("second: liquidity taken", taken);
        console2.log("second: liquidity worth seized", fair);
        assertEq(spoke.supplied(account, CUSTOM), 0, "emptied");
        assertGt(vault.getPosition(key).liquidity, 0, "the stranded credit stays");
        assertLe(taken, fair + uint256(liquidityMid) / 1e9 + 2, "the second liquidation pays for what it seized");
    }
}
