// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UmbrellaDeployment} from "../../script/deploy/lib/UmbrellaDeployment.sol";
import {LPOracle} from "../../src/LPOracle.sol";
import {VaultToken} from "../../src/VaultToken.sol";
import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {INonfungiblePositionManager} from "../../src/dependencies/uniswap/INonfungiblePositionManager.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {INfpmPositions} from "../../src/interfaces/INfpmPositions.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {IAvanaUmbrella} from "../../src/umbrella/interfaces/IAvanaUmbrella.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {AaveV4MarketTestBase} from "../utils/AaveV4MarketTestBase.sol";
import {
    HubSpokeConfig,
    IHubConfiguratorCalls,
    ISpokeConfiguratorCalls,
    InterestRateData,
    SpokeDynamicReserveConfig,
    SpokeReserveConfig
} from "./VaultToken.AaveV4.integration.t.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IRewardsStructs} from "aave-umbrella-v4/rewards/interfaces/IRewardsStructs.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";
import {Vm} from "forge-std/Vm.sol";

/// @dev Errors of aave-v4 a3ef63e `ISpoke` this suite expects.
interface IAaveV4LiquidationErrors {
    error HealthFactorNotBelowThreshold();
    error MustNotLeaveDust();
}

/// @title LiquidationEconomicsAaveV4IntegrationTest
/// @notice Attacks on the economics of a liquidation in kind, on the pinned real Aave V4 Hub and CDP Spoke with the
/// real LiquidationModule, LPOracle, VaultToken and Uniswap v3 LPVault (`AaveV4MarketTestBase`): competing and
/// front-running liquidators, a pool moved between quote and execution, dust debts and positions, and the deficit of
/// an account Aave empties with debt left.
/// @dev The RiskModule is the market-lookup stand-in: the cases here read only `getMarket`, the fee and the
/// LiquidationModule from it, which the stand-in answers as the real one does. Aave's dust rule (`DUST_LIQUIDATION_THRESHOLD`, $1,000) decides whether a
/// liquidation may be partial, so the partial cases use a $20,000 position.
contract LiquidationEconomicsAaveV4IntegrationTest is AaveV4MarketTestBase {
    /// @dev A $20,000 position: 10,000 of each token at $1.
    uint256 internal constant BIG = 10_000e18;

    address internal liquidator2 = makeAddr("liquidator2");

    /// @dev What one liquidation must have done, read before it.
    struct Before {
        uint256 hf;
        uint256 bonus;
        uint256 supply;
        uint256 debt;
        uint256 vtSupply;
        uint256 totalCredit;
        uint256 payer;
        uint256 deficit;
    }

    function setUp() public override {
        super.setUp();
        debt.mint(liquidator2, 1e24);
        vm.prank(liquidator2);
        debt.approve(address(module), type(uint256).max);
    }

    // ─── Case 4: competing liquidators ───

    /// @notice Bug hunted: two liquidators in one block, the first partial and the second to the target, get other than
    /// Aave V4's dynamic bonus for their own share (the second priced at the first's health factor), or the same
    /// collateral is seized or unwound twice. Each liquidation must seize exactly `repaid · bonus` at Aave's prices, at
    /// the bonus of the health factor it found, burn exactly what it seized, and pay out exactly the liquidity worth it.
    function test_twoLiquidatorsInOneBlock_eachGetsTheBonusAtItsOwnHealthFactor() public {
        (bytes32 key, address account) = _unhealthyBig(0.909375e8);
        uint256 supply0 = spoke.getUserSuppliedAssets(vtReserveId, account);
        uint128 credit0 = vault.getPosition(key).credit;
        uint256 hf0 = _hf(account);
        assertGt(hf0, 0.95e18, "between the max-bonus health factor and 1: the bonus is dynamic");
        assertLt(hf0, 1e18);

        (ILiquidationModule.LiquidationResult memory r1, uint256 bonus1) =
            _checkedLiquidation(liquidator, account, 500e18);
        (ILiquidationModule.LiquidationResult memory r2, uint256 bonus2) =
            _checkedLiquidation(liquidator2, account, 1e23);

        assertLt(bonus2, bonus1, "the second liquidator is paid at the higher health factor the first left");
        assertGe(bonus2, 10_250, "never below Aave's minimum bonus");
        assertApproxEqAbs(_hf(account), 1.1e18, 1e15, "the second restores the target");
        // No double seizure: the account lost the sum of both seizures, and the record what both unwound.
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), supply0 - r1.seized - r2.seized);
        assertEq(vault.getPosition(key).credit, credit0 - r1.creditUnwound - r2.creditUnwound);
        assertLe(spoke.getUserSuppliedAssets(vtReserveId, account), vault.getPosition(key).credit);
    }

    /// @notice Bug hunted: a liquidator front-run by another who restores the target loses its funds, or still seizes
    /// from the now healthy account. Its call reverts with Aave's health check, its debt tokens never leave it, and
    /// the account is not touched twice.
    function test_frontRunLiquidator_revertsWhole_keepsItsFunds() public {
        (, address account) = _unhealthyBig(0.909375e8);
        _checkedLiquidation(liquidator2, account, 1e23);
        assertGe(_hf(account), 1e18);
        uint256 supply = spoke.getUserSuppliedAssets(vtReserveId, account);
        uint256 balance = debt.balanceOf(liquidator);

        vm.prank(liquidator);
        vm.expectRevert(IAaveV4LiquidationErrors.HealthFactorNotBelowThreshold.selector);
        module.liquidate(_params(account, 500e18));
        assertEq(debt.balanceOf(liquidator), balance);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), supply);
        _assertModuleEmpty();
    }

    /// @notice Bug hunted: anyone (here a stranger repaying part of the borrower's debt through the adapter's open
    /// `repay`) front-runs a liquidation so that the liquidator's exact cover would leave less than Aave's dust
    /// threshold of debt, and every such liquidation reverts. Aave then requires the whole debt, so a liquidator that
    /// over-covers still liquidates: the module takes only what Aave used and refunds the rest.
    function test_griefByPartialRepay_cannotBlockAnOverCoveringLiquidator() public {
        // $1,100 of collateral against $1,500: after the stranger's repayment, $900 of debt at health factor 0.98.
        (, address account) = _unhealthy(SIZE, 1500e18, 0.55e8);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);
        // A stranger repays enough to put the account under the dust threshold of debt.
        debt.mint(attacker, owed);
        vm.startPrank(attacker);
        debt.approve(address(adapter), owed);
        adapter.repay(MARKET, debtReserveId, owed - 900e18, carol);
        vm.stopPrank();
        assertLt(_hf(account), 1e18, "still liquidatable");

        vm.prank(liquidator);
        vm.expectRevert(IAaveV4LiquidationErrors.MustNotLeaveDust.selector);
        module.liquidate(_params(account, 100e18));

        uint256 balance = debt.balanceOf(liquidator);
        (ILiquidationModule.LiquidationResult memory r,) = _checkedLiquidation(liquidator, account, 1e23);
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "the whole debt");
        assertEq(balance - debt.balanceOf(liquidator), r.debtRepaid, "the rest of the cover is refunded");
    }

    /// @notice Bug hunted: a borrower fills the account up to `MAX_POSITIONS` with dust positions so the unwind plan
    /// runs out of gas or skips the real collateral. The liquidation still unwinds the real position, pays exactly the
    /// seized value, and stays well under a block's gas.
    function test_maxDustPositions_cannotBlockLiquidation() public {
        (bytes32 key,) = _mintFull(carol, BIG);
        _pledge(carol, key);
        uint256 n = vault.MAX_POSITIONS() - 1;
        for (uint256 i; i < n; ++i) {
            (bytes32 dust,) = _mintFull(carol, 1e9);
            _pledge(carol, dust);
        }
        _borrow(carol, 15_000e18);
        _setPrices(0.909375e8);
        address account = adapter.accountOf(carol, MARKET);
        assertEq(vault.positionsOf(account).length, n + 1);

        uint256 gasBefore = gasleft();
        (ILiquidationModule.LiquidationResult memory r,) = _checkedLiquidation(liquidator, account, 1e23);
        uint256 used = gasBefore - gasleft();
        assertGt(r.creditUnwound, 0);
        assertLt(used, 10_000_000, "a liquidation through 16 positions fits in a block");
        emit log_named_uint("gas: liquidation through 16 positions (with checks)", used);
    }

    /// @notice Bug hunted: an account of `MAX_POSITIONS` equal positions falls so far that one liquidation empties it,
    /// unwinds every position and settles a deficit, and that transaction does not fit under the per-transaction gas
    /// cap of EIP-7825 (2^24), so the worst account could only be liquidated in parts.
    function test_maxEqualPositions_emptyingLiquidationFitsTheTransactionGasCap() public {
        uint256 n = vault.MAX_POSITIONS();
        for (uint256 i; i < n; ++i) {
            (bytes32 key,) = _mintFull(carol, BIG / n);
            _pledge(carol, key);
        }
        _borrow(carol, 15_000e18);
        _setPrices(0.5e8);
        address account = adapter.accountOf(carol, MARKET);
        assertLt(_hf(account), 1e18, "liquidatable");

        uint256 gasBefore = gasleft();
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        uint256 used = gasBefore - gasleft();
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0, "emptied");
        assertGt(_deficit(), 0, "a deficit was reported");
        assertEq(vault.accountCredit(account, MARKET), 0, "every position unwound to no credit");
        assertEq(r.creditUnwound, r.seized, "all the credit, which is the supply Aave seized");
        assertLt(used, 2 ** 24, "the emptying liquidation of a full account fits in one transaction");
        emit log_named_uint("gas: emptying liquidation, 16 equal positions, deficit settled", used);
    }

    // ─── Case 3: the pool moves between quote and execution ───

    /// @notice Bug hunted: a liquidator moves the pool before liquidating, to make a healthy account liquidatable, to
    /// seize more units, or to take more of the borrower's liquidity, then moves it back for a profit (a sandwich).
    /// Prices come from Aave's oracle, so the health factor, the units seized and the credit unwound do not move with
    /// the pool; the borrower ends exactly as after an honest liquidation; and the round trip leaves the attacker no
    /// better off than liquidating honestly.
    function test_sandwichedLiquidation_takesNoMoreAndDoesNotPay() public {
        (bytes32 key, address account) = _unhealthyBig(0.909375e8);
        uint256 hf = _hf(account);
        uint256 snap = vm.snapshotState();
        ILiquidationModule.LiquidationResult memory honest = _liquidateAs(liquidator, account, 1e23);
        uint256 honestValue = _usd(honest.amount0, honest.amount1);
        uint128 honestLiquidity = vault.getPosition(key).liquidity;
        uint256 honestDebt = spoke.getUserTotalDebt(debtReserveId, account);
        vm.revertToState(snap);

        // Front-run: push the pool 20 % up, liquidate, push it back.
        (uint256 a0, uint256 a1) = (t0.balanceOf(address(actor)), t1.balanceOf(address(actor)));
        _swapTo(pool, ClTickMath.getSqrtPriceAtTick(1823));
        assertEq(_hf(account), hf, "the health factor ignores the pool");
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        _swapTo(pool, ClTickMath.getSqrtPriceAtTick(0));

        assertEq(r.seized, honest.seized, "seized");
        assertEq(r.debtRepaid, honest.debtRepaid, "repaid");
        assertEq(r.creditUnwound, honest.creditUnwound, "credit unwound");
        assertEq(vault.getPosition(key).liquidity, honestLiquidity, "the borrower keeps the same liquidity");
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), honestDebt, "and owes the same");
        // The attacker's swaps cost it the pool fee both ways; the extra token value it unwound is its own swap's.
        int256 swapPnl = int256(_usd(t0.balanceOf(address(actor)), t1.balanceOf(address(actor)))) - int256(_usd(a0, a1));
        int256 sandwich = int256(_usd(r.amount0, r.amount1)) + swapPnl;
        assertLt(sandwich, int256(honestValue), "a sandwich pays less than an honest liquidation");
    }

    /// @notice Bug hunted: with the pool's price anywhere away from the oracle's, a liquidation pays tokens worth less
    /// than the units Aave seized (the liquidator repaid debt for collateral it did not get), or takes more of the
    /// borrower's credit than at the fair price. At every pool tick the payout is worth at least the seized units at
    /// Aave's prices, and the seizure, the repayment and the credit unwound are those of the fair-price liquidation.
    function testFuzz_poolAwayFromOracle_payoutCoversTheSeizedUnits(
        int24 tick
    ) public {
        tick = int24(bound(tick, -30_000, 30_000));
        (, address account) = _unhealthyBig(0.909375e8);
        uint256 snap = vm.snapshotState();
        ILiquidationModule.LiquidationResult memory fair = _liquidateAs(liquidator, account, 1e23);
        vm.revertToState(snap);

        _swapTo(pool, ClTickMath.getSqrtPriceAtTick(tick));
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        assertEq(r.seized, fair.seized, "seized");
        assertEq(r.debtRepaid, fair.debtRepaid, "repaid");
        assertEq(r.creditUnwound, fair.creditUnwound, "credit unwound");
        uint256 paid = _usd(r.amount0 + r.fee0, r.amount1 + r.fee1);
        uint256 worth = Math.mulDiv(r.seized, _unitValue(), 1e18);
        assertGe(paid + 1e6, worth, "the payout is worth the seized units at every pool price");
        _assertModuleEmpty();
        _assertCustody(account);
    }

    /// @notice Bug hunted: on the real Aave V4, the units a liquidation burned beyond the credit it unwound are lost to
    /// the borrower, or `syncSupply` mints more than the account's credit, mints twice, or mints for another account.
    /// After a partial liquidation one sync brings the supply back to exactly the credit left and raises the health
    /// factor; a second sync and a sync of an untouched account mint nothing; the market stays backed.
    function test_partialLiquidationThenSync_restoresSupplyToCreditOnce() public {
        (bytes32 other,) = _mintFull(bob, BIG);
        _pledge(bob, other);
        (, address account) = _unhealthyBig(0.909375e8);
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        uint256 credit = vault.accountCredit(account, MARKET);
        uint256 supplied = spoke.getUserSuppliedAssets(vtReserveId, account);
        assertGt(supplied, 0, "a partial liquidation");
        assertEq(module.remintEntitlement(account, MARKET), r.seized - r.creditUnwound, "entitled to the gap");
        assertEq(credit - supplied, r.seized - r.creditUnwound, "the gap is the credit without supply");

        uint256 hf = _hf(account);
        vm.prank(liquidator);
        uint256 minted = adapter.syncSupply(carol, MARKET);
        assertEq(minted, credit - supplied, "the whole gap, to anyone's call");
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), credit, "supply is the credit again");
        assertGt(_hf(account), hf, "the borrower's health rose");
        assertEq(module.remintEntitlement(account, MARKET), 0, "entitlement spent");
        assertEq(adapter.syncSupply(carol, MARKET), 0, "no second mint");
        assertEq(adapter.syncSupply(bob, MARKET), 0, "nothing for an account that was not liquidated");
        assertLe(vt.totalSupply(), vault.getMarket(MARKET).totalCredit, "backed");
        _assertCustody(account);
    }

    /// @notice Bug hunted: a liquidator quotes a liquidation, the pool moves before it lands, and the call pays less
    /// than quoted, or fails half way leaving debt repaid but collateral not paid out. The quote's minimums make the
    /// whole call revert, and nothing moved: debt, supply, credit, the NFT's liquidity and the liquidator's funds.
    function test_quotedMinimums_revertWholeWhenThePoolMoves() public {
        (bytes32 key, address account) = _unhealthyBig(0.909375e8);
        uint256 snap = vm.snapshotState();
        ILiquidationModule.LiquidationResult memory quote = _liquidateAs(liquidator, account, 1e23);
        vm.revertToState(snap);

        _swapTo(pool, ClTickMath.getSqrtPriceAtTick(500));
        uint256 debtBefore = spoke.getUserTotalDebt(debtReserveId, account);
        uint256 supplyBefore = spoke.getUserSuppliedAssets(vtReserveId, account);
        ILPVault.Position memory p = vault.getPosition(key);
        uint256 balance = debt.balanceOf(liquidator);
        ILiquidationModule.LiquidationParams memory params = _params(account, 1e23);
        (params.minAmount0, params.minAmount1) = (quote.amount0, quote.amount1);
        vm.prank(liquidator);
        vm.expectPartialRevert(ILiquidationModule.BelowMinimum.selector);
        module.liquidate(params);

        assertEq(spoke.getUserTotalDebt(debtReserveId, account), debtBefore);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), supplyBefore);
        assertEq(vault.getPosition(key).credit, p.credit);
        assertEq(INfpmPositions(address(nfpm)).positions(uint256(key)).liquidity, p.liquidity);
        assertEq(debt.balanceOf(liquidator), balance);
        _assertModuleEmpty();
    }

    // ─── Case 5: dust ───

    /// @notice Bug hunted: a position too small for Aave's dust rule (here $20 of collateral against $15 of debt)
    /// cannot be liquidated or closed: a partial cover is refused, and what the full cover leaves cannot be taken out.
    /// The over-covering liquidator repays the whole debt, and the borrower then withdraws the rest of the NFT whole.
    function test_tinyPosition_isLiquidatedThenClosed() public {
        (bytes32 key, address account) = _unhealthy(10e18, 15e18, 0.8e8);
        vm.prank(liquidator);
        vm.expectRevert(IAaveV4LiquidationErrors.MustNotLeaveDust.selector);
        module.liquidate(_params(account, 1e18));

        (ILiquidationModule.LiquidationResult memory r,) = _checkedLiquidation(liquidator, account, 1e21);
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "the whole tiny debt");
        assertGt(r.amount0 + r.amount1, 0);
        vm.prank(carol);
        adapter.withdraw(key, 0, 0, 0, carol);
        assertEq(nfpm.ownerOf(uint256(key)), carol);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0);
        assertEq(vt.totalSupply(), 0);
    }

    /// @notice Bug hunted: a debt of a few wei cannot be liquidated (the seizure rounds to nothing and the module
    /// reverts), or can be farmed. Aave takes the whole tiny debt with all collateral of a tiny position, and the
    /// module pays out what it unwound.
    function test_weiDebt_canStillBeLiquidated() public {
        (bytes32 key, address account) = _unhealthy(1e6, 1e5, 0.01e8);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);
        assertLt(owed, 1e6);
        _checkedLiquidation(liquidator, account, 1e18);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0);
        assertEq(vault.getPosition(key).credit, 0);
    }

    /// @notice Bug hunted: the module's rounding farmed by many small liquidations of one account (a borrower
    /// liquidating itself from a second wallet, or a liquidator splitting its cover): each round pays out more than the
    /// value Aave seized, or leaves supply above the credit behind it. Every round pays at most the seized value, and the
    /// many small rounds together pay no more than one round of the same total cover.
    function test_splitLiquidations_cannotFarmRounding() public {
        (, address account) = _unhealthyBig(0.909375e8);
        uint256 snap = vm.snapshotState();
        ILiquidationModule.LiquidationResult memory once = _liquidateAs(liquidator, account, 2000e18);
        uint256 onceValue = _usd(once.amount0 + once.fee0, once.amount1 + once.fee1);
        vm.revertToState(snap);

        uint256 total;
        uint256 repaid;
        for (uint256 i; i < 20; ++i) {
            (ILiquidationModule.LiquidationResult memory r,) = _checkedLiquidation(liquidator, account, 100e18);
            total += _usd(r.amount0 + r.fee0, r.amount1 + r.fee1);
            repaid += r.debtRepaid;
        }
        assertEq(repaid, 2000e18);
        // Split rounds are priced at the higher health factor each leaves, so the bonus only falls.
        assertLe(total, onceValue, "twenty small liquidations pay no more than one");
    }

    /// @notice Bug hunted: once a liquidation leaves rounding dust of credit in a position, the borrower cannot close
    /// it: the debt-free withdrawal must release the whole NFT and burn every vault token left.
    function test_dustAfterLiquidation_closesWhole() public {
        (bytes32 key, address account) = _unhealthyBig(0.909375e8);
        _checkedLiquidation(liquidator, account, 777e18 + 13);
        _repayAll(carol);
        vm.prank(carol);
        adapter.withdraw(key, 0, 0, 0, carol);
        assertEq(nfpm.ownerOf(uint256(key)), carol);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0);
        assertEq(vault.getMarket(MARKET).totalCredit, 0);
        assertEq(vt.totalSupply(), 0);
    }

    // ─── Case 6: deficit and the loss waterfall ───

    /// @notice The loss waterfall on Aave V4, in the liquidation that records the deficit: Avana's escrowed offset pays
    /// first, then supply-share stakers are slashed and their shares settled into the Hub, leaving no deficit, nothing
    /// pending and no block in which a staker could leave first.
    function test_umbrellaSettlesTheDeficitInTheLiquidation() public {
        address collector = makeAddr("slash collector");
        uint256 assetId = _debtAssetId();
        uint256 offset = 100e18;
        uint256 stake = 10_000e18;
        (UmbrellaDeployment.Stack memory stack, UmbrellaStakeToken token, IERC4626 shares) =
            _deployUmbrella(collector, offset, stake);
        rm.setDeficitSettler(aave.cdpSpoke, debtReserveId, address(stack.umbrella), aave.hub, assetId);
        uint256 stakedAssets = shares.convertToAssets(token.totalAssets());

        (, address account) = _unhealthy(SIZE, 1500e18, 0.5e8);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);
        // Not `_checkedLiquidation`: it reads the moved debt from the deficit left after the call, and here none is left.
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0, "all collateral seized");
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "the rest became a deficit");
        uint256 loss = owed - r.debtRepaid;
        assertGt(loss, offset, "the loss reaches the stakers");

        assertEq(_deficit(), 0, "nothing left on the Hub");
        assertEq(stack.umbrella.getDeficitOffset(aave.hub, assetId, aave.cdpSpoke), 0, "offset spent first");
        assertEq(stack.umbrella.getEscrowAssets(aave.hub, assetId), 0);
        assertEq(stack.umbrella.getPendingDeficit(aave.hub, assetId, aave.cdpSpoke), 0, "settled, not pending");
        assertApproxEqAbs(
            stakedAssets - shares.convertToAssets(token.totalAssets()), loss - offset, 3, "stakers pay the rest"
        );

        vm.prank(dave);
        token.cooldown();
        vm.warp(block.timestamp + token.getCooldown() + 1);
        vm.startPrank(dave);
        token.withdraw(token.maxWithdraw(dave), dave, dave);
        (, uint256[] memory payout) = stack.rewards.claimAllRewards(address(token), dave);
        shares.redeem(shares.balanceOf(dave), dave, dave);
        vm.stopPrank();
        assertGt(payout[0], 0);
        assertEq(token.balanceOf(dave), 0);
        assertApproxEqAbs(debt.balanceOf(dave), stake - (loss - offset) + payout[0], 1e15, "principal less the slash");
    }

    /// @notice Bug hunted (security review S-02): stakers are slashed for a deficit the borrower's leftover liquidity
    /// already paid the Avana Deficits Offset wallet for. On the real Hub and stake token, a reservation made before
    /// the settlement must keep that part from stakers (slashed only beyond the escrow and the reservation), and the
    /// wallet's cover must eliminate it. The LiquidationModule's own reservation call, worth the cover it paid, is
    /// `LiquidationModule.Settlement.unit.t.sol`'s: this fixture's full-range market leaves no leftover (a full-range
    /// position is worth exactly its credit at every oracle price).
    function test_reservedDeficitPaysBeforeStakers() public {
        Reserved memory l = _reservedDeficit();
        assertEq(l.umbrella.getPendingDeficit(aave.hub, l.assetId, aave.cdpSpoke), l.amount, "only it waits");
        assertApproxEqAbs(_deficit(), l.amount, 1, "the reserved deficit is left for the wallet");
        assertApproxEqAbs(
            l.stakedBefore - l.shares.convertToAssets(l.token.totalAssets()),
            l.loss - l.offset - l.amount,
            3,
            "stakers pay only beyond the escrow and the reservation"
        );

        // The wallet covers the reserved deficit within the window.
        debt.mint(l.collector, 2 * l.amount);
        vm.startPrank(l.collector);
        debt.approve(address(l.umbrella), 2 * l.amount);
        l.umbrella.coverPendingDeficit(aave.hub, l.assetId, aave.cdpSpoke, l.amount);
        vm.stopPrank();
        assertEq(l.umbrella.getDeficitReservation(aave.hub, l.assetId, aave.cdpSpoke).amount, 0, "covered");
        assertEq(l.umbrella.getPendingDeficit(aave.hub, l.assetId, aave.cdpSpoke), 0);
        assertEq(_deficit(), 0, "nothing left on the Hub");
    }

    /// @notice Bug hunted: a reservation the wallet never covers shields stakers forever. Once the window has passed it
    /// lapses, and the next settlement slashes stakers for it and clears the Hub.
    function test_reservationLapses_thenTheSettlementSlashesForIt() public {
        Reserved memory l = _reservedDeficit();
        IAvanaUmbrella.DeficitReservation memory r =
            l.umbrella.getDeficitReservation(aave.hub, l.assetId, aave.cdpSpoke);
        vm.warp(r.expiresAt - 1);
        l.umbrella.settle(aave.hub, l.assetId, aave.cdpSpoke);
        assertEq(l.umbrella.getDeficitReservation(aave.hub, l.assetId, aave.cdpSpoke).amount, l.amount, "not yet");
        assertApproxEqAbs(_deficit(), l.amount, 1, "still reserved");

        vm.warp(r.expiresAt);
        uint256 staked = l.shares.convertToAssets(l.token.totalAssets());
        l.umbrella.settle(aave.hub, l.assetId, aave.cdpSpoke);
        assertEq(l.umbrella.getDeficitReservation(aave.hub, l.assetId, aave.cdpSpoke).amount, 0, "lapsed");
        assertEq(l.umbrella.getPendingDeficit(aave.hub, l.assetId, aave.cdpSpoke), 0, "settled, not pending");
        assertEq(_deficit(), 0, "nothing left on the Hub");
        assertApproxEqAbs(
            staked - l.shares.convertToAssets(l.token.totalAssets()), l.amount, 3, "stakers pay the lapsed reservation"
        );
    }

    // ─── The whole S-02 path on a custom-range market ───

    /// @dev The custom-range market listed by `_listCustomMarket`, on the same pool, its band [-6000, 6000].
    uint256 internal constant CUSTOM_MARKET = 2;
    int24 internal constant CUSTOM_LOWER = -6000;
    int24 internal constant CUSTOM_UPPER = 6000;

    /// @notice Bug hunted (security review S-02), end to end on the real Hub, Spoke, LPVault and Umbrella: an emptied
    /// account's leftover liquidity goes anywhere but the fee recipient, or the Umbrella slashes stakers for the deficit
    /// it pays for. A narrow position in a custom band is worth more than its floor credit at the oracle's mid price,
    /// so a liquidation that empties it leaves a real leftover. The cover must reach the fee recipient, the
    /// LiquidationModule must reserve the deficit it is worth before the settlement, stakers must be slashed only
    /// beyond the escrow and the reservation, and the wallet's cover must clear the Hub.
    function test_customRange_leftoverReachesTheRecipientAndIsReservedBeforeStakers() public {
        Covered memory c = _coveredLiquidation();
        assertTrue(c.remainderPaid, "RemainderPaid to the fee recipient");
        assertGt(t0.balanceOf(feeRecipient) - c.fee0Before, c.r.fee0, "the cover reached the fee recipient");
        assertGt(t1.balanceOf(feeRecipient) - c.fee1Before, c.r.fee1, "the cover reached the fee recipient");
        assertGt(c.reserved.amount, 0, "the leftover's worth is reserved");
        assertLe(c.reserved.amount, c.loss - c.offset, "at most the deficit beyond the escrow");
        assertEq(c.umbrella.getPendingDeficit(aave.hub, c.assetId, aave.cdpSpoke), c.reserved.amount, "only it waits");
        assertApproxEqAbs(_deficit(), c.reserved.amount, 1, "the reserved deficit is left for the wallet");
        assertApproxEqAbs(
            c.stakedBefore - c.shares.convertToAssets(c.token.totalAssets()),
            c.loss - c.offset - c.reserved.amount,
            3,
            "stakers pay only beyond the escrow and the reservation"
        );

        uint256 amount = c.reserved.amount;
        debt.mint(c.collector, 2 * amount);
        vm.startPrank(c.collector);
        debt.approve(address(c.umbrella), 2 * amount);
        c.umbrella.coverPendingDeficit(aave.hub, c.assetId, aave.cdpSpoke, amount);
        vm.stopPrank();
        assertEq(c.umbrella.getDeficitReservation(aave.hub, c.assetId, aave.cdpSpoke).amount, 0, "covered");
        assertEq(_deficit(), 0, "nothing left on the Hub");
    }

    /// @notice The same liquidation when the wallet never covers: the reservation lapses at its expiry, and the next
    /// settlement slashes stakers for it and clears the Hub.
    function test_customRange_reservationLapsesThenTheSettlementSlashesForIt() public {
        Covered memory c = _coveredLiquidation();
        uint256 amount = c.reserved.amount;
        assertGt(amount, 0);
        vm.warp(c.reserved.expiresAt);
        uint256 staked = c.shares.convertToAssets(c.token.totalAssets());
        c.umbrella.settle(aave.hub, c.assetId, aave.cdpSpoke);
        assertEq(c.umbrella.getDeficitReservation(aave.hub, c.assetId, aave.cdpSpoke).amount, 0, "lapsed");
        assertEq(c.umbrella.getPendingDeficit(aave.hub, c.assetId, aave.cdpSpoke), 0, "settled, not pending");
        assertEq(_deficit(), 0, "nothing left on the Hub");
        assertApproxEqAbs(
            staked - c.shares.convertToAssets(c.token.totalAssets()), amount, 3, "stakers pay the lapsed reservation"
        );
    }

    /// @dev What `_coveredLiquidation` leaves for the checks.
    struct Covered {
        IAvanaUmbrella umbrella;
        UmbrellaStakeToken token;
        IERC4626 shares;
        address collector;
        uint256 assetId;
        uint256 offset;
        uint256 stakedBefore;
        uint256 fee0Before;
        uint256 fee1Before;
        uint256 loss;
        bool remainderPaid;
        ILiquidationModule.LiquidationResult r;
        IAvanaUmbrella.DeficitReservation reserved;
    }

    /// @dev An Umbrella with a 100 escrowed offset and 10,000 staked, named the debt reserve's deficit settler with the
    /// LiquidationModule as its deficit reserver; Carol's narrow position [-600, 600] in the custom market, 79 % of its
    /// credit borrowed, both token prices halved; then a full liquidation, which empties the account with a deficit.
    function _coveredLiquidation() internal returns (Covered memory c) {
        _listCustomMarket();
        c.collector = makeAddr("slash collector");
        c.assetId = _debtAssetId();
        c.offset = 100e18;
        UmbrellaDeployment.Stack memory stack;
        (stack, c.token, c.shares) = _deployUmbrella(c.collector, c.offset, 10_000e18);
        c.umbrella = IAvanaUmbrella(address(stack.umbrella));
        rm.setDeficitSettler(aave.cdpSpoke, debtReserveId, address(stack.umbrella), aave.hub, c.assetId);
        stack.umbrella.grantRole(stack.umbrella.DEFICIT_RESERVER_ROLE(), address(module));
        c.stakedBefore = c.shares.convertToAssets(c.token.totalAssets());

        bytes32 key = _mintRange(carol, SIZE, -600, 600);
        (uint256 marketId, uint128 credit) = _pledge(carol, key);
        assertEq(marketId, CUSTOM_MARKET, "routed to the custom market");
        uint256 unitValue = _customUnitValue();
        vm.prank(carol);
        adapter.borrow(CUSTOM_MARKET, debtReserveId, (uint256(credit) * unitValue / 1e18) * 79 / 100, carol);
        _setPrices(0.5e8);
        address account = adapter.accountOf(carol, CUSTOM_MARKET);
        assertLt(_hf(account), 1e18, "liquidatable");

        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);
        (c.fee0Before, c.fee1Before) = (t0.balanceOf(feeRecipient), t1.balanceOf(feeRecipient));
        ILiquidationModule.LiquidationParams memory p = _params(account, 1e23);
        p.marketId = CUSTOM_MARKET;
        p.receiver = liquidator;
        vm.recordLogs();
        vm.prank(liquidator);
        c.r = module.liquidate(p);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(module) && logs[i].topics[0] == ILiquidationModule.RemainderPaid.selector
                    && address(uint160(uint256(logs[i].topics[3]))) == feeRecipient
            ) c.remainderPaid = true;
        }
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "the rest became a deficit");
        c.loss = owed - c.r.debtRepaid;
        assertGt(c.loss, c.offset, "the loss reaches past the escrow");
        c.reserved = c.umbrella.getDeficitReservation(aave.hub, c.assetId, aave.cdpSpoke);
    }

    /// @dev A custom-range market on the fixture's pool, band [-6000, 6000]: its own LPOracle and VaultToken, the vault
    /// token listed as a collateral reserve of the CDP Spoke through Aave's configurators, and the stand-in RiskModule
    /// routing positions inside the band to it.
    function _listCustomMarket() internal {
        vault.listMarket(CUSTOM_MARKET, bytes32(uint256(uint160(address(pool)))), CUSTOM_LOWER, CUSTOM_UPPER);
        LPOracle customOracle = new LPOracle(
            ILPOracle.Params({
                lpVault: address(vault),
                marketId: CUSTOM_MARKET,
                unitDecimals: 18,
                referenceSpoke: aave.lendSpoke,
                reserveId0: priceReserve0,
                reserveId1: priceReserve1,
                description: "Avana TKA/TKB v3 custom unit"
            })
        );
        VaultToken customVt = new VaultToken(
            IVaultToken.Params({
                name: "Avana TKA/TKB Uniswap v3 Custom",
                symbol: "avTK-v3c",
                decimals: 18,
                marketId: CUSTOM_MARKET,
                hub: aave.hub,
                liquidationModule: address(module),
                authority: address(am)
            })
        );
        bytes4[] memory tokenSelectors = new bytes4[](2);
        tokenSelectors[0] = IVaultToken.mint.selector;
        tokenSelectors[1] = IVaultToken.addValidProxy.selector;
        am.setTargetFunctionRole(address(customVt), tokenSelectors, ADAPTER_ROLE);
        bytes4[] memory burn = new bytes4[](1);
        burn[0] = IVaultToken.burn.selector;
        am.setTargetFunctionRole(address(customVt), burn, BURN_ROLE);

        IAaveV4Hub hubView = IAaveV4Hub(aave.hub);
        bytes memory irData = abi.encode(InterestRateData(9000, 0, 400, 6000));
        vm.startPrank(aaveDao);
        uint256 assetId = IHubConfiguratorCalls(aave.hubConfigurator)
            .addAssetWithDecimals(aave.hub, address(customVt), 18, aave.treasurySpoke, 0, aave.irStrategy, irData);
        IHubConfiguratorCalls(aave.hubConfigurator)
            .addSpoke(
                aave.hub,
                aave.cdpSpoke,
                assetId,
                HubSpokeConfig(hubView.MAX_ALLOWED_SPOKE_CAP(), 0, hubView.MAX_RISK_PREMIUM_THRESHOLD(), true, false)
            );
        uint256 reserveId = ISpokeConfiguratorCalls(aave.spokeConfigurator)
            .addReserve(
                aave.cdpSpoke,
                aave.hub,
                assetId,
                address(customOracle),
                SpokeReserveConfig(0, false, false, false, false),
                SpokeDynamicReserveConfig(CF_BPS, _vtMaxBonus(), 0)
            );
        vm.stopPrank();

        IRiskModule.Market memory m = _market();
        m.vaultToken = address(customVt);
        m.lpOracle = address(customOracle);
        m.reserveId = reserveId;
        m.bandLower = CUSTOM_LOWER;
        m.bandUpper = CUSTOM_UPPER;
        m.kind = IRiskModule.MarketKind.CustomRange;
        rm.setMarket(CUSTOM_MARKET, m);
    }

    /// @dev 18-decimal USD value of one whole custom-market vault token at Aave's token prices.
    function _customUnitValue() internal view returns (uint256) {
        (uint256 u0, uint256 u1) = ILPOracle(rm.getMarket(CUSTOM_MARKET).lpOracle).getUnitAmounts();
        return _usd(u0, u1);
    }

    /// @dev `who` mints a position of `amount` of each token on [lower, upper] for the vault to take.
    function _mintRange(
        address who,
        uint256 amount,
        int24 lower,
        int24 upper
    ) internal returns (bytes32 key) {
        t0.mint(who, amount);
        t1.mint(who, amount);
        vm.startPrank(who);
        t0.approve(address(nfpm), amount);
        t1.approve(address(nfpm), amount);
        (uint256 id,,,) = nfpm.mint(
            INonfungiblePositionManager.MintParams({
                token0: address(t0),
                token1: address(t1),
                fee: _poolFee(),
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: amount,
                amount1Desired: amount,
                amount0Min: 0,
                amount1Min: 0,
                recipient: who,
                deadline: block.timestamp
            })
        );
        nfpm.setApprovalForAll(address(vault), true);
        vm.stopPrank();
        key = bytes32(id);
    }

    /// @dev What `_reservedDeficit` leaves for the checks.
    struct Reserved {
        IAvanaUmbrella umbrella;
        UmbrellaStakeToken token;
        IERC4626 shares;
        address collector;
        uint256 assetId;
        uint256 offset;
        uint256 stakedBefore;
        uint256 loss;
        uint256 amount;
    }

    /// @dev An Umbrella with a 100 escrowed offset and 10,000 staked; a liquidation that empties an account with a
    /// deficit (no settler set, so it stays on the Hub); then a third of the deficit beyond the escrow reserved, as the
    /// LiquidationModule does for a cover worth that much, and the settlement.
    function _reservedDeficit() internal returns (Reserved memory l) {
        l.collector = makeAddr("slash collector");
        l.assetId = _debtAssetId();
        l.offset = 100e18;
        UmbrellaDeployment.Stack memory stack;
        (stack, l.token, l.shares) = _deployUmbrella(l.collector, l.offset, 10_000e18);
        l.umbrella = IAvanaUmbrella(address(stack.umbrella));
        stack.umbrella.grantRole(stack.umbrella.DEFICIT_RESERVER_ROLE(), address(this));
        l.stakedBefore = l.shares.convertToAssets(l.token.totalAssets());

        (, address account) = _unhealthy(SIZE, 1500e18, 0.5e8);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);
        ILiquidationModule.LiquidationResult memory r = _liquidateAs(liquidator, account, 1e23);
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "the rest became a deficit");
        l.loss = owed - r.debtRepaid;
        assertGt(l.loss, l.offset, "the loss reaches past the escrow");

        uint256 ask = (l.loss - l.offset) / 3;
        l.amount = l.umbrella.reserveDeficit(aave.hub, l.assetId, aave.cdpSpoke, ask);
        assertEq(l.amount, ask, "reserved in full");
        l.umbrella.settle(aave.hub, l.assetId, aave.cdpSpoke);
    }

    function _deployUmbrella(
        address collector,
        uint256 offset,
        uint256 stake
    ) private returns (UmbrellaDeployment.Stack memory stack, UmbrellaStakeToken token, IERC4626 shares) {
        uint256 assetId = _debtAssetId();
        stack = UmbrellaDeployment.deploy(address(this), collector, address(0));
        address umbrella = address(stack.umbrella);
        shares = IERC4626(
            UmbrellaDeployment.deployTokenizationSpoke(
                stack.factory, aave.hub, address(debt), "Avana Umbrella supply", "avUmb", address(this)
            )
        );
        IAaveV4Hub hub = IAaveV4Hub(aave.hub);
        HubSpokeConfig memory config =
            HubSpokeConfig(hub.MAX_ALLOWED_SPOKE_CAP(), 0, hub.MAX_RISK_PREMIUM_THRESHOLD(), true, false);
        vm.startPrank(aaveDao);
        IHubConfiguratorCalls(aave.hubConfigurator).addSpoke(aave.hub, umbrella, assetId, config);
        IHubConfiguratorCalls(aave.hubConfigurator).addSpoke(aave.hub, address(shares), assetId, config);
        vm.stopPrank();
        _grantDeficitEliminator(umbrella);
        token = UmbrellaStakeToken(
            UmbrellaDeployment.enable(
                stack.umbrella,
                IUmbrellaConfigurationV4.SpokeCoverage(aave.hub, assetId, aave.cdpSpoke),
                address(shares),
                address(debtPrice),
                20 days,
                2 days
            )
        );
        assertEq(
            uint8(stack.umbrella.getStakeTokenData(address(token)).kind),
            uint8(IUmbrellaConfigurationV4.StakeKind.HubShares)
        );
        IRewardsStructs.RewardSetupConfig[] memory rewards = new IRewardsStructs.RewardSetupConfig[](1);
        rewards[0] = IRewardsStructs.RewardSetupConfig(address(debt), address(this), 1e12, block.timestamp + 365 days);
        stack.rewards.configureAssetWithRewards(address(token), stake, rewards);
        debt.mint(address(this), 1000e18 + offset);
        debt.approve(address(stack.rewards), 1000e18);
        debt.approve(umbrella, offset);
        stack.umbrella.fundDeficitOffset(aave.hub, assetId, offset);
        stack.umbrella.setDeficitOffset(aave.hub, assetId, aave.cdpSpoke, offset);
        stack.umbrella.grantRole(stack.umbrella.COVERAGE_MANAGER_ROLE(), collector);
        debt.mint(dave, stake);
        vm.startPrank(dave);
        debt.approve(address(shares), stake);
        uint256 minted = shares.deposit(stake, dave);
        shares.approve(address(token), minted);
        token.deposit(minted, dave);
        assertEq(token.maxWithdraw(dave), 0, "cooldown required");
        vm.stopPrank();
    }

    /// @notice Bug hunted: when a liquidation empties an account whose collateral is worth less than its debt, the
    /// recorded deficit differs from the debt the seizure could not repay. Aave records exactly that debt.
    function test_underwaterAccount_recordsTheExactDeficit() public {
        (bytes32 key, address account) = _unhealthy(SIZE, 1500e18, 0.5e8);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, account);

        (ILiquidationModule.LiquidationResult memory r,) = _checkedLiquidation(liquidator, account, 1e23);
        assertEq(spoke.getUserSuppliedAssets(vtReserveId, account), 0, "all collateral seized");
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "Aave moves the rest to the deficit");
        assertEq(vault.getPosition(key).credit, 0);
        assertApproxEqAbs(_deficit(), owed - r.debtRepaid, 1, "the deficit is exactly the unpaid debt");
        _assertModuleEmpty();
    }

    // ─── Helpers ───

    /// @dev Carol pledges `size` of each token, borrows `owed`, and both token prices fall to `price`.
    function _unhealthy(
        uint256 size,
        uint256 owed,
        uint256 price
    ) internal returns (bytes32 key, address account) {
        (key,) = _mintFull(carol, size);
        _pledge(carol, key);
        _borrow(carol, owed);
        _setPrices(price);
        account = adapter.accountOf(carol, MARKET);
        assertLt(_hf(account), 1e18, "liquidatable");
    }

    /// @dev Carol's $20,000 position with $15,000 of debt, at `price`.
    function _unhealthyBig(
        uint256 price
    ) internal returns (bytes32 key, address account) {
        return _unhealthy(BIG, 15_000e18, price);
    }

    function _setPrices(
        uint256 price
    ) internal {
        feed0.set(int256(price));
        feed1.set(int256(price));
    }

    function _hf(
        address account
    ) internal view returns (uint256) {
        return spoke.getUserAccountData(account).healthFactor;
    }

    function _liquidateAs(
        address who,
        address account,
        uint256 cover
    ) internal returns (ILiquidationModule.LiquidationResult memory r) {
        ILiquidationModule.LiquidationParams memory p = _params(account, cover);
        p.receiver = who;
        vm.prank(who);
        r = module.liquidate(p);
    }

    /// @dev Liquidates and checks every amount against Aave's state and prices: the debt and supply moved by exactly
    /// what the result says, the seizure is `repaid · bonus` at the bonus of the health factor before the call, the
    /// vault tokens seized were burned, the credit unwound left the market, the fee is Avana's share of that bonus, the
    /// payout is worth the seized units at the oracle, and nothing stays in the module.
    function _checkedLiquidation(
        address who,
        address account,
        uint256 cover
    ) internal returns (ILiquidationModule.LiquidationResult memory r, uint256 bonus) {
        Before memory b = _before(who, account);
        bonus = b.bonus;
        (uint256 r0, uint256 r1) = (t0.balanceOf(who), t1.balanceOf(who));
        r = _liquidateAs(who, account, cover);

        // The debt fell by the repayment plus whatever Aave moved to the deficit (only when it emptied the account).
        uint256 toDeficit = IAaveV4Hub(aave.hub).getSpokeDeficitRay(_debtAssetId(), aave.cdpSpoke) - b.deficit;
        assertApproxEqAbs(
            b.debt - spoke.getUserTotalDebt(debtReserveId, account), r.debtRepaid + toDeficit / 1e27, 1, "debt moved"
        );
        if (spoke.getUserSuppliedAssets(vtReserveId, account) != 0) {
            assertEq(toDeficit, 0, "no deficit while collateral is left");
        }
        assertEq(b.payer - debt.balanceOf(who), r.debtRepaid, "the liquidator paid only what Aave took");
        assertEq(b.supply - spoke.getUserSuppliedAssets(vtReserveId, account), r.seized, "supply moved by the seizure");
        assertEq(b.vtSupply - vt.totalSupply(), r.seized, "every seized unit burned");
        assertEq(b.totalCredit - vault.getMarket(MARKET).totalCredit, r.creditUnwound, "credit unwound");
        IAaveV4Oracle o = IAaveV4Oracle(spoke.ORACLE());
        uint256 pVt = o.getReservePrice(vtReserveId);
        uint256 pDebt = o.getReservePrice(debtReserveId);
        if (spoke.getUserSuppliedAssets(vtReserveId, account) != 0) {
            // Not capped by the collateral: Aave's bonus on the debt repaid, rounded down.
            assertApproxEqAbs(
                r.seized, Math.mulDiv(r.debtRepaid, pDebt * bonus, pVt * 10_000), 2, "seized = repaid x bonus"
            );
        } else {
            // Capped: all collateral, for no more debt than it is worth at the bonus.
            assertLe(r.debtRepaid, Math.mulDiv(r.seized, pVt * 10_000, pDebt * bonus, Math.Rounding.Ceil) + 1);
        }
        assertEq(r.feeUnits, LiquidationMath.feeUnits(r.seized, bonus, 2000), "Avana's share of Aave's bonus");
        assertEq(t0.balanceOf(who) - r0, r.amount0);
        assertEq(t1.balanceOf(who) - r1, r.amount1);
        if (spoke.getUserSuppliedAssets(vtReserveId, account) != 0) {
            // An account Aave did not empty loses at most the units seized, exactly (security review S-01).
            assertLe(r.creditUnwound, r.seized, "never more credit than seized");
            // Worth at the module's own unit value: Aave's vault-token price is that value cut to 8 decimals, so Aave
            // seizes up to 1e-8 more units than the debt's worth, and those units are the borrower's to give.
            uint256 paid = _usd(r.amount0 + r.fee0, r.amount1 + r.fee1);
            uint256 worth = Math.mulDiv(r.seized, _unitValue(), 1e18);
            assertLe(paid, worth + 1e6, "never more than the seized units are worth");
            assertApproxEqRel(paid, worth, 1e9, "the liquidity worth the seized units");
        }
        _assertModuleEmpty();
        _assertCustody(account);
    }

    function _before(
        address who,
        address account
    ) internal view returns (Before memory b) {
        b.hf = _hf(account);
        b.bonus = spoke.getLiquidationBonus(vtReserveId, account, b.hf);
        b.supply = spoke.getUserSuppliedAssets(vtReserveId, account);
        b.debt = spoke.getUserTotalDebt(debtReserveId, account);
        b.vtSupply = vt.totalSupply();
        b.totalCredit = vault.getMarket(MARKET).totalCredit;
        b.payer = debt.balanceOf(who);
        b.deficit = IAaveV4Hub(aave.hub).getSpokeDeficitRay(_debtAssetId(), aave.cdpSpoke);
    }

    /// @dev Every record of the account matches its NFT, and its supply is backed by its credit.
    function _assertCustody(
        address account
    ) internal view {
        bytes32[] memory keys = vault.positionsOf(account);
        for (uint256 i; i < keys.length; ++i) {
            assertEq(
                INfpmPositions(address(nfpm)).positions(uint256(keys[i])).liquidity,
                vault.getPosition(keys[i]).liquidity,
                "NFT liquidity = record"
            );
        }
        assertLe(spoke.getUserSuppliedAssets(vtReserveId, account), vault.accountCredit(account, MARKET));
    }

    function _assertModuleEmpty() internal view {
        assertEq(t0.balanceOf(address(module)), 0, "module token0");
        assertEq(t1.balanceOf(address(module)), 0, "module token1");
        assertEq(debt.balanceOf(address(module)), 0, "module debt");
        assertEq(vt.balanceOf(address(module)), 0, "module vault token");
        assertEq(debt.allowance(address(module), aave.cdpSpoke), 0, "module allowance");
    }

    /// @dev 18-decimal USD value of pool-token amounts at Aave's prices.
    function _usd(
        uint256 a0,
        uint256 a1
    ) internal view returns (uint256) {
        IAaveV4Oracle o = IAaveV4Oracle(IAaveV4Spoke(aave.lendSpoke).ORACLE());
        return LiquidationMath.value(a0, a1, o.getReservePrice(priceReserve0), o.getReservePrice(priceReserve1), 18, 18);
    }

    /// @dev 18-decimal USD value of one whole vault token at Aave's token prices, as the module computes it.
    function _unitValue() internal view returns (uint256) {
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        return _usd(u0, u1);
    }

    function _debtAssetId() internal view returns (uint256) {
        return spoke.getReserve(debtReserveId).assetId;
    }

    /// @dev `ceil(deficitRay / RAY)` of the CDP Spoke in the debt asset.
    function _deficit() internal view returns (uint256) {
        return Math.ceilDiv(IAaveV4Hub(aave.hub).getSpokeDeficitRay(_debtAssetId(), aave.cdpSpoke), RAY);
    }
}
