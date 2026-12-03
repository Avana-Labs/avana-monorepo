// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";

/// @notice Partial liquidation over random positions (centred or not), debts, oracle prices (in band and beyond it),
/// repayments (down to a few wei) and bonuses: health improves, the seized units are burned, the unwound tokens all
/// reach the liquidator and the fee recipient in the fee share, an account that keeps supply loses no more credit than
/// was seized (exactly; only an emptied account gives up rounding dust), every market stays backed, and the module
/// keeps nothing.
contract LiquidationModuleFuzzTest is LiquidationModuleTestBase {
    struct Snap {
        uint256 hf;
        uint256 supply;
        uint256 credit;
        uint256 debt;
        uint256 liquidity;
    }

    struct Case {
        uint256 marketId;
        address account;
        bytes32 key;
        uint256 toCover;
        uint256 bonusBps;
    }

    struct Input {
        uint128 liquidity;
        uint256 borrowBps;
        uint256 cfAfter;
        uint256 bonusBps;
        uint256 repayBps;
        bool custom;
        int24 narrowHalf;
        int24 offset;
        int256 price0;
        bool dust;
    }

    function testFuzz_partialLiquidation(
        Input memory input
    ) public {
        Case memory c = _open(input);
        Snap memory b = _snap(c.account, c.marketId, c.key);
        ILiquidationModule.LiquidationResult memory r = _liquidate(c.marketId, c.account, c.toCover);
        _check(c, b, _snap(c.account, c.marketId, c.key), r);
    }

    /// @dev An unhealthy account with one position, Full range or a narrow Custom range one, and a repayment.
    function _open(
        Input memory input
    ) internal returns (Case memory c) {
        uint128 liquidity = uint128(bound(input.liquidity, 1e15, 1e30));
        uint256 borrowBps = bound(input.borrowBps, 5000, 10_000);
        c.bonusBps = bound(input.bonusBps, 10_000, 11_000);
        spoke.setBonus(c.bonusBps);
        int24 half = int24(bound(input.narrowHalf, 1, 100)) * SPACING;
        // Off-centre within the Custom band [-1000, 1000]: the price need not sit in the middle of the position.
        int24 off = int24(
                bound(input.offset, -int256(BAND_UPPER - half) / SPACING, int256(BAND_UPPER - half) / SPACING)
            ) * SPACING;
        c.key = input.custom
            ? _mint(alice, off - half, off + half, liquidity)
            : _mint(alice, FULL_LOWER, FULL_UPPER, liquidity);
        uint128 credit;
        (c.marketId, credit) = _pledge(alice, c.key);
        vm.assume(credit > 1e6);
        _borrow(alice, c.marketId, uint256(credit) * CF_BPS / 10_000 * borrowBps / 10_000);
        c.account = _account(alice, c.marketId);
        // Health below 1; `bonus · borrowBps < 1.25e8`, so each repayment cannot lower it.
        spoke.setCf(c.marketId, bound(input.cfAfter, 2000, (CF_BPS * borrowBps / 10_000) - 1));
        // token0 from $0.70 to $1.30: about ticks -3,570 to 2,620, so the price can leave the Custom band.
        feed0.set(int256(bound(input.price0, 0.7e8, 1.3e8)));
        uint256 debt = spoke.debt(c.account, DEBT_RESERVE);
        c.toCover = input.dust ? bound(input.repayBps, 1, 1e9) : bound(input.repayBps, 1, 10_000) * debt / 10_000;
        vm.assume(c.toCover * c.bonusBps / 10_000 != 0);
    }

    function _check(
        Case memory c,
        Snap memory b,
        Snap memory a,
        ILiquidationModule.LiquidationResult memory r
    ) internal view {
        // Health improves (or the account is closed out into a deficit).
        if (spoke.deficit(DEBT_RESERVE) == 0) {
            // The mock Spoke floors its borrowing power to the wei, so a dust repayment can read up to one wei of
            // power, 1e18 / debt of health, lower.
            assertGe(a.debt == 0 ? a.hf : a.hf + 1e18 / a.debt + 1, b.hf, "health improves");
            assertEq(b.debt - a.debt, r.debtRepaid, "debt falls by the repayment");
        }
        // Seized units are burned and leave the account's supply.
        assertEq(b.supply - a.supply, r.seized, "seized burned");
        // No value leaks: everything that left the position (the mock AMM pays one of each token per unit of
        // liquidity) reached the liquidator or the fee recipient, which also takes a deficit's remainder.
        uint256 out = b.liquidity - a.liquidity;
        uint256 paid = r.amount0 + r.fee0;
        assertEq(paid, r.amount1 + r.fee1, "both tokens in proportion");
        assertEq(token0.balanceOf(liquidator) + token0.balanceOf(feeRecipient), out);
        // The fee is Avana's share of the bonus, in the same proportion of both tokens.
        // A fee whose token parts both round to zero (a dust seizure) is reported as none.
        uint256 feeUnits = LiquidationMath.feeUnits(r.seized, c.bonusBps, FEE_SHARE_BPS);
        assertEq(r.feeUnits, r.fee0 == 0 && r.fee1 == 0 ? 0 : feeUnits, "fee units");
        assertEq(r.fee0, paid * r.feeUnits / r.seized, "fee0 share");
        assertLe(r.feeUnits * 10_000, r.seized * FEE_SHARE_BPS, "fee within its share");
        if (spoke.deficit(DEBT_RESERVE) == 0) {
            assertEq(out, paid, "everything unwound is paid out");
            if (a.supply != 0) {
                // An account that keeps supply loses no more credit than was seized, with no tolerance (review S-01).
                assertLe(b.credit - a.credit, r.seized, "credit loss within the seized units");
                assertLe(r.creditUnwound, r.seized, "credit unwound within the seized units");
            } else {
                // An emptied account also gives up rounding dust.
                assertLe(b.credit - a.credit, r.seized + b.credit / 1e9 + 2, "credit loss within seized plus dust");
            }
        } else {
            // Liquidity worth the deficit covers it; the credit left stays pledged, all of it open to a remint.
            assertEq(module.remintEntitlement(c.account, c.marketId), a.credit, "the kept credit can be resupplied");
        }
        // Every market stays backed, after any liquidation.
        assertLe(vtFull.totalSupply(), vault.getMarket(FULL).totalCredit, "full range backed");
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "custom range backed");
        _assertModuleEmpty();
    }

    function testFuzz_feeUnits(
        uint256 seized,
        uint256 bonusBps,
        uint256 shareBps
    ) public pure {
        seized = bound(seized, 0, 1e36);
        bonusBps = bound(bonusBps, 10_000, 20_000);
        shareBps = bound(shareBps, 0, 10_000);
        uint256 fee = LiquidationMath.feeUnits(seized, bonusBps, shareBps);
        uint256 bonus = seized * (bonusBps - 10_000) / bonusBps;
        assertLe(fee, bonus, "fee within the bonus");
        assertLe(fee * 10_000, bonus * shareBps, "fee within its share");
    }

    function testFuzz_creditFor(
        uint256 units,
        uint256 credit,
        uint256 cap
    ) public pure {
        credit = bound(credit, 1, type(uint128).max);
        cap = bound(cap, credit, uint256(type(uint128).max) * 4);
        units = bound(units, 0, cap);
        uint256 c = LiquidationMath.creditFor(units, credit, cap);
        assertLe(c, credit, "never more than the record");
        assertLe(c, units, "never more credit than units (cap >= credit)");
    }

    function _snap(
        address account,
        uint256 marketId,
        bytes32 key
    ) internal view returns (Snap memory s) {
        s.hf = spoke.healthFactor(account);
        s.supply = spoke.supplied(account, marketId);
        s.credit = vault.accountCredit(account, marketId);
        s.debt = spoke.debt(account, DEBT_RESERVE);
        s.liquidity = vault.getPosition(key).liquidity;
    }

    function _assertModuleEmpty() internal view {
        assertEq(token0.balanceOf(address(module)), 0);
        assertEq(token1.balanceOf(address(module)), 0);
        assertEq(usdc.balanceOf(address(module)), 0);
        assertEq(vtFull.balanceOf(address(module)) + vtCustom.balanceOf(address(module)), 0);
    }
}
