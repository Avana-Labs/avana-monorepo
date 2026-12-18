// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {LiquidationModuleHandler} from "./handlers/LiquidationModuleHandler.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Partial-liquidation invariants over random pledges, borrows, collateral-factor and price moves (beyond the
/// band too), liquidations (down to dust), partial withdrawals and supply syncs on both markets of a pool: health never
/// falls, no value leaks, credit loss stays within the seized units (exactly, for an account that keeps supply), the
/// fee stays within its share, the module keeps nothing, vault-token supply stays backed by credit, remint
/// entitlements fit in the credit without supply, and nothing reverts for lack of backing.
contract LiquidationModuleInvariantTest is LiquidationModuleTestBase {
    LiquidationModuleHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LiquidationModuleHandler(
            LiquidationModuleHandler.Env({
                adapter: adapter,
                spoke: spoke,
                module: ILiquidationModule(address(module)),
                vault: ILPVault(address(vault)),
                pm: pm,
                token0: token0,
                token1: token1,
                pool: POOL,
                alice: alice,
                bob: bob,
                liquidator: liquidator,
                feeRecipient: feeRecipient,
                debtReserve: DEBT_RESERVE,
                feed0: feed0
            })
        );
        targetContract(address(handler));
    }

    function invariant_healthNeverFalls() public view {
        assertEq(handler.healthDrops(), 0);
    }

    function invariant_noValueLeaks() public view {
        assertEq(handler.leaked(), 0);
    }

    function invariant_payoutMatchesRecipientBalances() public view {
        assertEq(handler.payoutMismatches(), 0);
    }

    function invariant_creditLossWithinSeized() public view {
        assertEq(handler.overTaken(), 0);
    }

    function invariant_feeWithinShare() public view {
        assertEq(handler.feeOverShare(), 0);
    }

    function invariant_moduleKeepsNothing() public view {
        assertEq(token0.balanceOf(address(module)), 0);
        assertEq(token1.balanceOf(address(module)), 0);
        assertEq(usdc.balanceOf(address(module)), 0);
        assertEq(vtFull.balanceOf(address(module)) + vtCustom.balanceOf(address(module)), 0);
    }

    /// @notice No liquidation, withdrawal or supply sync reverted for lack of backing (review S-01's market-wide stall).
    function invariant_noBackingReverts() public view {
        assertEq(handler.backingReverts(), 0);
    }

    /// @notice The remint entitlements of a market fit in its credit without supply.
    function invariant_entitlementsWithinUnsuppliedCredit() public view {
        uint256[2] memory markets = [FULL, CUSTOM];
        address[2] memory vts = [address(vtFull), address(vtCustom)];
        for (uint256 i; i < 2; ++i) {
            uint256 entitled = module.remintEntitlement(adapter.accountOf(alice, markets[i]), markets[i])
                + module.remintEntitlement(adapter.accountOf(bob, markets[i]), markets[i]);
            uint256 credit = vault.getMarket(markets[i]).totalCredit;
            uint256 supply = IERC20(vts[i]).totalSupply();
            assertLe(supply, credit, "backed");
            assertLe(entitled, credit - supply, "entitlements within the credit without supply");
        }
    }

    /// @notice An account below health 1 can always be liquidated: no liquidation the handler sent to an unhealthy
    /// account reverted, except a repayment too small to seize one unit.
    function invariant_unhealthyAccountsCanBeLiquidated() public view {
        assertEq(handler.refused(), 0, string(abi.encodePacked("refused: ", vm.toString(handler.lastRefusal()))));
    }

    /// @notice The campaign is not vacuous: a fixed sequence lands a pledge, a borrow, a shock and a liquidation, and a
    /// supply sync after it, on both markets.
    function test_handlerLandsALiquidation() public {
        for (uint256 i; i < 2; ++i) {
            bool custom = i == 1;
            handler.pledge(0, custom, 1e21, 50, 0);
            handler.borrow(0, custom, 10_000);
            handler.shock(custom, 3000);
            handler.liquidate(0, custom, 5000, false);
            assertEq(handler.liquidations(), i + 1, "no liquidation landed");
            handler.sync(0, custom);
        }
        assertEq(handler.refused() + handler.backingReverts() + handler.healthDrops() + handler.leaked(), 0);
    }

    /// @notice Each issued vault token stays backed, including after a rounded unwind.
    function invariant_supplyBackedByCredit() public view {
        assertLe(vtFull.totalSupply(), vault.getMarket(FULL).totalCredit);
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit);
    }
}
