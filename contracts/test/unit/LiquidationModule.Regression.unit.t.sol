// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {BandMath} from "../../src/libraries/BandMath.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {FloorCreditMath} from "../../src/libraries/FloorCreditMath.sol";
import {LPPriceMath} from "../../src/libraries/LPPriceMath.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";

/// @notice Covers valuation and what an emptying liquidation does with the liquidity above the seized units: with a
/// deficit, liquidity worth the deficit goes to the fee recipient and the borrower keeps the rest.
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
        address account = _openRepayable(key);
        _liquidate(CUSTOM, account, 1e29);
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

    // ─── Deficit: the remaining liquidity covers the deficit, the borrower keeps the rest ───

    /// @dev With the debt priced at this fraction of what the test Spoke counts it at, the deficit of the scenarios
    /// below is a small part of the liquidity left after the seizure.
    uint256 internal constant SMALL_DEFICIT = 20;

    /// @dev What a deficit liquidation's logs show: the `RemainderPaid` to `recipient` (credit and token0, or zeros)
    /// and the liquidity of the LPVault unwinds made after the seizure's, which are the remainder's.
    struct Remainder {
        uint256 credit;
        uint256 amount0;
        uint128 liquidity;
    }

    /// @dev A deficit far below the leftover: the recipient gets liquidity worth the deficit at the oracle price, plus
    /// rounding only, and the borrower keeps the rest pledged, with an entitlement for all of it.
    function test_deficitBelowTheLeftover_paysTheDeficitAndKeepsTheRest() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint256 credit = vault.getPosition(key).credit;
        uint256 price = _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);
        (uint256 alice0, uint256 alice1) = (token0.balanceOf(alice), token1.balanceOf(alice));

        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        Remainder memory rem = _remainder(feeRecipient, 1);

        assertEq(r.seized, credit, "Aave seized the whole supply");
        uint256 deficitValue = LiquidationMath.debtValue(spoke.deficit(DEBT_RESERVE), price, 18, 8);
        assertGt(deficitValue, 0, "the rest of the debt is a deficit");
        uint256 worth = _worthAtOracle(rem.liquidity);
        assertGe(worth, deficitValue, "the recipient's liquidity covers the deficit");
        assertApproxEqAbs(worth, deficitValue, 1e6, "and no more than the deficit plus rounding");
        uint256 kept = vault.getPosition(key).credit;
        assertGt(kept, 0, "the borrower keeps credit above the deficit");
        assertEq(kept, credit - r.creditUnwound, "every credit unit removed is the seizure's or the deficit's");
        assertGt(_worthAtOracle(vault.getPosition(key).liquidity), 10 * deficitValue, "far more than the deficit left");
        assertEq(pm.ownerOf(uint256(key)), address(vault), "the NFT stays pledged");
        assertEq(token0.balanceOf(feeRecipient), r.fee0 + rem.amount0, "the recipient gets its fee and the cover");
        assertEq(token0.balanceOf(alice), alice0, "the borrower gets no token0");
        assertEq(token1.balanceOf(alice), alice1, "the borrower gets no token1");
        assertEq(module.remintEntitlement(account, CUSTOM), kept, "the kept credit can be supplied again");
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "backed");
    }

    /// @dev A deficit worth more than everything left: the whole position is unwound for the recipient, as before.
    function test_deficitAboveTheLeftover_unwindsEverything() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint128 liquidity = vault.getPosition(key).liquidity;
        uint256 credit = vault.getPosition(key).credit;
        uint256 cap = _cap(account);
        // The debt priced 100 times what the Spoke counts it at: its deficit outweighs the position.
        _priceDebtAsTheSpokeDoes(1);
        debtOracle.setPrice(DEBT_RESERVE, debtOracle.getReservePrice(DEBT_RESERVE) * 100);
        spoke.setBonus(13_000);
        (uint256 alice0, uint256 alice1) = (token0.balanceOf(alice), token1.balanceOf(alice));

        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        Remainder memory rem = _remainder(feeRecipient, 1);

        assertEq(r.seized, credit, "Aave seized the whole supply");
        assertGt(spoke.deficit(DEBT_RESERVE), 0, "the rest of the debt is a deficit");
        assertEq(vault.getPosition(key).liquidity, 0, "the whole position is unwound");
        assertEq(r.creditUnwound, credit, "every credit unit removed");
        assertGt(rem.credit, 0, "the leftover covers part of the deficit");
        assertLe(r.creditUnwound - rem.credit, credit * r.seized / cap + credit / 1e9 + 2, "liquidator: seized worth");
        assertEq(r.amount0 + r.fee0 + rem.amount0, liquidity, "every token0 reached the liquidator or the recipient");
        assertEq(token0.balanceOf(feeRecipient), r.fee0 + rem.amount0, "the recipient gets its fee and the remainder");
        assertEq(token0.balanceOf(alice), alice0, "the borrower gets no token0");
        assertEq(token1.balanceOf(alice), alice1, "the borrower gets no token1");
        assertEq(module.remintEntitlement(account, CUSTOM), 0, "no entitlement left");
    }

    /// @dev Without a fee recipient the deficit's cover, and only that, goes to the liquidator's receiver.
    function test_deficitWithoutRecipient_paysTheCoverToTheReceiver() public {
        rm.setFee(FEE_SHARE_BPS, address(0));
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint256 price = _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);

        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        Remainder memory rem = _remainder(liquidator, 1);

        uint256 deficitValue = LiquidationMath.debtValue(spoke.deficit(DEBT_RESERVE), price, 18, 8);
        uint256 worth = _worthAtOracle(rem.liquidity);
        assertGt(rem.credit, 0, "a cover was paid");
        assertGe(worth, deficitValue, "worth the deficit");
        assertApproxEqAbs(worth, deficitValue, 1e6, "and only the deficit");
        assertEq(r.fee0, 0, "no fee");
        assertEq(token0.balanceOf(liquidator), r.amount0 + rem.amount0, "the seized worth and the cover");
        assertGt(vault.getPosition(key).credit, 0, "the borrower keeps the rest");
        assertEq(module.remintEntitlement(account, CUSTOM), vault.getPosition(key).credit, "with its entitlement");
    }

    /// @dev The credit kept after a deficit has no supply; the keeper's `syncSupply` supplies it again for the
    /// borrower, and the borrower, with no debt left, can then withdraw the position.
    function test_keptCreditAfterDeficit_isSuppliedAgainAndWithdrawable() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);
        _liquidate(CUSTOM, account, 10_000e18);
        uint256 kept = vault.getPosition(key).credit;
        assertGt(kept, 0);
        assertEq(spoke.supplied(account, CUSTOM), 0, "emptied");
        assertEq(spoke.debt(account, DEBT_RESERVE), 0, "the debt became a deficit");

        vm.prank(makeAddr("keeper"));
        assertEq(adapter.syncSupply(alice, CUSTOM), kept, "the keeper supplies all the kept credit");
        assertEq(spoke.supplied(account, CUSTOM), kept);
        assertEq(module.remintEntitlement(account, CUSTOM), 0, "entitlement spent");
        assertEq(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "supply matches credit");

        vm.prank(alice);
        adapter.withdraw(key, 0, 0, 0, alice);
        assertEq(pm.ownerOf(uint256(key)), alice, "the borrower takes the rest back");
    }

    /// @dev An emptying liquidation that repays all the debt leaves no deficit: the borrower keeps the excess.
    function test_emptyingLiquidationWithoutDeficit_keepsTheExcess() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        address account = _openRepayable(key);

        vm.recordLogs();
        _liquidate(CUSTOM, account, 1e29);
        Remainder memory rem = _remainder(feeRecipient, 1);

        assertEq(spoke.supplied(account, CUSTOM), 0, "emptied");
        assertEq(spoke.deficit(DEBT_RESERVE), 0, "all debt repaid");
        assertEq(rem.credit, 0, "no remainder paid");
        assertGt(vault.getPosition(key).liquidity, 0, "the excess stays with the borrower");
    }

    /// @dev Pledges `key` into the Custom range market and borrows exactly its supply, so a liquidation at no bonus
    /// seizes the whole supply and repays all the debt.
    function _openRepayable(
        bytes32 key
    ) internal returns (address account) {
        _pledge(alice, key);
        account = _account(alice, CUSTOM);
        spoke.setCf(CUSTOM, 10_000);
        _borrow(alice, CUSTOM, spoke.supplied(account, CUSTOM));
        spoke.setCf(CUSTOM, 1000);
        spoke.setBonus(10_000);
    }

    /// @dev A partial liquidation can leave credit above supply. A later emptying liquidation with a deficit takes
    /// only the deficit's worth from what is left; the stranded credit and the rest stay with the borrower, with an
    /// entitlement for all of it.
    function test_emptyingAfterPartialLiquidation_keepsTheCreditAboveTheDeficit() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint256 price = _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        _liquidate(CUSTOM, account, 1e18);
        assertGt(vault.getPosition(key).credit, spoke.supplied(account, CUSTOM), "credit now exceeds what Aave sees");

        spoke.setBonus(13_000);
        vm.recordLogs();
        _liquidate(CUSTOM, account, 10_000e18);
        Remainder memory rem = _remainder(feeRecipient, 1);

        assertEq(spoke.supplied(account, CUSTOM), 0, "emptied");
        uint256 deficitValue = LiquidationMath.debtValue(spoke.deficit(DEBT_RESERVE), price, 18, 8);
        assertGt(deficitValue, 0, "a deficit was recorded");
        assertGe(_worthAtOracle(rem.liquidity), deficitValue, "the cover is worth the deficit");
        uint256 kept = vault.getPosition(key).credit;
        assertGt(kept, 0, "credit above the deficit stays pledged");
        assertEq(module.remintEntitlement(account, CUSTOM), kept, "and can be supplied again");
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "backed");
    }

    /// @dev Prices the debt token at the oracle at `1 / divisor` of what the test Spoke counts it at (one vault-token
    /// unit per debt unit), so a deficit's worth in units is about its amount over `divisor`. Returns the 8-decimal
    /// price.
    function _priceDebtAsTheSpokeDoes(
        uint256 divisor
    ) internal returns (uint256 price) {
        ILPOracle oracle = ILPOracle(rm.getMarket(CUSTOM).lpOracle);
        (uint256 p0, uint256 p1,) = oracle.getPrices();
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        price = LiquidationMath.value(u0, u1, p0, p1, 18, 18) / 1e10 / divisor;
        debtOracle.setPrice(DEBT_RESERVE, price);
    }

    /// @dev 18-decimal USD value at the oracle of `liquidity` on the `[-100, 100]` position.
    function _worthAtOracle(
        uint128 liquidity
    ) internal view returns (uint256) {
        (uint256 p0, uint256 p1, uint160 sp) = ILPOracle(rm.getMarket(CUSTOM).lpOracle).getPrices();
        (uint256 a0, uint256 a1) =
            LPPriceMath.amounts(sp, ClTickMath.getSqrtPriceAtTick(-100), ClTickMath.getSqrtPriceAtTick(100), liquidity);
        return LiquidationMath.value(a0, a1, p0, p1, 18, 18);
    }

    /// @dev The recorded `RemainderPaid` to `recipient`, and the liquidity of the LPVault unwinds after the first
    /// `seizureSteps` (the seizure's), or zeros.
    function _remainder(
        address recipient,
        uint256 seizureSteps
    ) internal view returns (Remainder memory rem) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 unwinds;
        for (uint256 i; i < logs.length; ++i) {
            bytes32 topic = logs[i].topics[0];
            if (topic == ILPVault.PositionUnwound.selector && logs[i].emitter == address(vault)) {
                if (++unwinds <= seizureSteps) continue;
                (uint128 liquidity,,,) = abi.decode(logs[i].data, (uint128, uint128, uint256, uint256));
                rem.liquidity += liquidity;
            } else if (topic == ILiquidationModule.RemainderPaid.selector) {
                assertEq(logs[i].topics[3], bytes32(uint256(uint160(recipient))), "remainder recipient");
                (rem.credit, rem.amount0,) = abi.decode(logs[i].data, (uint256, uint256, uint256));
            }
        }
    }
}
