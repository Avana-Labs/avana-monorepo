// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaUmbrella} from "../../src/umbrella/interfaces/IAvanaUmbrella.sol";
import {IUmbrellaBase} from "../../src/umbrella/interfaces/IUmbrellaBase.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {MockTokenizationSpoke} from "./utils/mocks/MockTokenizationSpoke.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";

/// @notice What Avana changed in the forked Umbrella: the escrowed offset, settlement in the slashing call for stakes of
/// the hub asset and of its `TokenizationSpoke` shares, the permissionless `settle`, offsets that survive
/// reconfiguration, and `COVERAGE_NOTICE` before stakers' exposure grows.
contract AvanaUmbrellaSettlementTest is UmbrellaSpokeBaseTest {
    MockTokenizationSpoke internal tokenized;
    UmbrellaStakeToken internal assetStake;
    UmbrellaStakeToken internal shareStake;

    function setUp() public override {
        super.setUp();
        tokenized = new MockTokenizationSpoke(hub, ASSET_6_DECIMALS, address(underlying6Decimals));
        hub.setSpokeListed(ASSET_6_DECIMALS, address(tokenized), true);
        assetStake = UmbrellaStakeToken(_createStakeToken(address(underlying6Decimals), "asset"));
        shareStake = UmbrellaStakeToken(_createStakeToken(address(tokenized), "shares"));
    }

    // ─── Stake kinds ───

    function test_stakeKindsAreClassifiedAtConfiguration() public {
        _cover(address(assetStake), 0);
        assertEq(
            uint8(umbrella.getStakeTokenData(address(assetStake)).kind),
            uint8(IUmbrellaConfigurationV4.StakeKind.Underlying)
        );

        _cover(address(shareStake), 0);
        assertEq(
            uint8(umbrella.getStakeTokenData(address(shareStake)).kind),
            uint8(IUmbrellaConfigurationV4.StakeKind.HubShares)
        );

        _cover(address(stakeWith6Decimals), 0);
        assertEq(
            uint8(umbrella.getStakeTokenData(address(stakeWith6Decimals)).kind),
            uint8(IUmbrellaConfigurationV4.StakeKind.Priced)
        );
    }

    // ─── Settlement in the slashing call ───

    function test_slashOfHubAssetStakeSettlesInTheSameCall() public {
        _cover(address(assetStake), 0);
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);

        uint256 covered = umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);

        assertEq(covered, 1000 * 1e6);
        assertEq(assetStake.totalAssets(), 9000 * 1e6);
        assertEq(umbrella.getPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA), 0, "nothing left pending");
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0, "deficit eliminated");
        assertEq(underlying6Decimals.balanceOf(collector), 0, "no fee configured");
    }

    /// @notice Bug hunted: slashed funds whose Hub shares are worth nothing are counted as settling the deficit. The
    /// stake is still slashed and its funds stay in the Hub for the Umbrella; the deficit stays pending in full.
    function test_slashWhoseSharesAreWorthNothingLeavesTheDeficitPending() public {
        _cover(address(assetStake), 0);
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        vm.mockCall(address(hub), abi.encodeWithSelector(hub.previewRemoveByShares.selector), abi.encode(uint256(0)));

        uint256 slashed = umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.clearMockedCalls();

        assertEq(slashed, 1000 * 1e6, "slashed for the whole deficit");
        assertEq(assetStake.totalAssets(), 9000 * 1e6, "stake slashed");
        assertEq(umbrella.getPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6, "all pending");
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 1000 * 1e6, "deficit not eliminated");
    }

    function test_slashFeeGoesToTheSlashedFundsRecipient() public {
        _cover(address(assetStake), 1000); // 10%
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);

        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);

        assertEq(assetStake.totalAssets(), 8900 * 1e6);
        assertEq(underlying6Decimals.balanceOf(collector), 100 * 1e6);
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0);
    }

    function test_slashOfSupplySharesRedeemsAndSettlesInTheSameCall() public {
        _cover(address(shareStake), 0);
        _stakeShares(10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);

        uint256 covered = umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);

        assertEq(covered, 1000 * 1e6);
        assertEq(umbrella.getPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA), 0);
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0);
        assertApproxEqAbs(tokenized.convertToAssets(shareStake.totalAssets()), 9000 * 1e6, 2);
    }

    function test_slashOfSupplySharesWithAppreciatedSharesTakesFewerShares() public {
        _cover(address(shareStake), 0);
        _stakeShares(10_000 * 1e6);
        hub.accrueInterest(ASSET_6_DECIMALS, hub.getAssetLiquidity(ASSET_6_DECIMALS) / 10);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        uint256 sharesBefore = shareStake.totalAssets();

        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);

        assertLt(sharesBefore - shareStake.totalAssets(), 1000 * 1e6, "each share is worth more than one unit");
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0);
    }

    function test_unredeemableSharesGoToTheRecipientAndStayPending() public {
        _cover(address(shareStake), 0);
        _stakeShares(10_000 * 1e6);
        tokenized.setFrozen(true);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);

        vm.expectEmit(address(umbrella));
        emit IAvanaUmbrella.SlashedSharesForwarded(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);

        assertEq(tokenized.balanceOf(collector), 1000 * 1e6);
        assertEq(umbrella.getPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6);
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 1000 * 1e6);
    }

    // ─── settle ───

    function test_settleTakesTheOffsetFromEscrowThenSlashesTheRest() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 300 * 1e6);
        vm.prank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 300 * 1e6);
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);

        vm.prank(someone);
        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);

        assertEq(s.offsetCovered, 300 * 1e6, "Avana's first loss");
        assertEq(s.slashed, 700 * 1e6, "stakers only above the offset");
        assertEq(s.pendingCovered, 700 * 1e6);
        assertEq(assetStake.totalAssets(), 9300 * 1e6);
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0);
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 0);
        assertEq(umbrella.getEscrowAssets(address(hub), ASSET_6_DECIMALS), 0);
    }

    function test_settleWithoutWorkReturnsZeros() public {
        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered + s.slashed + s.pendingCovered, 0, "uncovered Spoke");

        _cover(address(assetStake), 0);
        s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered + s.slashed + s.pendingCovered, 0, "no deficit");

        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered + s.slashed + s.pendingCovered, 0, "no stake to slash");
    }

    function test_coverDeficitOffsetFromEscrowIsPermissionless() public {
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        _cover(address(assetStake), 0); // the existing deficit becomes the offset
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);

        vm.prank(someone);
        uint256 covered =
            umbrella.coverDeficitOffsetFromEscrow(address(hub), ASSET_6_DECIMALS, spokeA, type(uint256).max);

        assertEq(covered, 1000 * 1e6);
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0);
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 0);
        assertEq(umbrella.getEscrowShares(address(hub), ASSET_6_DECIMALS), 0);
    }

    function test_escrowNeverCoversARemovedSpokesOffset() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.removeCoveredSpokes(_coverages(address(hub), ASSET_6_DECIMALS, spokeA));
        vm.stopPrank();
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 500 * 1e6);

        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered + s.slashed + s.pendingCovered, 0, "removed Spoke");
        vm.expectRevert(IUmbrellaBase.ZeroDeficitToCover.selector);
        umbrella.coverDeficitOffsetFromEscrow(address(hub), ASSET_6_DECIMALS, spokeA, type(uint256).max);

        assertEq(umbrella.getEscrowAssets(address(hub), ASSET_6_DECIMALS), 1000 * 1e6, "escrow kept");
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 500 * 1e6);
    }

    // ─── Escrow ───

    function test_offsetIncreaseMustFitTheEscrow() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 500 * 1e6);

        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetExceedsEscrow.selector, 501 * 1e6, 500 * 1e6));
        vm.prank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 501 * 1e6);

        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeB);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 300 * 1e6);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetExceedsEscrow.selector, 501 * 1e6, 500 * 1e6));
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeB, 201 * 1e6);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeB, 200 * 1e6);
        vm.stopPrank();
    }

    function test_escrowWithdrawalWaitsAndKeepsOffsetsFunded() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        address treasury = vm.addr(0x9000);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 600 * 1e6);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 500 * 1e6, treasury);

        uint256 readyAt = block.timestamp + umbrella.COVERAGE_NOTICE();
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.NoticeNotElapsed.selector, readyAt));
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);

        vm.warp(readyAt);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetExceedsEscrow.selector, 600 * 1e6, 500 * 1e6));
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);

        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 400 * 1e6, treasury);
        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        vm.stopPrank();

        assertEq(underlying6Decimals.balanceOf(treasury), 400 * 1e6);
        assertEq(umbrella.getEscrowAssets(address(hub), ASSET_6_DECIMALS), 600 * 1e6);
    }

    function test_escrowWithdrawalBlockedWhileTheOffsetOwesADeficit() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 100 * 1e6);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 100 * 1e6, defaultAdmin);
        vm.stopPrank();
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 50 * 1e6);
        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());

        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetDeficitOutstanding.selector, spokeA, 50 * 1e6));
        vm.prank(defaultAdmin);
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);

        umbrella.coverDeficitOffsetFromEscrow(address(hub), ASSET_6_DECIMALS, spokeA, type(uint256).max);
        vm.prank(defaultAdmin);
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
    }

    function test_strandedFundsNeverIncludeTheEscrow() public {
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InsufficientFunds.selector, 1, 0));
        vm.prank(defaultAdmin);
        umbrella.withdrawStrandedFunds(address(hub), ASSET_6_DECIMALS, 1);
    }

    // ─── Offsets survive reconfiguration (the draft resets them) ───

    function test_fundedOffsetSurvivesStakeTokenReplacement() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.removeSlashingConfigs(_removalPairs(address(hub), ASSET_6_DECIMALS, address(assetStake)));
        vm.stopPrank();
        _updateSlashingConfigs(_slashingConfigs(address(hub), ASSET_6_DECIMALS, address(shareStake), 0));

        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 500 * 1e6);
        (bool slashable,) = umbrella.isSpokeSlashable(address(hub), ASSET_6_DECIMALS, spokeA);
        assertFalse(slashable, "Avana's first loss still comes first");
    }

    function test_fundedOffsetSurvivesRecover() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.removeCoveredSpokes(_coverages(address(hub), ASSET_6_DECIMALS, spokeA));
        umbrella.addCoveredSpokes(_coverages(address(hub), ASSET_6_DECIMALS, spokeA));
        vm.stopPrank();
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6);
    }

    function test_recoverStillExcludesAnOldDeficitAboveTheOffset() public {
        _cover(address(assetStake), 0);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 700 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.removeCoveredSpokes(_coverages(address(hub), ASSET_6_DECIMALS, spokeA));
        umbrella.addCoveredSpokes(_coverages(address(hub), ASSET_6_DECIMALS, spokeA));
        vm.stopPrank();
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 700 * 1e6);
    }

    // ─── COVERAGE_NOTICE ───

    function test_newSpokeIsNotSlashableUntilTheNoticeEnds() public {
        _cover(address(assetStake), 0);
        _fillStake(address(assetStake), 10_000 * 1e6);
        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeB);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeB, 1000 * 1e6);

        (bool slashable,) = umbrella.isSpokeSlashable(address(hub), ASSET_6_DECIMALS, spokeB);
        assertFalse(slashable, "stakers get notice to leave");
        vm.expectRevert(abi.encodeWithSignature("CannotSlash()"));
        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeB);

        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());
        (slashable,) = umbrella.isSpokeSlashable(address(hub), ASSET_6_DECIMALS, spokeB);
        assertTrue(slashable);
    }

    function test_spokeCoveredBeforeAnyStakeNeedsNoNotice() public {
        _cover(address(assetStake), 0);
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        (bool slashable,) = umbrella.isSpokeSlashable(address(hub), ASSET_6_DECIMALS, spokeA);
        assertTrue(slashable);
    }

    function test_offsetReductionWaitsForTheNoticeAndCanBeCancelled() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 400 * 1e6);
        vm.stopPrank();
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6, "not yet");

        IAvanaUmbrella.OffsetReduction memory r = umbrella.getOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.NoticeNotElapsed.selector, uint256(r.readyAt)));
        umbrella.executeDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);

        vm.prank(defaultAdmin);
        umbrella.cancelDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.NothingScheduled.selector));
        umbrella.executeDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
    }

    /// @notice Bug hunted: an offset schedule that was never made (or a zero amount, or no recipient) passes its guard,
    /// so a manager executes a withdrawal of a stale or empty record, or the escrow counts a funding of nothing.
    function test_offsetSchedules_refuseWhatWasNeverScheduledAndZeroAmounts() public {
        _cover(address(assetStake), 0);
        address treasury = vm.addr(0x9000);
        vm.startPrank(defaultAdmin);
        vm.expectRevert(IAvanaUmbrella.NothingScheduled.selector);
        umbrella.cancelDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.expectRevert(IAvanaUmbrella.NothingScheduled.selector);
        umbrella.cancelOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        vm.expectRevert(IAvanaUmbrella.NothingScheduled.selector);
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        vm.expectRevert(IAvanaUmbrella.ZeroAmount.selector);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 0, treasury);
        vm.expectRevert(IAvanaUmbrella.ZeroAmount.selector);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 1, address(0));
        vm.stopPrank();
        vm.expectRevert(IAvanaUmbrella.ZeroAmount.selector);
        umbrella.fundDeficitOffset(address(hub), ASSET_6_DECIMALS, 0);
    }

    /// @notice Bug hunted: a cancelled escrow withdrawal can still be executed once its notice would have ended.
    function test_cancelledEscrowWithdrawalCannotBeExecuted() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        address treasury = vm.addr(0x9000);
        vm.startPrank(defaultAdmin);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 500 * 1e6, treasury);
        umbrella.cancelOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());
        vm.expectRevert(IAvanaUmbrella.NothingScheduled.selector);
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        // The whole escrow still backs an offset.
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        vm.stopPrank();
        assertEq(umbrella.getDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA), 1000 * 1e6);
    }

    function test_reductionNeverFallsBelowTheOpenDeficit() public {
        _cover(address(assetStake), 0);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 1000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 0);
        vm.stopPrank();
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 250 * 1e6); // a loss during the notice

        vm.warp(block.timestamp + umbrella.COVERAGE_NOTICE());
        uint256 applied = umbrella.executeDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(applied, 250 * 1e6, "the offset still owes the loss it promised");
    }

    // ─── Price of supply-share stakes ───

    function test_latestUnderlyingAnswerPricesSupplyShares() public {
        _cover(address(shareStake), 0);
        _stakeShares(1000 * 1e6);
        assertEq(umbrella.latestUnderlyingAnswer(address(shareStake)), int256(ORACLE_PRICE));
        hub.accrueInterest(ASSET_6_DECIMALS, hub.getAssetLiquidity(ASSET_6_DECIMALS) / 10);
        assertGt(umbrella.latestUnderlyingAnswer(address(shareStake)), int256(ORACLE_PRICE));
    }

    // ─── Helpers ───

    function _cover(
        address stake,
        uint256 fee
    ) internal {
        IUmbrellaConfigurationV4.SlashingConfig[] memory existing =
            umbrella.getAssetSlashingConfigs(address(hub), ASSET_6_DECIMALS);
        if (existing.length != 0) {
            vm.prank(defaultAdmin);
            umbrella.removeSlashingConfigs(_removalPairs(address(hub), ASSET_6_DECIMALS, existing[0].umbrellaStake));
        }
        _updateSlashingConfigs(_slashingConfigs(address(hub), ASSET_6_DECIMALS, stake, fee));
        if (!umbrella.isSpokeCovered(address(hub), ASSET_6_DECIMALS, spokeA)) {
            _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeA);
        }
    }

    /// @dev Supplies `amount` through the tokenization Spoke and stakes the shares.
    function _stakeShares(
        uint256 amount
    ) internal {
        _setUpRewardsController(address(shareStake));
        underlying6Decimals.mint(user, amount);
        vm.startPrank(user);
        underlying6Decimals.approve(address(tokenized), amount);
        uint256 shares = tokenized.deposit(amount, user);
        IERC20(address(tokenized)).approve(address(shareStake), shares);
        shareStake.deposit(shares, user);
        vm.stopPrank();
    }
}
