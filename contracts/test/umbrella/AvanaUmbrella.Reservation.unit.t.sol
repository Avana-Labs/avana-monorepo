// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaUmbrella} from "../../src/umbrella/interfaces/IAvanaUmbrella.sol";
import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {MockSpoke} from "./utils/mocks/MockSpoke.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";

/// @notice A 6-decimal hub asset that calls `target` with `data` on its next `transferFrom`, recording the revert.
contract ReenteringToken is ERC20 {
    address internal target;
    bytes internal data;
    bytes public reason;

    constructor() ERC20("Reentering", "RE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(
        address to,
        uint256 amount
    ) external {
        _mint(to, amount);
    }

    function arm(
        address target_,
        bytes calldata data_
    ) external {
        (target, data) = (target_, data_);
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) public override returns (bool) {
        if (target != address(0)) {
            address t = target;
            target = address(0);
            (bool ok, bytes memory ret) = t.call(data);
            if (!ok) reason = ret;
        }
        return super.transferFrom(from, to, value);
    }
}

/// @notice Security review S-02, option B: a liquidation that paid the borrower's leftover liquidity to the fee
/// recipient reserves the deficit it covers, so stakers are slashed only for the deficit beyond the escrowed offset and
/// the reservation; the coverage manager eliminates the reservation, and one not used within the window lapses and is
/// slashed.
contract AvanaUmbrellaReservationTest is UmbrellaSpokeBaseTest {
    bytes32 internal constant DEFICIT_RESERVER_ROLE = keccak256("DEFICIT_RESERVER_ROLE");
    uint256 internal constant DEFICIT = 1000 * 1e6;
    uint256 internal constant OFFSET = 300 * 1e6;

    UmbrellaStakeToken internal assetStake;
    address internal reserver = makeAddr("reserver");

    function setUp() public override {
        super.setUp();
        assetStake = UmbrellaStakeToken(_createStakeToken(address(underlying6Decimals), "asset"));
        _updateSlashingConfigs(_slashingConfigs(address(hub), ASSET_6_DECIMALS, address(assetStake), 0));
        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeA);
        _fundEscrow(address(hub), ASSET_6_DECIMALS, OFFSET);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, OFFSET);
        umbrella.grantRole(DEFICIT_RESERVER_ROLE, reserver);
        vm.stopPrank();
        _fillStake(address(assetStake), 10_000 * 1e6);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, DEFICIT);
    }

    // ─── The loss waterfall ───

    /// @dev A deficit within the escrowed offset: nothing is open to stakers, so nothing is reserved; the escrow pays.
    function test_deficitWithinTheEscrow_reservesNothing() public {
        _fundEscrow(address(hub), ASSET_6_DECIMALS, DEFICIT - OFFSET);
        vm.prank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, DEFICIT);

        assertEq(_reserve(DEFICIT), 0, "nothing open to stakers");
        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered, DEFICIT, "the escrow pays it all");
        assertEq(s.slashed, 0, "no staker slashed");
    }

    /// @dev Escrow below the deficit, leftover worth the rest: the escrow pays its offset, the leftover's reservation
    /// holds the rest, and no staker is slashed.
    function test_leftoverCoversTheDeficitBeyondTheEscrow_noSlash() public {
        uint256 staked = assetStake.totalAssets();
        uint256 reserved = _reserve(DEFICIT);

        assertEq(reserved, DEFICIT - OFFSET, "the deficit beyond the offset");
        IAvanaUmbrella.DeficitReservation memory r =
            umbrella.getDeficitReservation(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(r.amount, reserved);
        assertEq(r.expiresAt, block.timestamp + 72 hours, "the default window");
        assertEq(umbrella.getPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA), reserved, "booked as pending");

        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered, OFFSET, "Avana's first loss");
        assertEq(s.slashed, 0, "no staker slashed");
        assertEq(assetStake.totalAssets(), staked, "stake intact");
    }

    /// @dev Leftover worth less than the deficit beyond the escrow: stakers are slashed for the part it does not cover,
    /// and only that.
    function test_leftoverBelowTheDeficit_stakersPayOnlyTheRest() public {
        uint256 leftover = 400 * 1e6;
        assertEq(_reserve(leftover), leftover, "what the leftover covers");

        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.offsetCovered, OFFSET);
        assertEq(s.slashed, DEFICIT - OFFSET - leftover, "stakers pay beyond the escrow and the leftover");
    }

    /// @dev The coverage manager eliminates the reservation within the window: nothing is ever slashed for it.
    function test_coveredInTime_isNeverSlashed() public {
        uint256 reserved = _reserve(DEFICIT);
        umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        _fundCoverageManager(address(underlying6Decimals), reserved * 2);

        vm.expectEmit(address(umbrella));
        emit IAvanaUmbrella.ReservedDeficitCovered(address(hub), ASSET_6_DECIMALS, spokeA, reserved);
        vm.prank(defaultAdmin);
        umbrella.coverPendingDeficit(address(hub), ASSET_6_DECIMALS, spokeA, reserved);

        assertEq(umbrella.getDeficitReservation(address(hub), ASSET_6_DECIMALS, spokeA).amount, 0, "used up");
        assertEq(hub.getSpokeDeficit(ASSET_6_DECIMALS, spokeA), 0, "no deficit left");
        vm.warp(block.timestamp + 73 hours);
        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.slashed, 0, "nothing to slash");
    }

    /// @dev The window passes without the coverage manager: the reservation lapses on the next settlement, and the
    /// stakers are slashed for it.
    function test_missedDeadline_lapsesAndIsSlashed() public {
        uint256 reserved = _reserve(DEFICIT);
        umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.warp(block.timestamp + 72 hours);

        vm.expectEmit(address(umbrella));
        emit IAvanaUmbrella.DeficitReservationExpired(address(hub), ASSET_6_DECIMALS, spokeA, reserved);
        IAvanaUmbrella.Settlement memory s = umbrella.settle(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(s.slashed, reserved, "the lapsed reservation is slashed");
        assertEq(umbrella.getDeficitReservation(address(hub), ASSET_6_DECIMALS, spokeA).amount, 0);
    }

    /// @dev A reservation is capped at what is open to stakers: neither offset nor already pending.
    function test_reservationIsCappedAtTheOpenDeficit() public {
        assertEq(_reserve(type(uint256).max), DEFICIT - OFFSET);
        assertEq(_reserve(1), 0, "nothing open any more");
    }

    /// @dev A Spoke the Umbrella does not cover reserves nothing.
    function test_uncoveredSpokeReservesNothing() public {
        vm.prank(reserver);
        assertEq(umbrella.reserveDeficit(address(hub), ASSET_6_DECIMALS, spokeB, DEFICIT), 0);
    }

    // ─── Access, reentrancy and the window ───

    function test_reserveDeficit_onlyTheReserver() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, someone, DEFICIT_RESERVER_ROLE
            )
        );
        vm.prank(someone);
        umbrella.reserveDeficit(address(hub), ASSET_6_DECIMALS, spokeA, DEFICIT);
    }

    /// @dev `reserveDeficit` cannot be entered from inside another of the Umbrella's calls: here a hub asset whose
    /// transfer calls back during the coverage manager's payment.
    function test_reserveDeficit_isNonReentrant() public {
        uint256 assetId = 7;
        ReenteringToken token = new ReenteringToken();
        hub.listAsset(assetId, address(token), 6);
        hub.setSpokeListed(assetId, address(umbrella), true);
        _seedHubLiquidity(hub, assetId, address(token), 1_000_000 * 1e6);
        address stake = _createStakeToken(address(token), "re");
        _updateSlashingConfigs(_slashingConfigs(address(hub), assetId, stake, 0));
        MockSpoke(spokeA).listReserve(address(hub), assetId);
        _listAndCoverSpoke(address(hub), assetId, spokeA);
        hub.addSpokeDeficit(assetId, spokeA, DEFICIT);
        vm.prank(defaultAdmin);
        umbrella.grantRole(DEFICIT_RESERVER_ROLE, address(token));
        vm.prank(reserver);
        umbrella.reserveDeficit(address(hub), assetId, spokeA, DEFICIT);

        deal(address(token), defaultAdmin, DEFICIT);
        vm.prank(defaultAdmin);
        token.approve(address(umbrella), DEFICIT);
        token.arm(address(umbrella), abi.encodeCall(umbrella.reserveDeficit, (address(hub), assetId, spokeA, 1)));
        vm.prank(defaultAdmin);
        umbrella.coverPendingDeficit(address(hub), assetId, spokeA, 100 * 1e6);

        assertEq(
            bytes4(token.reason()),
            ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector,
            "the reentrant reservation was refused"
        );
    }

    function test_reservationWindow_isGovernedAndBounded() public {
        assertEq(umbrella.getReservationWindow(), 72 hours, "the default: the monitor's 72-hour window");

        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, someone, DEFAULT_ADMIN_ROLE
            )
        );
        vm.prank(someone);
        umbrella.setReservationWindow(24 hours);

        vm.startPrank(defaultAdmin);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InvalidReservationWindow.selector, 59 minutes));
        umbrella.setReservationWindow(59 minutes);
        vm.expectRevert(abi.encodeWithSelector(IAvanaUmbrella.InvalidReservationWindow.selector, 7 days + 1));
        umbrella.setReservationWindow(7 days + 1);
        umbrella.setReservationWindow(24 hours);
        vm.stopPrank();

        assertEq(umbrella.getReservationWindow(), 24 hours);
        _reserve(DEFICIT);
        assertEq(
            umbrella.getDeficitReservation(address(hub), ASSET_6_DECIMALS, spokeA).expiresAt, block.timestamp + 24 hours
        );
    }

    // ─── Helpers ───

    function _reserve(
        uint256 amount
    ) internal returns (uint256) {
        vm.prank(reserver);
        return umbrella.reserveDeficit(address(hub), ASSET_6_DECIMALS, spokeA, amount);
    }
}
