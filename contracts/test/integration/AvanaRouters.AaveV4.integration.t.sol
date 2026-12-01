// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IAvanaActionRouter} from "../../src/interfaces/IAvanaActionRouter.sol";
import {IAvanaBorrowRouter} from "../../src/interfaces/IAvanaBorrowRouter.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {AvanaActionRouter} from "../../src/routers/AvanaActionRouter.sol";
import {AvanaBorrowRouter} from "../../src/routers/AvanaBorrowRouter.sol";
import {AaveV4MarketTestBase, ILifecycleSpokeConfigurator} from "../utils/AaveV4MarketTestBase.sol";
import {RouterTestHelpers} from "../utils/RouterTestHelpers.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface INfpmPermitDomain {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice The routers on the pinned real Aave V4 Hub, CDP Spoke and Lend Spoke, a real Uniswap v3 NFPM and pool, the
/// real AaveAdapter, LPVault, VaultToken and LPOracle, and the real Permit2: each action in one call, the LP-value fee
/// capped by the Spoke's own AaveOracle, nothing left in either router.
contract AvanaRoutersAaveV4IntegrationTest is AaveV4MarketTestBase, RouterTestHelpers {
    address internal constant BORROW_ROUTER = address(uint160(uint256(keccak256("avana.test.borrow-router.v4"))));
    bytes32 internal constant NFPM_PERMIT_TYPEHASH =
        keccak256("Permit(address spender,uint256 tokenId,uint256 nonce,uint256 deadline)");

    AvanaBorrowRouter internal borrowRouter;
    AvanaActionRouter internal actionRouter;
    address internal erin;
    uint256 internal erinKey;
    uint256 internal lendReserve;

    function _adapterRouter() internal pure override returns (address) {
        return BORROW_ROUTER;
    }

    function setUp() public override {
        super.setUp();
        _deployPermit2();
        (erin, erinKey) = makeAddrAndKey("erin");
        rm.setDeficitSettler(address(spoke), debtReserveId, address(0), aave.hub, 1);

        address[] memory targets = new address[](2);
        IAvanaRouter.TargetKind[] memory kinds = new IAvanaRouter.TargetKind[](2);
        (targets[0], kinds[0]) = (address(adapter), IAvanaRouter.TargetKind.Adapter);
        (targets[1], kinds[1]) = (address(nfpm), IAvanaRouter.TargetKind.PositionManagerV3);
        deployCodeTo(
            "AvanaBorrowRouter.sol:AvanaBorrowRouter",
            abi.encode(address(am), permit2, address(rm), targets, kinds),
            BORROW_ROUTER
        );
        borrowRouter = AvanaBorrowRouter(BORROW_ROUTER);
        targets = new address[](1);
        kinds = new IAvanaRouter.TargetKind[](1);
        (targets[0], kinds[0]) = (aave.lendSpoke, IAvanaRouter.TargetKind.LendSpoke);
        actionRouter = new AvanaActionRouter(address(am), permit2, address(rm), targets, kinds);
        vm.prank(aaveDao);
        ILifecycleSpokeConfigurator(aave.spokeConfigurator)
            .updatePositionManager(aave.lendSpoke, address(actionRouter), true);
        lendReserve =
            IAaveV4Spoke(aave.lendSpoke).getReserveId(aave.hub, IAaveV4Hub(aave.hub).getAssetId(address(debt)));

        debt.mint(erin, 1e24);
        vm.startPrank(erin);
        debt.approve(permit2, type(uint256).max);
        t0.approve(permit2, type(uint256).max);
        t1.approve(permit2, type(uint256).max);
        vm.stopPrank();
    }

    /// @dev Erin's full-range NFT, minted with no approval of the LPVault left.
    function _erinNft() internal returns (bytes32 key) {
        (key,) = _mintFull(erin, SIZE);
        vm.prank(erin);
        nfpm.setApprovalForAll(address(vault), false);
    }

    function _nfpmPermit(
        bytes32 key
    ) internal view returns (IAvanaBorrowRouter.NftPermit memory p) {
        (uint96 nonce,,,,,,,,,,,) = nfpm.positions(uint256(key));
        p.manager = address(nfpm);
        p.deadline = block.timestamp + 1 hours;
        bytes32 structHash =
            keccak256(abi.encode(NFPM_PERMIT_TYPEHASH, address(vault), uint256(key), nonce, p.deadline));
        bytes32 digest =
            keccak256(abi.encodePacked("\x19\x01", INfpmPermitDomain(address(nfpm)).DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(erinKey, digest);
        p.signature = abi.encodePacked(r, s, v);
    }

    /// @dev The router's LP-value cap for `units` vault tokens, from the CDP Spoke's AaveOracle.
    function _lpCap(
        uint256 units
    ) internal view returns (uint256) {
        IAaveV4Oracle o = IAaveV4Oracle(spoke.ORACLE());
        uint256 basis =
            Math.mulDiv(o.getReservePrice(vtReserveId) * 1e18, 1e18, o.getReservePrice(debtReserveId) * 1e18);
        return Math.mulDiv(units, basis, 1e18) * 25 / 10_000;
    }

    function _pledged() internal returns (bytes32 key, uint128 credit) {
        key = _erinNft();
        IAvanaBorrowRouter.NftPermit memory nft = _nfpmPermit(key);
        vm.prank(erin);
        (, credit) = borrowRouter.pledge(address(adapter), key, nft, debtReserveId, 0, _noPull());
    }

    function _assertEmpty() internal view {
        assertEq(debt.balanceOf(BORROW_ROUTER), 0);
        assertEq(debt.balanceOf(address(actionRouter)), 0);
        assertEq(t0.balanceOf(BORROW_ROUTER), 0);
        assertEq(t1.balanceOf(BORROW_ROUTER), 0);
        assertEq(debt.allowance(BORROW_ROUTER, address(adapter)), 0);
        assertEq(debt.allowance(address(actionRouter), aave.lendSpoke), 0);
    }

    function test_pledge_nfpmPermitAndFeeInOneCall() public {
        bytes32 key = _erinNft();
        IAvanaBorrowRouter.NftPermit memory nft = _nfpmPermit(key);
        uint256 fee = 1e17;
        IAvanaRouter.Pull memory pull = _permit2One(erinKey, BORROW_ROUTER, address(debt), fee, 0);
        vm.prank(erin);
        (uint256 marketId, uint128 credit) = borrowRouter.pledge(address(adapter), key, nft, debtReserveId, fee, pull);
        assertEq(marketId, MARKET);
        assertGt(_lpCap(credit), fee);
        assertEq(nfpm.ownerOf(uint256(key)), address(vault));
        assertEq(debt.balanceOf(feeRecipient), fee);
        assertNotEq(adapter.accountOf(erin, MARKET), address(0));
        _assertEmpty();
    }

    function test_pledge_feeAboveTheOracleCapReverts() public {
        bytes32 key = _erinNft();
        IAvanaBorrowRouter.NftPermit memory nft = _nfpmPermit(key);
        uint128 credit = vault.previewCredit(MARKET, key);
        uint256 cap = _lpCap(credit);
        vm.prank(erin);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, cap + 1, cap));
        borrowRouter.pledge(address(adapter), key, nft, debtReserveId, cap + 1, _noPull());
    }

    function test_borrowAndRepay_feeEachTime() public {
        _pledged();
        uint256 before = debt.balanceOf(erin);
        vm.prank(erin);
        uint256 received = borrowRouter.borrow(address(adapter), MARKET, debtReserveId, 100e18, 1e17);
        assertEq(received, 100e18 - 1e17);
        assertEq(debt.balanceOf(erin) - before, received);
        uint256 owed = spoke.getUserTotalDebt(debtReserveId, adapter.accountOf(erin, MARKET));
        assertEq(owed, 100e18);
        IAvanaRouter.Pull memory pull =
            _permit2Two(erinKey, BORROW_ROUTER, address(debt), owed + 1e18, address(debt), 1e17, 0);
        vm.prank(erin);
        uint256 repaid = borrowRouter.repay(address(adapter), MARKET, debtReserveId, owed + 1e18, 1e17, pull);
        assertEq(repaid, owed);
        assertEq(spoke.getUserTotalDebt(debtReserveId, adapter.accountOf(erin, MARKET)), 0);
        assertEq(debt.balanceOf(feeRecipient), 2e17);
        _assertEmpty();
    }

    function test_withdrawCollateral_wholeNftWithFee() public {
        (bytes32 key, uint128 credit) = _pledged();
        uint256 fee = _lpCap(credit) / 2;
        IAvanaRouter.Pull memory pull = _permit2One(erinKey, BORROW_ROUTER, address(debt), fee, 0);
        vm.prank(erin);
        uint256 burned =
            borrowRouter.withdrawCollateral(address(adapter), key, 0, [uint256(0), 0], debtReserveId, fee, pull);
        assertEq(burned, credit);
        assertEq(nfpm.ownerOf(uint256(key)), erin);
        assertEq(debt.balanceOf(feeRecipient), fee);
        _assertEmpty();
    }

    function test_collectFees_inKind() public {
        (bytes32 key,) = _pledged();
        _trade();
        bytes32[] memory keys = new bytes32[](1);
        keys[0] = key;
        uint256 before0 = t0.balanceOf(erin);
        vm.prank(erin);
        (uint256 got0,) = borrowRouter.collectFees(address(adapter), MARKET, keys, [uint256(0), 0]);
        assertGt(got0, 0);
        assertEq(t0.balanceOf(erin) - before0, got0);
        _assertEmpty();
    }

    function test_lend_supplyAndWithdrawThroughThePositionManager() public {
        vm.prank(erin);
        IAaveV4Spoke(aave.lendSpoke).setUserPositionManager(address(actionRouter), true);
        IAvanaRouter.Pull memory pull =
            _permit2Two(erinKey, address(actionRouter), address(debt), 50e18, address(debt), 5e16, 0);
        IAvanaActionRouter.ManagerApproval memory none;
        vm.prank(erin);
        actionRouter.supply(aave.lendSpoke, lendReserve, 50e18, 5e16, none, pull);
        assertEq(IAaveV4Spoke(aave.lendSpoke).getUserSuppliedAssets(lendReserve, erin), 50e18);
        assertEq(IAaveV4Spoke(aave.lendSpoke).getUserSuppliedAssets(lendReserve, address(actionRouter)), 0);
        uint256 before = debt.balanceOf(erin);
        vm.prank(erin);
        uint256 received = actionRouter.withdraw(aave.lendSpoke, lendReserve, 20e18, 2e16, none);
        assertEq(received, 20e18 - 2e16);
        assertEq(debt.balanceOf(erin) - before, received);
        assertEq(debt.balanceOf(feeRecipient), 7e16);
        _assertEmpty();
    }

    function test_lend_withoutTheWalletsApprovalReverts() public {
        IAvanaRouter.Pull memory pull = _permit2One(erinKey, address(actionRouter), address(debt), 50e18, 0);
        IAvanaActionRouter.ManagerApproval memory none;
        vm.prank(erin);
        vm.expectRevert();
        actionRouter.supply(aave.lendSpoke, lendReserve, 50e18, 0, none, pull);
    }
}
