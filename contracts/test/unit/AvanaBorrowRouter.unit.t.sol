// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {IAvanaBorrowRouter} from "../../src/interfaces/IAvanaBorrowRouter.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {AvanaBorrowRouter} from "../../src/routers/AvanaBorrowRouter.sol";
import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";
import {RouterTestHelpers, RouterTestOracle} from "../utils/RouterTestHelpers.sol";
import {MockWithdrawOperator} from "../utils/mocks/FlashloanRepayMocks.sol";
import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";

/// @notice An adapter stand-in for the Loop calls: records the wallet the router names and returns set totals.
contract RouterLoopAdapter {
    address public immutable RISK_MODULE;
    address public immutable LP_VAULT;
    address public lastWallet;
    address public ROUTER = address(uint160(uint256(keccak256("avana.test.borrow-router"))));
    ILoopExecutor.Totals internal _totals;
    ILoopExecutor.UnwindTotals internal _unwind;

    constructor(
        address riskModule,
        address lpVault
    ) {
        (RISK_MODULE, LP_VAULT) = (riskModule, lpVault);
    }

    function setRouter(
        address router
    ) external {
        ROUTER = router;
    }

    function set(
        uint256 borrowed,
        uint256 repaid
    ) external {
        _totals.borrowed = borrowed;
        _unwind.repaid = repaid;
    }

    function loop(
        bytes32,
        address,
        uint256,
        uint256,
        ILoopExecutor.Step[] calldata,
        ILoopExecutor.Limits calldata
    ) external returns (ILoopExecutor.Totals memory) {
        lastWallet = address(bytes20(msg.data[msg.data.length - 20:]));
        return _totals;
    }

    function deleverage(
        bytes32,
        address,
        uint256,
        uint256,
        ILoopExecutor.Unwind calldata
    ) external returns (ILoopExecutor.UnwindTotals memory) {
        lastWallet = address(bytes20(msg.data[msg.data.length - 20:]));
        return _unwind;
    }

    function close(
        bytes32,
        address,
        uint256,
        uint256,
        ILoopExecutor.Unwind calldata
    ) external returns (ILoopExecutor.UnwindTotals memory) {
        lastWallet = address(bytes20(msg.data[msg.data.length - 20:]));
        _unwind.closed = true;
        return _unwind;
    }
}

