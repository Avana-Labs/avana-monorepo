// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaUmbrella} from "../../src/umbrella/interfaces/IAvanaUmbrella.sol";
import {IUmbrellaConfigurationBase} from "../../src/umbrella/interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {AvanaUmbrellaLogic} from "../../src/umbrella/libraries/AvanaUmbrellaLogic.sol";
import {MockERC20_18_Decimals} from "./utils/mocks/MockERC20_18_Decimals.sol";
import {MockHub} from "./utils/mocks/MockHub.sol";
import {MockOracleWithDecimals} from "./utils/mocks/MockOracleWithDecimals.sol";
import {MockSpoke} from "./utils/mocks/MockSpoke.sol";
import {MockTokenizationSpoke} from "./utils/mocks/MockTokenizationSpoke.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Test} from "forge-std/Test.sol";

/// @dev Calls the linked library as the Umbrella does: `address(this)` is the Umbrella the library reads its deficit
/// views from, so this caller also answers those views from values a test sets.
contract AvanaUmbrellaLogicCaller {
    address[] internal _coveredSpokes;
    mapping(address spoke => uint256) internal _pending;
    mapping(address spoke => uint256) internal _offset;
    uint256 internal _escrowAssets;
    uint256 internal _totalOffset;

    function setCoveredSpoke(
        address spoke,
        uint256 pending,
        uint256 offset
    ) external {
        _coveredSpokes.push(spoke);
        (_pending[spoke], _offset[spoke]) = (pending, offset);
    }

    function setEscrow(
        uint256 escrowAssets,
        uint256 totalOffset
    ) external {
        (_escrowAssets, _totalOffset) = (escrowAssets, totalOffset);
    }

    function getCoveredSpokes(
        address,
        uint256
    ) external view returns (address[] memory) {
        return _coveredSpokes;
    }

    function getPendingDeficit(
        address,
        uint256,
        address spoke
    ) external view returns (uint256) {
        return _pending[spoke];
    }

    function getDeficitOffset(
        address,
        uint256,
        address spoke
    ) external view returns (uint256) {
        return _offset[spoke];
    }

    function getEscrowAssets(
        address,
        uint256
    ) external view returns (uint256) {
        return _escrowAssets;
    }

    function getTotalDeficitOffset(
        address,
        uint256
    ) external view returns (uint256) {
        return _totalOffset;
    }

    function amountToSlash(
        address hub,
        uint256 assetId,
        address spoke,
        IUmbrellaConfigurationBase.SlashingConfig memory config,
        IUmbrellaConfigurationV4.StakeKind kind,
        uint256 newDeficit
    ) external view returns (uint256, uint256) {
        return AvanaUmbrellaLogic.amountToSlash(hub, assetId, spoke, config, kind, newDeficit);
    }

    function slash(
        address hub,
        uint256 assetId,
        address spoke,
        IUmbrellaConfigurationBase.SlashingConfig memory config,
        IUmbrellaConfigurationV4.StakeKind kind,
        uint256 newDeficit,
        address destination,
        bool quiet
    ) external returns (bool, uint256, uint256, uint256) {
        return AvanaUmbrellaLogic.slash(hub, assetId, spoke, config, kind, newDeficit, destination, quiet);
    }

    function withdrawStranded(
        address hub,
        uint256 assetId,
        uint256 escrowShares,
        uint256 amount,
        address recipient
    ) external returns (uint256) {
        return AvanaUmbrellaLogic.withdrawStranded(hub, assetId, escrowShares, amount, recipient);
    }

    function eliminateMinted(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 minted,
        uint256 pending
    ) external returns (bool, uint256) {
        return AvanaUmbrellaLogic.eliminateMinted(hub, assetId, spoke, minted, pending);
    }

    function checkOffsetWithdrawal(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external view {
        AvanaUmbrellaLogic.checkOffsetWithdrawal(hub, assetId, amount);
    }

    function openDeficit(
        address hub,
        uint256 assetId,
        address spoke
    ) external view returns (uint256) {
        return AvanaUmbrellaLogic.openDeficit(hub, assetId, spoke);
    }

    function addSlashedFunds(
        address hub,
        uint256 assetId,
        IUmbrellaConfigurationV4.StakeKind kind,
        address umbrellaStake,
        uint256 received,
        uint256 covered,
        address recipient
    ) external returns (uint256, bool) {
        return AvanaUmbrellaLogic.addSlashedFunds(hub, assetId, kind, umbrellaStake, received, covered, recipient);
    }
}

/// @dev A stake token as the slashing path uses it: `asset()` and `slash`, which pays at most `cap` of the asset it
/// holds, or reverts when `broken`.
contract SlashableStake {
    error SlashFailed();

    address public immutable asset;
    uint256 public cap = type(uint256).max;
    bool public broken;

    constructor(
        address asset_
    ) {
        asset = asset_;
    }

    function setCap(
        uint256 cap_
    ) external {
        cap = cap_;
    }

    function setBroken(
        bool broken_
    ) external {
        broken = broken_;
    }

    function slash(
        address destination,
        uint256 amount
    ) external returns (uint256 paid) {
        if (broken) revert SlashFailed();
        paid = amount < cap ? amount : cap;
        IERC20(asset).transfer(destination, paid);
    }
}

/// @notice The Umbrella's slashing amounts and Hub fund movements on the library itself: every refusal, and each side
/// of every cap.
contract AvanaUmbrellaLogicUnitTest is Test {
    uint256 internal constant ASSET_ID = 7;
    IUmbrellaConfigurationV4.StakeKind internal constant PRICED = IUmbrellaConfigurationV4.StakeKind.Priced;
    IUmbrellaConfigurationV4.StakeKind internal constant UNDERLYING = IUmbrellaConfigurationV4.StakeKind.Underlying;
    IUmbrellaConfigurationV4.StakeKind internal constant HUB_SHARES = IUmbrellaConfigurationV4.StakeKind.HubShares;

    AvanaUmbrellaLogicCaller internal caller;
    MockHub internal hub;
    MockSpoke internal spoke;
    MockERC20_18_Decimals internal underlying;
    MockOracleWithDecimals internal oracle;
    SlashableStake internal stake;
    address internal recipient = makeAddr("recipient");
    address internal supplier = makeAddr("supplier");

    function setUp() public {
        caller = new AvanaUmbrellaLogicCaller();
        hub = new MockHub();
        spoke = new MockSpoke(1e8, 8);
        underlying = new MockERC20_18_Decimals("Underlying", "UND");
        oracle = new MockOracleWithDecimals(2e8, 8);
        stake = new SlashableStake(address(underlying));
        hub.listAsset(ASSET_ID, address(underlying), 18);
        spoke.listReserve(address(hub), ASSET_ID);
        // Other suppliers' liquidity, which a deficit is carved out of.
        underlying.mint(address(hub), 1_000_000);
        hub.seedSpokeShares(ASSET_ID, supplier, 1_000_000);
        underlying.mint(address(stake), 1_000_000);
    }

    function _config(
        uint256 fee
    ) internal view returns (IUmbrellaConfigurationBase.SlashingConfig memory) {
        return IUmbrellaConfigurationBase.SlashingConfig({
            umbrellaStake: address(stake), umbrellaStakeUnderlyingOracle: address(oracle), liquidationFee: fee
        });
    }

    /// @dev Gives the caller `shares` of the hub asset's supply, at one asset per share.
    function _seedCaller(
        uint256 shares
    ) internal {
        underlying.mint(address(hub), shares);
        hub.seedSpokeShares(ASSET_ID, address(caller), shares);
    }

    // ------------------------------------------------------------------------------------------------ amountToSlash

    /// @notice A priced stake is slashed for the deficit and fee converted at the two oracle prices.
    function test_amountToSlash_pricedStakeUsesBothOracles() public view {
        (uint256 amount, uint256 fee) =
            caller.amountToSlash(address(hub), ASSET_ID, address(spoke), _config(1000), PRICED, 100);
        assertEq(fee, 10);
        // (1e8 · 110) / 2e8
        assertEq(amount, 55);
    }

    /// @notice A stake oracle answering zero or below must stop the slash, not divide by it or wrap to a huge price.
    function test_amountToSlash_refusesANonPositiveStakePrice() public {
        oracle.setPrice(0);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidOraclePrice.selector);
        caller.amountToSlash(address(hub), ASSET_ID, address(spoke), _config(0), PRICED, 100);

        oracle.setPrice(-1);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidOraclePrice.selector);
        caller.amountToSlash(address(hub), ASSET_ID, address(spoke), _config(0), PRICED, 100);
    }

    /// @notice A stake of the hub asset, or of its tokenized shares, is valued without the oracle.
    function test_amountToSlash_underlyingAndHubSharesIgnoreTheOracle() public {
        oracle.setPrice(0);
        (uint256 amount, uint256 fee) =
            caller.amountToSlash(address(hub), ASSET_ID, address(spoke), _config(500), UNDERLYING, 200);
        assertEq(fee, 10);
        assertEq(amount, 210);

        MockTokenizationSpoke shares = new MockTokenizationSpoke(hub, ASSET_ID, address(underlying));
        SlashableStake sharesStake = new SlashableStake(address(shares));
        IUmbrellaConfigurationBase.SlashingConfig memory c = _config(500);
        c.umbrellaStake = address(sharesStake);
        // Shares are worth more than one asset each once the supply has grown, so fewer shares than assets are asked.
        hub.accrueInterest(ASSET_ID, 1_000_000);
        (amount, fee) = caller.amountToSlash(address(hub), ASSET_ID, address(spoke), c, HUB_SHARES, 200);
        assertEq(fee, 10);
        uint256 payment = hub.previewAddByShares(ASSET_ID, hub.previewRemoveByAssets(ASSET_ID, 200));
        assertEq(amount, hub.previewRemoveByAssets(ASSET_ID, payment + 10));
        assertLt(amount, 210);
        assertGe(hub.previewRemoveByShares(ASSET_ID, amount), 210);
    }

    // -------------------------------------------------------------------------------------------------------- slash

    /// @notice No deficit means no call to the stake token at all.
    function test_slash_nothingToSlashReturnsFalse() public {
        stake.setBroken(true);
        (bool slashed, uint256 received, uint256 covered, uint256 fee) =
            caller.slash(address(hub), ASSET_ID, address(spoke), _config(0), UNDERLYING, 0, recipient, false);
        assertFalse(slashed);
        assertEq(received + covered + fee, 0);
        assertEq(underlying.balanceOf(recipient), 0);
    }

    /// @notice A stake that pays in full covers the whole deficit and the whole fee.
    function test_slash_fullPaymentCoversTheDeficit() public {
        (bool slashed, uint256 received, uint256 covered, uint256 fee) =
            caller.slash(address(hub), ASSET_ID, address(spoke), _config(1000), UNDERLYING, 100, recipient, false);
        assertTrue(slashed);
        assertEq(received, 110);
        assertEq(covered, 100);
        assertEq(fee, 10);
        assertEq(underlying.balanceOf(recipient), 110);
    }

    /// @notice A stake that pays half must not be credited the whole deficit: deficit and fee shrink in proportion.
    function test_slash_partialPaymentCoversInProportion() public {
        stake.setCap(55);
        (bool slashed, uint256 received, uint256 covered, uint256 fee) =
            caller.slash(address(hub), ASSET_ID, address(spoke), _config(1000), UNDERLYING, 100, recipient, true);
        assertTrue(slashed);
        assertEq(received, 55);
        assertEq(covered, 50);
        assertEq(fee, 5);
    }

    /// @notice A reverting stake token is skipped when quiet and stops the call otherwise.
    function test_slash_revertingStakeIsSkippedOnlyWhenQuiet() public {
        stake.setBroken(true);
        (bool slashed, uint256 received, uint256 covered, uint256 fee) =
            caller.slash(address(hub), ASSET_ID, address(spoke), _config(1000), UNDERLYING, 100, recipient, true);
        assertFalse(slashed);
        assertEq(received + covered + fee, 0);

        vm.expectRevert(SlashableStake.SlashFailed.selector);
        caller.slash(address(hub), ASSET_ID, address(spoke), _config(1000), UNDERLYING, 100, recipient, false);
    }

    // --------------------------------------------------------------------------------------------- withdrawStranded

    /// @notice Only supply above the escrow can leave: one unit more than that is refused, exactly that much is paid.
    function test_withdrawStranded_refusesAboveTheSupplyThatIsNotEscrow() public {
        _seedCaller(1000);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InsufficientFunds.selector, 401, 400));
        caller.withdrawStranded(address(hub), ASSET_ID, 600, 401, recipient);

        uint256 shares = caller.withdrawStranded(address(hub), ASSET_ID, 600, 400, recipient);
        assertEq(shares, 400);
        assertEq(underlying.balanceOf(recipient), 400);
        assertEq(hub.getSpokeAddedShares(ASSET_ID, address(caller)), 600);
    }

    /// @notice With every share in escrow nothing is stranded, whatever amount is asked.
    function test_withdrawStranded_refusesWhenAllSupplyIsEscrow() public {
        _seedCaller(1000);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InsufficientFunds.selector, 1, 0));
        caller.withdrawStranded(address(hub), ASSET_ID, 1000, 1, recipient);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InsufficientFunds.selector, 1, 0));
        caller.withdrawStranded(address(hub), ASSET_ID, 5000, 1, recipient);
    }

    // ---------------------------------------------------------------------------------------------- eliminateMinted

    /// @notice The elimination is capped by the pending deficit, so minted shares never cover more than was slashed for.
    function test_eliminateMinted_capsAtThePendingDeficit() public {
        _seedCaller(1000);
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 50);
        (bool eliminated, uint256 covered) = caller.eliminateMinted(address(hub), ASSET_ID, address(spoke), 100, 30);
        assertTrue(eliminated);
        assertEq(covered, 30);
        assertEq(hub.getSpokeDeficit(ASSET_ID, address(spoke)), 20);
        assertEq(hub.getSpokeAddedShares(ASSET_ID, address(caller)), 970);
    }

    /// @notice The elimination is capped by what the minted shares are worth.
    function test_eliminateMinted_capsAtTheMintedShares() public {
        _seedCaller(1000);
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 50);
        (bool eliminated, uint256 covered) = caller.eliminateMinted(address(hub), ASSET_ID, address(spoke), 20, 30);
        assertTrue(eliminated);
        assertEq(covered, 20);
        assertEq(hub.getSpokeDeficit(ASSET_ID, address(spoke)), 30);
    }

    /// @notice Nothing pending or nothing minted leaves the Hub untouched instead of reverting in `eliminateDeficit`.
    function test_eliminateMinted_nothingToEliminateReturnsFalse() public {
        _seedCaller(1000);
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 50);
        (bool eliminated, uint256 covered) = caller.eliminateMinted(address(hub), ASSET_ID, address(spoke), 100, 0);
        assertFalse(eliminated);
        assertEq(covered, 0);
        (eliminated, covered) = caller.eliminateMinted(address(hub), ASSET_ID, address(spoke), 0, 30);
        assertFalse(eliminated);
        assertEq(covered, 0);
        assertEq(hub.getSpokeDeficit(ASSET_ID, address(spoke)), 50);
        assertEq(hub.getSpokeAddedShares(ASSET_ID, address(caller)), 1000);
    }

    // ---------------------------------------------------------------------------------------- checkOffsetWithdrawal

    /// @notice Escrow cannot leave while a covered Spoke is still owed its offset: the owed part is the smaller of the
    /// offset and the deficit that is not pending.
    function test_checkOffsetWithdrawal_refusesWhileASpokeIsOwedItsOffset() public {
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 100);
        caller.setEscrow(1000, 50);
        // open deficit 100 − 40 = 60, offset 50: the whole offset is owed.
        caller.setCoveredSpoke(address(spoke), 40, 50);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetDeficitOutstanding.selector, address(spoke), 50));
        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 1);
    }

    function test_checkOffsetWithdrawal_owedIsCappedByTheOpenDeficit() public {
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 100);
        caller.setEscrow(1000, 80);
        // open deficit 60, offset 80: only 60 is owed.
        caller.setCoveredSpoke(address(spoke), 40, 80);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetDeficitOutstanding.selector, address(spoke), 60));
        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 1);
    }

    /// @notice A deficit that is wholly pending (already slashed for) owes the offset nothing.
    function test_checkOffsetWithdrawal_pendingDeficitOwesNothing() public {
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 100);
        caller.setEscrow(1000, 50);
        caller.setCoveredSpoke(address(spoke), 150, 50);
        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 950);
    }

    /// @notice The withdrawal must fit the escrow, and the offsets left must fit the escrow left.
    function test_checkOffsetWithdrawal_refusesAboveEscrowAndBelowOffsets() public {
        caller.setCoveredSpoke(address(spoke), 0, 60);
        caller.setEscrow(100, 60);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InsufficientFunds.selector, 101, 100));
        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 101);

        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.OffsetExceedsEscrow.selector, 60, 59));
        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 41);

        caller.checkOffsetWithdrawal(address(hub), ASSET_ID, 40);
    }

    /// @notice The slashable deficit excludes the offset and the pending part, floored at zero.
    function test_openDeficit_excludesOffsetAndPending() public {
        hub.addSpokeDeficit(ASSET_ID, address(spoke), 100);
        assertEq(caller.openDeficit(address(hub), ASSET_ID, address(spoke)), 100);
        caller.setCoveredSpoke(address(spoke), 40, 50);
        assertEq(caller.openDeficit(address(hub), ASSET_ID, address(spoke)), 10);
        caller.setCoveredSpoke(address(spoke), 80, 50);
        assertEq(caller.openDeficit(address(hub), ASSET_ID, address(spoke)), 0);
    }

    // ---------------------------------------------------------------------------------------------- addSlashedFunds

    /// @notice Only what the elimination needs enters the Hub; the fee on top goes to the recipient.
    function test_addSlashedFunds_addsWhatIsNeededAndForwardsTheRest() public {
        underlying.mint(address(caller), 110);
        (uint256 minted, bool forwarded) =
            caller.addSlashedFunds(address(hub), ASSET_ID, UNDERLYING, address(stake), 110, 100, recipient);
        assertEq(minted, 100);
        assertFalse(forwarded);
        assertEq(underlying.balanceOf(recipient), 10);
        assertEq(underlying.balanceOf(address(caller)), 0);
        assertEq(hub.getSpokeAddedShares(ASSET_ID, address(caller)), 100);
    }

    /// @notice Less received than needed: all of it is added and the recipient gets nothing.
    function test_addSlashedFunds_addsAllWhenShortOfWhatIsNeeded() public {
        underlying.mint(address(caller), 60);
        (uint256 minted, bool forwarded) =
            caller.addSlashedFunds(address(hub), ASSET_ID, UNDERLYING, address(stake), 60, 100, recipient);
        assertEq(minted, 60);
        assertFalse(forwarded);
        assertEq(underlying.balanceOf(recipient), 0);
    }

    /// @notice Nothing covered: no `add` of zero (which the Hub refuses); everything goes to the recipient.
    function test_addSlashedFunds_nothingCoveredForwardsEverything() public {
        underlying.mint(address(caller), 10);
        (uint256 minted, bool forwarded) =
            caller.addSlashedFunds(address(hub), ASSET_ID, UNDERLYING, address(stake), 10, 0, recipient);
        assertEq(minted, 0);
        assertFalse(forwarded);
        assertEq(underlying.balanceOf(recipient), 10);
        assertEq(hub.getSpokeAddedShares(ASSET_ID, address(caller)), 0);
    }

    /// @notice Tokenized Hub shares are redeemed first; if the redemption fails they go to the recipient unredeemed,
    /// so slashed funds are never stuck in the Umbrella.
    function test_addSlashedFunds_hubSharesAreRedeemedOrForwarded() public {
        MockTokenizationSpoke shares = new MockTokenizationSpoke(hub, ASSET_ID, address(underlying));
        SlashableStake sharesStake = new SlashableStake(address(shares));
        underlying.mint(address(this), 220);
        underlying.approve(address(shares), 220);
        shares.deposit(220, address(caller));

        (uint256 minted, bool forwarded) =
            caller.addSlashedFunds(address(hub), ASSET_ID, HUB_SHARES, address(sharesStake), 110, 100, recipient);
        assertEq(minted, 100);
        assertFalse(forwarded);
        assertEq(underlying.balanceOf(recipient), 10);
        assertEq(shares.balanceOf(address(caller)), 110);

        shares.setFrozen(true);
        (minted, forwarded) =
            caller.addSlashedFunds(address(hub), ASSET_ID, HUB_SHARES, address(sharesStake), 110, 100, recipient);
        assertEq(minted, 0);
        assertTrue(forwarded);
        assertEq(shares.balanceOf(recipient), 110);
        assertEq(shares.balanceOf(address(caller)), 0);
    }
}