/// @notice Unit tests of the borrow router on the real AaveAdapter, LPVault and VaultTokens (the adapter's mock Spoke
/// and AMM), with the real Permit2: every Borrow and Loop action in one call, the fee capped and forwarded, nothing
/// left in the router, and the adapter's `ROUTER` forwarding acting only for the router's caller.
contract AvanaBorrowRouterTest is AaveAdapterTestBase, RouterTestHelpers {
    address internal constant ROUTER = address(uint160(uint256(keccak256("avana.test.borrow-router"))));

    AvanaBorrowRouter internal router;
    RouterTestOracle internal oracle;
    MockWithdrawOperator internal op;
    RouterLoopAdapter internal loopAdapter;
    address internal dave;
    uint256 internal daveKey;

    function _adapterRouter() internal pure override returns (address) {
        return ROUTER;
    }

    function setUp() public override {
        super.setUp();
        _deployPermit2();
        (dave, daveKey) = makeAddrAndKey("dave");
        oracle = new RouterTestOracle();
        oracle.setPrice(FULL, 1e8);
        oracle.setPrice(CUSTOM, 1e8);
        oracle.setPrice(DEBT_RESERVE, 1e8);
        spoke.setOracle(address(oracle));
        rm.setFee(0, feeTo);
        rm.setDeficitSettler(address(spoke), DEBT_RESERVE, address(0), address(hub), 1);
        op = new MockWithdrawOperator();
        loopAdapter = new RouterLoopAdapter(address(rm), address(vault));

        address[] memory targets = new address[](4);
        IAvanaRouter.TargetKind[] memory kinds = new IAvanaRouter.TargetKind[](4);
        (targets[0], kinds[0]) = (address(adapter), IAvanaRouter.TargetKind.Adapter);
        (targets[1], kinds[1]) = (address(pm), IAvanaRouter.TargetKind.PositionManagerV3);
        (targets[2], kinds[2]) = (address(op), IAvanaRouter.TargetKind.Operator);
        (targets[3], kinds[3]) = (address(loopAdapter), IAvanaRouter.TargetKind.Adapter);
        deployCodeTo(
            "AvanaBorrowRouter.sol:AvanaBorrowRouter", abi.encode(address(am), permit2, address(rm), targets, kinds), ROUTER
        );
        router = AvanaBorrowRouter(ROUTER);

        usdc.mint(dave, 1e24);
        token0.mint(dave, 1e24);
        token1.mint(dave, 1e24);
        vm.startPrank(dave);
        usdc.approve(permit2, type(uint256).max);
        token0.approve(permit2, type(uint256).max);
        token1.approve(permit2, type(uint256).max);
        vm.stopPrank();
    }

    // ─── Helpers ───

    function _nft() internal pure returns (IAvanaBorrowRouter.NftPermit memory n) {}

    /// @dev Dave's NFT pledged through the router with no fee; the LPVault approved directly.
    function _pledged(
        uint128 liquidity
    ) internal returns (bytes32 key) {
        key = _mint(dave, FULL_LOWER, FULL_UPPER, liquidity);
        vm.startPrank(dave);
        pm.setApprovalForAll(address(vault), true);
        router.pledge(address(adapter), key, _nft(), DEBT_RESERVE, 0, _noPull());
        vm.stopPrank();
    }

    function _debt(
        address wallet
    ) internal view returns (uint256) {
        return spoke.debt(adapter.accountOf(wallet, FULL), DEBT_RESERVE);
    }

    function _assertEmpty() internal view {
        assertEq(usdc.balanceOf(ROUTER), 0, "router usdc");
        assertEq(token0.balanceOf(ROUTER), 0, "router token0");
        assertEq(token1.balanceOf(ROUTER), 0, "router token1");
        assertEq(usdc.allowance(ROUTER, address(adapter)), 0, "adapter allowance");
        assertEq(token0.allowance(ROUTER, address(vault)), 0, "vault allowance 0");
        assertEq(token1.allowance(ROUTER, address(vault)), 0, "vault allowance 1");
    }

    // ─── Construction and registry ───

    function test_constructor_rejectsMissingContracts() public {
        address[] memory none = new address[](0);
        IAvanaRouter.TargetKind[] memory noKinds = new IAvanaRouter.TargetKind[](0);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.InvalidAddress.selector, address(0)));
        new AvanaBorrowRouter(address(am), address(0), address(rm), none, noKinds);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.InvalidAddress.selector, address(0)));
        new AvanaBorrowRouter(address(am), permit2, address(0), none, noKinds);
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        new AvanaBorrowRouter(address(am), permit2, address(rm), new address[](1), noKinds);
    }

    function test_registry_isRestricted() public {
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, dave));
        router.setTarget(dave, IAvanaRouter.TargetKind.Adapter);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, dave));
        router.removeTarget(address(adapter));
    }

    function test_registry_setAndRemove() public {
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.InvalidAddress.selector, address(0)));
        router.setTarget(address(0), IAvanaRouter.TargetKind.Adapter);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, dave, IAvanaRouter.TargetKind.None)
        );
        router.setTarget(dave, IAvanaRouter.TargetKind.None);
        // An adapter built for another router is refused.
        RouterLoopAdapter other = new RouterLoopAdapter(address(rm), address(vault));
        other.setRouter(dave);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, address(other), IAvanaRouter.TargetKind.Adapter)
        );
        router.setTarget(address(other), IAvanaRouter.TargetKind.Adapter);
        vm.expectEmit(ROUTER);
        emit IAvanaRouter.TargetSet(address(adapter), IAvanaRouter.TargetKind.None);
        router.removeTarget(address(adapter));
        assertEq(uint8(router.targetKind(address(adapter))), 0);
        vm.prank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAvanaRouter.UnknownTarget.selector, address(adapter), IAvanaRouter.TargetKind.Adapter
            )
        );
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 1, 0);
    }

    function test_views() public view {
        assertEq(router.MAX_FEE_BPS(), 25);
        assertEq(address(router.PERMIT2()), permit2);
        assertEq(router.FEE_SOURCE(), address(rm));
        assertEq(router.feeRecipient(), feeTo);
        assertEq(adapter.ROUTER(), ROUTER);
    }

    // ─── Forwarding ───

    function test_forwarding_onlyFromTheRouter() public {
        _pledged(1e18);
        // Anyone else appending Dave's address acts for themselves.
        vm.prank(alice);
        (bool ok, bytes memory ret) = address(adapter).call(
            bytes.concat(abi.encodeCall(IAaveAdapter.borrow, (FULL, DEBT_RESERVE, 1e17, alice)), bytes20(dave))
        );
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(IAaveAdapter.NoAccount.selector, alice, FULL));
        assertEq(_debt(dave), 0);
    }

    function test_forwarding_multicallKeepsTheWallet() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        vm.prank(dave);
        pm.setApprovalForAll(address(vault), true);
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (key));
        calls[1] = abi.encodeCall(IAaveAdapter.borrow, (FULL, DEBT_RESERVE, 1e17, dave));
        vm.prank(ROUTER);
        (bool ok,) = address(adapter).call(bytes.concat(abi.encodeWithSignature("multicall(bytes[])", calls), bytes20(dave)));
        assertTrue(ok);
        assertEq(_debt(dave), 1e17);
        assertEq(usdc.balanceOf(dave), 1e24 + 1e17);
    }

    // ─── Pledge ───

    function test_pledge_chargesTheFeeByPermit2() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        vm.prank(dave);
        pm.setApprovalForAll(address(vault), true);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 1e15, 0);
        vm.expectEmit(address(adapter));
        emit IAaveAdapter.Pledged(dave, FULL, key, 1e18);
        vm.prank(dave);
        (uint256 marketId, uint128 credit) = router.pledge(address(adapter), key, _nft(), DEBT_RESERVE, 1e15, pull);
        assertEq(marketId, FULL);
        assertEq(credit, 1e18);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        assertEq(_supplied(dave, FULL), 1e18);
        assertEq(adapter.accountOf(ROUTER, FULL), address(0));
        _assertEmpty();
    }

    function test_pledge_withTheNftPermit() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(daveKey, pm.permitDigest(address(vault), uint256(key), 0, deadline));
        IAvanaBorrowRouter.NftPermit memory nft =
            IAvanaBorrowRouter.NftPermit(address(pm), deadline, 0, abi.encodePacked(r, s, v));
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2e15, 1);
        vm.prank(dave);
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 2e15, pull);
        assertEq(pm.ownerOf(uint256(key)), address(vault));
        assertEq(pm.getApproved(uint256(key)), address(0));
        assertEq(usdc.balanceOf(feeTo), 2e15);
    }

    function test_pledge_nftPermitForAnotherSpenderFails() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(daveKey, pm.permitDigest(ROUTER, uint256(key), 0, deadline));
        IAvanaBorrowRouter.NftPermit memory nft =
            IAvanaBorrowRouter.NftPermit(address(pm), deadline, 0, abi.encodePacked(r, s, v));
        vm.prank(dave);
        vm.expectRevert();
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 0, _noPull());
    }

    function test_pledge_aFailedV4PermitFallsBackToTheApproval() public {
        router.setTarget(address(pm), IAvanaRouter.TargetKind.PositionManagerV4);
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        IAvanaBorrowRouter.NftPermit memory nft = IAvanaBorrowRouter.NftPermit(address(pm), 0, 0, hex"01");
        vm.prank(dave);
        vm.expectRevert();
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 0, _noPull());
        vm.startPrank(dave);
        pm.setApprovalForAll(address(vault), true);
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 0, _noPull());
        vm.stopPrank();
        assertEq(pm.ownerOf(uint256(key)), address(vault));
    }

    function test_pledge_rejectsAnUnregisteredOrMalformedNftPermit() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        IAvanaBorrowRouter.NftPermit memory nft = IAvanaBorrowRouter.NftPermit(dave, 0, 0, "");
        vm.prank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAvanaRouter.UnknownTarget.selector, dave, IAvanaRouter.TargetKind.PositionManagerV3
            )
        );
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 0, _noPull());
        nft.manager = address(pm);
        vm.prank(dave);
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.pledge(address(adapter), key, nft, DEBT_RESERVE, 0, _noPull());
    }

    function test_pledge_feeAboveTheCapReverts() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        vm.prank(dave);
        pm.setApprovalForAll(address(vault), true);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2.5e15 + 1, 0);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e15 + 1, 2.5e15));
        router.pledge(address(adapter), key, _nft(), DEBT_RESERVE, 2.5e15 + 1, pull);
    }

    function test_pledge_feeInANonDebtReserveReverts() public {
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        vm.prank(dave);
        pm.setApprovalForAll(address(vault), true);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaBorrowRouter.NotDebtReserve.selector, address(spoke), FULL));
        router.pledge(address(adapter), key, _nft(), FULL, 1, _noPull());
    }

    function test_pledge_noFeeRecipientReverts() public {
        rm.setFee(0, address(0));
        bytes32 key = _mint(dave, FULL_LOWER, FULL_UPPER, 1e18);
        vm.prank(dave);
        pm.setApprovalForAll(address(vault), true);
        vm.prank(dave);
        vm.expectRevert(IAvanaRouter.NoFeeRecipient.selector);
        router.pledge(address(adapter), key, _nft(), DEBT_RESERVE, 1, _noPull());
    }

    // ─── Permit2 ───

    function test_permit2_replayReverts() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2e14, 7);
        vm.startPrank(dave);
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2e14, pull);
        vm.expectRevert(bytes4(keccak256("InvalidNonce()")));
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2e14, pull);
        vm.stopPrank();
    }

    function test_permit2_wrongSpenderReverts() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, address(adapter), address(usdc), 2e14, 0);
        vm.prank(dave);
        vm.expectRevert(bytes4(keccak256("InvalidSigner()")));
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2e14, pull);
    }

    function test_permit2_anotherWalletCannotSpendTheSignature() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2e14, 0);
        vm.prank(alice);
        vm.expectRevert();
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2e14, pull);
    }

    function test_permit2_mismatchedLegsRevert() public {
        bytes32 key = _pledged(1e18);
        uint256[2] memory mins;
        IAvanaRouter.Pull memory wrongToken = _permit2One(daveKey, ROUTER, address(token0), 2e14, 0);
        vm.startPrank(dave);
        vm.expectRevert(IAvanaRouter.PullMismatch.selector);
        router.withdrawCollateral(address(adapter), key, 1e17, mins, DEBT_RESERVE, 2e14, wrongToken);
        IAvanaRouter.Pull memory extra =
            _permit2Two(daveKey, ROUTER, address(usdc), 2e14, address(usdc), 1, 0);
        vm.expectRevert(IAvanaRouter.PullMismatch.selector);
        router.withdrawCollateral(address(adapter), key, 1e17, mins, DEBT_RESERVE, 2e14, extra);
        vm.stopPrank();
    }

    function test_allowance_pullsWithoutASignature() public {
        bytes32 key = _pledged(1e18);
        vm.startPrank(dave);
        usdc.approve(ROUTER, 2e14);
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2e14, _noPull());
        vm.stopPrank();
        assertEq(usdc.balanceOf(feeTo), 2e14);
        assertEq(usdc.allowance(dave, ROUTER), 0);
        _assertEmpty();
    }

    // ─── Withdraw collateral and add liquidity ───

    function test_withdrawCollateral_partToTheWallet() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2.5e14, 0);
        uint256 before = token0.balanceOf(dave);
        vm.prank(dave);
        uint256 burned =
            router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2.5e14, pull);
        assertEq(burned, 1e17);
        assertEq(token0.balanceOf(dave) - before, 1e17);
        assertEq(usdc.balanceOf(feeTo), 2.5e14);
        _assertEmpty();
    }

    function test_withdrawCollateral_wholeNftToTheWallet() public {
        bytes32 key = _pledged(1e18);
        vm.prank(dave);
        router.withdrawCollateral(address(adapter), key, 0, [uint256(0), 0], DEBT_RESERVE, 0, _noPull());
        assertEq(pm.ownerOf(uint256(key)), dave);
    }

    function test_withdrawCollateral_feeCapFollowsTheBurn() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 2.5e14 + 1, 0);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e14 + 1, 2.5e14));
        router.withdrawCollateral(address(adapter), key, 1e17, [uint256(0), 0], DEBT_RESERVE, 2.5e14 + 1, pull);
    }

    function test_withdrawCollateral_othersPositionReverts() public {
        bytes32 key = _pledged(1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotPositionOwner.selector, key, alice));
        router.withdrawCollateral(address(adapter), key, 0, [uint256(0), 0], DEBT_RESERVE, 0, _noPull());
    }

    function test_addLiquidity_threeLegsOneSignature() public {
        bytes32 key = _pledged(1e18);
        address[] memory t = new address[](3);
        uint256[] memory a = new uint256[](3);
        (t[0], t[1], t[2]) = (address(token0), address(token1), address(usdc));
        (a[0], a[1], a[2]) = (3e17, 2e17, 5e14);
        IAvanaRouter.Pull memory pull = _permit2Pull(daveKey, ROUTER, t, a, 0);
        uint256 before0 = token0.balanceOf(dave);
        vm.prank(dave);
        (uint128 liquidity, uint128 credit) =
            router.addLiquidity(address(adapter), key, [uint256(3e17), 2e17, 0, 0], DEBT_RESERVE, 5e14, pull);
        assertEq(liquidity, 2e17);
        assertEq(credit, 2e17);
        // The pool took 2e17 of each; the rest of token0 came back.
        assertEq(before0 - token0.balanceOf(dave), 2e17);
        assertEq(usdc.balanceOf(feeTo), 5e14);
        assertEq(_supplied(dave, FULL), 12e17);
        _assertEmpty();
    }

    function test_addLiquidity_noFeeAndFeeCap() public {
        bytes32 key = _pledged(1e18);
        IAvanaRouter.Pull memory pull =
            _permit2Two(daveKey, ROUTER, address(token0), 1e17, address(token1), 1e17, 0);
        vm.prank(dave);
        router.addLiquidity(address(adapter), key, [uint256(1e17), 1e17, 0, 0], DEBT_RESERVE, 0, pull);
        address[] memory t = new address[](3);
        uint256[] memory a = new uint256[](3);
        (t[0], t[1], t[2]) = (address(token0), address(token1), address(usdc));
        (a[0], a[1], a[2]) = (1e17, 1e17, 2.5e14 + 1);
        pull = _permit2Pull(daveKey, ROUTER, t, a, 1);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e14 + 1, 2.5e14));
        router.addLiquidity(address(adapter), key, [uint256(1e17), 1e17, 0, 0], DEBT_RESERVE, 2.5e14 + 1, pull);
    }

    // ─── Fees of the positions ───

    function test_collectFees_takesTheFeeFromEachToken() public {
        bytes32 key = _pledged(1e18);
        pm.accrue(uint256(key), 1e18, 4e17);
        bytes32[] memory keys = new bytes32[](1);
        keys[0] = key;
        uint256 before0 = token0.balanceOf(dave);
        vm.prank(dave);
        (uint256 got0, uint256 got1) = router.collectFees(address(adapter), FULL, keys, [uint256(1e15), 4e14]);
        assertEq(got0, 1e18 - 1e15);
        assertEq(got1, 4e17 - 4e14);
        assertEq(token0.balanceOf(dave) - before0, got0);
        assertEq(token0.balanceOf(feeTo), 1e15);
        assertEq(token1.balanceOf(feeTo), 4e14);
        _assertEmpty();
    }

    function test_collectFees_feeAboveTheCapReverts() public {
        bytes32 key = _pledged(1e18);
        pm.accrue(uint256(key), 1e18, 0);
        bytes32[] memory keys = new bytes32[](1);
        keys[0] = key;
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1, 0));
        router.collectFees(address(adapter), FULL, keys, [uint256(0), 1]);
    }

    // ─── Borrow and repay ───

    function test_borrow_sendsTheLoanLessTheFee() public {
        _pledged(1e18);
        uint256 before = usdc.balanceOf(dave);
        vm.expectEmit(ROUTER);
        emit IAvanaRouter.FeePaid(dave, IAvanaBorrowRouter.borrow.selector, address(usdc), 5e14, feeTo);
        vm.prank(dave);
        uint256 received = router.borrow(address(adapter), FULL, DEBT_RESERVE, 5e17, 5e14);
        assertEq(received, 5e17 - 5e14);
        assertEq(usdc.balanceOf(dave) - before, received);
        assertEq(usdc.balanceOf(feeTo), 5e14);
        assertEq(_debt(dave), 5e17);
        _assertEmpty();
    }

    function test_borrow_feeAboveTheCapReverts() public {
        _pledged(1e18);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1.25e15 + 1, 1.25e15));
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 5e17, 1.25e15 + 1);
    }

    function testFuzz_borrow_feeCap(
        uint256 amount,
        uint256 fee
    ) public {
        _pledged(1e18);
        amount = bound(amount, 1, 8e17);
        fee = bound(fee, 0, amount);
        uint256 cap = amount * 25 / 10_000;
        if (fee > cap) vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, fee, cap));
        vm.prank(dave);
        router.borrow(address(adapter), FULL, DEBT_RESERVE, amount, fee);
        if (fee <= cap) {
            assertEq(usdc.balanceOf(feeTo), fee);
            _assertEmpty();
        }
    }

    function test_repay_byPermit2RefundsWhatTheDebtDoesNotTake() public {
        _pledged(1e18);
        vm.prank(dave);
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 4e17, 0);
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, ROUTER, address(usdc), 5e17, address(usdc), 4e14, 0);
        uint256 before = usdc.balanceOf(dave);
        vm.prank(dave);
        uint256 repaid = router.repay(address(adapter), FULL, DEBT_RESERVE, 5e17, 4e14, pull);
        assertEq(repaid, 4e17);
        assertEq(_debt(dave), 0);
        assertEq(before - usdc.balanceOf(dave), 4e17 + 4e14);
        assertEq(usdc.balanceOf(feeTo), 4e14);
        _assertEmpty();
    }

    function test_repay_feeCapIsOnTheAmountRepaid() public {
        _pledged(1e18);
        vm.prank(dave);
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 1e17, 0);
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, ROUTER, address(usdc), 5e17, address(usdc), 1e15, 0);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1e15, 2.5e14));
        router.repay(address(adapter), FULL, DEBT_RESERVE, 5e17, 1e15, pull);
    }

    function test_repay_byAllowanceAndZeroAmount() public {
        _pledged(1e18);
        vm.startPrank(dave);
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 2e17, 0);
        usdc.approve(ROUTER, 2e17 + 2e14);
        router.repay(address(adapter), FULL, DEBT_RESERVE, 2e17, 2e14, _noPull());
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.repay(address(adapter), FULL, DEBT_RESERVE, 0, 0, _noPull());
        vm.stopPrank();
        assertEq(_debt(dave), 0);
        assertEq(usdc.balanceOf(feeTo), 2e14);
        _assertEmpty();
    }

    function test_repayWithCollateral_feeOnTheDebtRepaid() public {
        bytes32 key = _pledged(1e18);
        vm.prank(dave);
        router.borrow(address(adapter), FULL, DEBT_RESERVE, 4e17, 0);
        usdc.mint(address(op), 1e24);
        op.approve(address(usdc), address(adapter));
        address[] memory t = new address[](2);
        bytes[] memory c = new bytes[](2);
        (t[0], c[0]) = (address(adapter), abi.encodeCall(IAaveAdapter.repay, (FULL, DEBT_RESERVE, 2e17, dave)));
        (t[1], c[1]) = (address(adapter), abi.encodeCall(IAaveAdapter.withdraw, (key, 2e17, 0, 0, address(op))));
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 5e14, 0);
        vm.prank(dave);
        uint256 repaid =
            router.repayWithCollateral(address(adapter), address(op), key, 2e17, abi.encode(t, c), DEBT_RESERVE, 5e14, pull);
        assertEq(repaid, 2e17);
        assertEq(_debt(dave), 2e17);
        assertEq(usdc.balanceOf(feeTo), 5e14);
        _assertEmpty();
    }

    function test_repayWithCollateral_rejectsUnknownOperatorsAndHighFees() public {
        bytes32 key = _pledged(1e18);
        vm.prank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, alice, IAvanaRouter.TargetKind.Operator)
        );
        router.repayWithCollateral(address(adapter), alice, key, 1, "", DEBT_RESERVE, 0, _noPull());
        address[] memory t = new address[](0);
        bytes[] memory c = new bytes[](0);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1, 0));
        router.repayWithCollateral(address(adapter), address(op), key, 1, abi.encode(t, c), DEBT_RESERVE, 1, _noPull());
    }

    // ─── Loop ───

    function _target() internal pure returns (IAvanaBorrowRouter.LoopTarget memory t) {
        t = IAvanaBorrowRouter.LoopTarget(bytes32(uint256(1)), address(0x40), FULL, DEBT_RESERVE);
    }

    function test_loop_namesTheWalletAndChargesOnTheBorrowed() public {
        loopAdapter.set(1e18, 0);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](0);
        ILoopExecutor.Limits memory limits;
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 1e15, 0);
        vm.prank(dave);
        ILoopExecutor.Totals memory totals = router.loop(address(loopAdapter), _target(), steps, limits, 1e15, pull);
        assertEq(totals.borrowed, 1e18);
        assertEq(loopAdapter.lastWallet(), dave);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        pull = _permit2One(daveKey, ROUTER, address(usdc), 2.5e15 + 1, 1);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e15 + 1, 2.5e15));
        router.loop(address(loopAdapter), _target(), steps, limits, 2.5e15 + 1, pull);
    }

    function test_deleverageAndClose_chargeOnTheRepaid() public {
        loopAdapter.set(0, 4e17);
        ILoopExecutor.Unwind memory params;
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, ROUTER, address(usdc), 4e14, 0);
        vm.prank(dave);
        ILoopExecutor.UnwindTotals memory u = router.deleverage(address(loopAdapter), _target(), params, 4e14, pull);
        assertEq(u.repaid, 4e17);
        assertFalse(u.closed);
        pull = _permit2One(daveKey, ROUTER, address(usdc), 1e15, 1);
        vm.prank(dave);
        u = router.close(address(loopAdapter), _target(), params, 1e15, pull);
        assertTrue(u.closed);
        assertEq(loopAdapter.lastWallet(), dave);
        assertEq(usdc.balanceOf(feeTo), 4e14 + 1e15);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1e15 + 1, 1e15));
        router.close(address(loopAdapter), _target(), params, 1e15 + 1, _noPull());
    }

    function test_loop_onTheRealAdapterChecksTheWallet() public {
        // Dave holds no position: the adapter's own checks run for Dave, not for the router.
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](0);
        ILoopExecutor.Limits memory limits;
        IAvanaBorrowRouter.LoopTarget memory t = _target();
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(alice, key);
        t.positionKey = key;
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotPositionOwner.selector, key, dave));
        router.loop(address(adapter), t, steps, limits, 0, _noPull());
    }
}
