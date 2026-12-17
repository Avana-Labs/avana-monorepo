// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev A hook as the adapter reads it: the executor it names.
contract LoopHookStub {
    address public EXECUTOR;

    function setExecutor(
        address executor
    ) external {
        EXECUTOR = executor;
    }
}

/// @dev An executor that, inside the call the adapter opens, makes one call back into the adapter's loop entry points
/// and lets its revert bubble. `act` makes the same call outside any open call.
contract LoopExecutorStub {
    enum Action {
        None,
        Borrow,
        Repay,
        WithdrawPart,
        Release
    }

    address public immutable ADAPTER;
    address public immutable HOOK;
    Action public action;
    uint256 public amount;
    /// @dev When set, the wallet named in the call back instead of the one the adapter passed.
    address public otherWallet;
    uint256 public unwinds;
    uint256 public loops;
    bool public lastClose;

    constructor(
        address adapter,
        address hook,
        IERC20 debtToken
    ) {
        (ADAPTER, HOOK) = (adapter, hook);
        debtToken.approve(adapter, type(uint256).max);
    }

    function set(
        Action action_,
        uint256 amount_,
        address otherWallet_
    ) external {
        (action, amount, otherWallet) = (action_, amount_, otherWallet_);
    }

    function loop(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Step[] calldata,
        ILoopExecutor.Limits calldata
    ) external returns (ILoopExecutor.Totals memory totals) {
        ++loops;
        act(wallet, positionKey, reserveId);
        return totals;
    }

    function unwind(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata,
        bool close
    ) external returns (ILoopExecutor.UnwindTotals memory totals) {
        ++unwinds;
        lastClose = close;
        act(wallet, positionKey, reserveId);
        return totals;
    }

    function act(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId
    ) public {
        if (otherWallet != address(0)) wallet = otherWallet;
        IAaveAdapter adapter = IAaveAdapter(ADAPTER);
        if (action == Action.Borrow) adapter.borrowForLoop(wallet, positionKey, reserveId, amount);
        if (action == Action.Repay) adapter.repayForLoop(wallet, positionKey, reserveId, amount);
        if (action == Action.WithdrawPart) {
            adapter.withdrawForLoop(wallet, positionKey, reserveId, uint128(amount), 0, 0);
        }
        if (action == Action.Release) adapter.withdrawForLoop(wallet, positionKey, reserveId, 0, 0, 0);
    }
}

/// @dev A contract wallet that makes several calls in one transaction, so transient state set by one is still there
/// for the next unless its owner cleared it.
contract BatchWallet {
    function batch(
        address[] calldata targets,
        bytes[] calldata data
    ) external {
        for (uint256 i; i < targets.length; ++i) {
            (bool ok, bytes memory ret) = targets[i].call(data[i]);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
    }

    function onERC721Received(
        address,
        address,
        uint256,
        bytes calldata
    ) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}

/// @notice What each kind of loop call lets the hook's executor do on the wallet's account, and for how long: a loop
/// borrows, a deleverage repays and removes part of the NFT, only a close releases it, and nothing is open once the
/// call returns. Also the router's wallet suffix on `multicall`.
contract AaveAdapterLoopAuthorizationTest is AaveAdapterTestBase {
    address internal constant ROUTER = address(0x7007E7);

    LoopHookStub internal hook;
    LoopExecutorStub internal executor;
    bytes32 internal key;
    ILoopExecutor.Unwind internal noUnwind;
    ILoopExecutor.Limits internal noLimits;

    function setUp() public override {
        super.setUp();
        hook = new LoopHookStub();
        executor = new LoopExecutorStub(address(adapter), address(hook), usdc);
        hook.setExecutor(address(executor));
        _poolHook(address(hook), true);
        usdc.mint(address(executor), 1e18);

        key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(alice, key);
        vm.prank(alice);
        adapter.borrow(FULL, DEBT_RESERVE, 1e17, alice);
    }

    function _adapterRouter() internal pure override returns (address) {
        return ROUTER;
    }

    /// @dev The pool's key as the LPVault's Uniswap v4 integration reports it, and the hook's approval.
    function _poolHook(
        address hook_,
        bool approved
    ) internal {
        UniswapV4PoolKey memory poolKey;
        poolKey.hooks = hook_;
        vm.mockCall(
            address(vault), abi.encodeWithSelector(IUniswapV4Integration.poolKey.selector, POOL), abi.encode(poolKey)
        );
        vm.mockCall(
            address(vault),
            abi.encodeWithSelector(IUniswapV4Integration.isApprovedHook.selector, hook_),
            abi.encode(approved)
        );
    }

    function _debt() internal view returns (uint256) {
        return spoke.debt(adapter.accountOf(alice, FULL), DEBT_RESERVE);
    }

    function _deleverage() internal {
        vm.prank(alice);
        adapter.deleverage(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
    }

    function _close() internal {
        vm.prank(alice);
        adapter.close(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
    }

    function _loop() internal {
        vm.prank(alice);
        adapter.loop(key, address(hook), FULL, DEBT_RESERVE, new ILoopExecutor.Step[](0), noLimits);
    }

    // ─── Deleverage ───

    /// @notice A deleverage lets the executor repay the wallet's debt and remove part of the position to itself.
    function test_deleverage_authorizesRepayAndPartialWithdrawal() public {
        executor.set(LoopExecutorStub.Action.Repay, 4e16, address(0));
        _deleverage();
        assertEq(_debt(), 6e16, "the executor repaid");
        assertFalse(executor.lastClose(), "passed on as a deleverage");

        executor.set(LoopExecutorStub.Action.WithdrawPart, 2e17, address(0));
        _deleverage();
        assertEq(vault.getPosition(key).liquidity, 8e17, "part of the position removed");
        assertGt(token0.balanceOf(address(executor)), 0, "the removed tokens go to the executor");
        assertEq(pm.ownerOf(uint256(key)), address(vault), "the NFT stays pledged");
        assertEq(executor.unwinds(), 2);
    }

    /// @notice Bug hunted: a deleverage that could release the NFT would let a partial unwind walk away with the whole
    /// position. Only a close may.
    function test_deleverage_cannotReleaseTheNft() public {
        vm.prank(alice);
        adapter.repay(FULL, DEBT_RESERVE, 1e17, alice);
        executor.set(LoopExecutorStub.Action.Release, 0, address(0));

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        adapter.deleverage(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
        assertEq(pm.ownerOf(uint256(key)), address(vault));
    }

    /// @notice Neither unwind lets the executor borrow on the wallet's account.
    function test_deleverageAndClose_cannotBorrow() public {
        executor.set(LoopExecutorStub.Action.Borrow, 1e16, address(0));
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        adapter.deleverage(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        adapter.close(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
        vm.stopPrank();
        assertEq(_debt(), 1e17);
    }

    // ─── Close ───

    /// @notice A close lets the executor repay, and release the NFT, which goes to the wallet and not the executor.
    function test_close_authorizesRepayAndReleasesTheNftToTheWallet() public {
        executor.set(LoopExecutorStub.Action.Repay, 1e17, address(0));
        _close();
        assertEq(_debt(), 0);
        assertTrue(executor.lastClose(), "passed on as a close");

        executor.set(LoopExecutorStub.Action.Release, 0, address(0));
        _close();
        assertEq(pm.ownerOf(uint256(key)), alice, "the NFT returns to the wallet");
        assertEq(vault.accountCredit(adapter.accountOf(alice, FULL), FULL), 0);
    }

    // ─── Loop ───

    /// @notice A loop lets the executor borrow to itself on the wallet's account, and repay.
    function test_loop_authorizesBorrowAndRepay() public {
        uint256 before = usdc.balanceOf(address(executor));
        executor.set(LoopExecutorStub.Action.Borrow, 1e16, address(0));
        _loop();
        assertEq(_debt(), 11e16);
        assertEq(usdc.balanceOf(address(executor)), before + 1e16, "the borrowed tokens go to the executor");

        executor.set(LoopExecutorStub.Action.Repay, 1e16, address(0));
        _loop();
        assertEq(_debt(), 1e17);
        assertEq(executor.loops(), 2);
    }

    /// @notice A loop removes nothing: the executor cannot withdraw from the position it is leveraging.
    function test_loop_cannotWithdraw() public {
        executor.set(LoopExecutorStub.Action.WithdrawPart, 1e17, address(0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        adapter.loop(key, address(hook), FULL, DEBT_RESERVE, new ILoopExecutor.Step[](0), noLimits);
    }

    // ─── Scope of an open call ───

    /// @notice With no call open the executor has no rights at all, repayment included: the entry points are not a
    /// standing permission.
    function test_loopEntryPoints_refusedWithoutAnOpenCall() public {
        LoopExecutorStub.Action[4] memory actions = [
            LoopExecutorStub.Action.Borrow,
            LoopExecutorStub.Action.Repay,
            LoopExecutorStub.Action.WithdrawPart,
            LoopExecutorStub.Action.Release
        ];
        for (uint256 i; i < actions.length; ++i) {
            executor.set(actions[i], 1e16, address(0));
            vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
            executor.act(alice, key, DEBT_RESERVE);
        }
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, bob));
        adapter.repayForLoop(alice, key, DEBT_RESERVE, 1e16);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, bob));
        adapter.addForLoop(alice, key, DEBT_RESERVE, 1, 1);
    }

    /// @notice The authorization ends with the call that opened it.
    /// @dev Each call below is its own top-level call, which does not share transient storage with the one before, so
    /// this alone does not show that the adapter clears it: `test_authorization_cannotBeReusedLaterInTheSameTransaction`
    /// does.
    function test_authorization_isClearedWhenTheCallReturns() public {
        executor.set(LoopExecutorStub.Action.Repay, 1e16, address(0));
        _deleverage();
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        executor.act(alice, key, DEBT_RESERVE);

        _loop();
        executor.set(LoopExecutorStub.Action.Borrow, 1e16, address(0));
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        executor.act(alice, key, DEBT_RESERVE);
    }

    /// @notice Attack: a contract wallet runs a loop call and, later in the same transaction, the executor calls back
    /// again with the authorization the finished call opened. Each kind of call must leave nothing open behind it: no
    /// second repayment, no removal of liquidity, no release of the NFT, no borrow.
    /// @dev The calls go through one `batch` call: a test's separate calls do not share transient storage, so a check
    /// made from the test contract after the call returns passes whether or not the adapter clears the authorization.
    function test_authorization_cannotBeReusedLaterInTheSameTransaction() public {
        BatchWallet wallet = new BatchWallet();
        bytes32 k = _mint(address(wallet), FULL_LOWER, FULL_UPPER, 1e18);
        _one(wallet, address(pm), abi.encodeCall(pm.setApprovalForAll, (address(vault), true)));
        _one(wallet, address(adapter), abi.encodeCall(adapter.pledge, (k)));
        _one(wallet, address(adapter), abi.encodeCall(adapter.borrow, (FULL, DEBT_RESERVE, 1e17, address(wallet))));
        address account = adapter.accountOf(address(wallet), FULL);
        ILoopExecutor.Step[] memory noSteps = new ILoopExecutor.Step[](0);
        bytes memory deleverage = abi.encodeCall(adapter.deleverage, (k, address(hook), FULL, DEBT_RESERVE, noUnwind));
        bytes memory close = abi.encodeCall(adapter.close, (k, address(hook), FULL, DEBT_RESERVE, noUnwind));
        bytes memory loop = abi.encodeCall(adapter.loop, (k, address(hook), FULL, DEBT_RESERVE, noSteps, noLimits));
        bytes memory act = abi.encodeCall(executor.act, (address(wallet), k, DEBT_RESERVE));
        bytes memory refused = abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor));

        // The batch itself works: a deleverage alone lands, and its executor repays inside the call.
        executor.set(LoopExecutorStub.Action.Repay, 1e16, address(0));
        _one(wallet, address(adapter), deleverage);
        assertEq(spoke.debt(account, DEBT_RESERVE), 1e17 - 1e16, "repaid inside the call");

        // After a deleverage: a second repayment, then a removal of liquidity.
        vm.expectRevert(refused);
        _then(wallet, deleverage, LoopExecutorStub.Action.Repay, 1e16, act);
        vm.expectRevert(refused);
        _then(wallet, deleverage, LoopExecutorStub.Action.WithdrawPart, 1e17, act);
        // After a close: the release of the NFT.
        vm.expectRevert(refused);
        _then(wallet, close, LoopExecutorStub.Action.Release, 0, act);
        // After a loop: a borrow.
        executor.set(LoopExecutorStub.Action.None, 0, address(0));
        vm.expectRevert(refused);
        _then(wallet, loop, LoopExecutorStub.Action.Borrow, 1e16, act);

        assertEq(spoke.debt(account, DEBT_RESERVE), 1e17 - 1e16, "debt unchanged");
        assertEq(vault.getPosition(k).account, account, "still pledged");
        assertEq(vault.getPosition(k).liquidity, 1e18, "liquidity untouched");
    }

    function _one(
        BatchWallet wallet,
        address target,
        bytes memory data
    ) internal {
        address[] memory targets = new address[](1);
        bytes[] memory calls = new bytes[](1);
        (targets[0], calls[0]) = (target, data);
        wallet.batch(targets, calls);
    }

    /// @dev One transaction of the wallet: the loop call, then the executor is told what to try and calls back.
    function _then(
        BatchWallet wallet,
        bytes memory loopCall,
        LoopExecutorStub.Action action,
        uint256 amount,
        bytes memory act
    ) internal {
        address[] memory targets = new address[](3);
        bytes[] memory calls = new bytes[](3);
        (targets[0], calls[0]) = (address(adapter), loopCall);
        (targets[1], calls[1]) = (address(executor), abi.encodeCall(executor.set, (action, amount, address(0))));
        (targets[2], calls[2]) = (address(executor), act);
        wallet.batch(targets, calls);
    }

    /// @notice An open call covers the wallet that made it and the reserve it named, nobody else's account.
    function test_authorization_coversOnlyTheCallingWallet() public {
        bytes32 bobKey = _mint(bob, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(bob, bobKey);
        executor.set(LoopExecutorStub.Action.Borrow, 1e16, bob);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        adapter.loop(key, address(hook), FULL, DEBT_RESERVE, new ILoopExecutor.Step[](0), noLimits);
        assertEq(spoke.debt(adapter.accountOf(bob, FULL), DEBT_RESERVE), 0);
    }

    // ─── Which executor ───

    /// @notice The call is opened only for the executor of the pool's own approved hook, the one the caller expects.
    function test_loop_refusesAnUnapprovedOrUnexpectedHook() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, POOL, address(0xBAD)));
        adapter.deleverage(key, address(0xBAD), FULL, DEBT_RESERVE, noUnwind);

        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.UnexpectedLoopMarket.selector, CUSTOM, FULL));
        adapter.close(key, address(hook), CUSTOM, DEBT_RESERVE, noUnwind);
        vm.stopPrank();

        _poolHook(address(hook), false);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, POOL, address(hook)));
        adapter.deleverage(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
    }

    /// @notice An approved hook naming an executor built for another adapter or another hook is refused.
    function test_loop_refusesAnExecutorBuiltForAnotherAdapterOrHook() public {
        hook.setExecutor(address(new LoopExecutorStub(address(0xADA), address(hook), usdc)));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, POOL, address(hook)));
        adapter.deleverage(key, address(hook), FULL, DEBT_RESERVE, noUnwind);

        hook.setExecutor(address(new LoopExecutorStub(address(adapter), address(0xBAD), usdc)));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, POOL, address(hook)));
        adapter.close(key, address(hook), FULL, DEBT_RESERVE, noUnwind);
    }

    /// @notice A loop needs an active market; unwinding a position of a paused market stays open.
    function test_loop_refusedOnAnInactiveMarket_unwindStaysOpen() public {
        vm.mockCall(address(rm), abi.encodeWithSelector(rm.getMarket.selector, FULL), abi.encode(_inactiveFull()));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.MarketNotActive.selector, FULL));
        adapter.loop(key, address(hook), FULL, DEBT_RESERVE, new ILoopExecutor.Step[](0), noLimits);

        executor.set(LoopExecutorStub.Action.Repay, 1e17, address(0));
        _deleverage();
        assertEq(_debt(), 0);
    }

    function _inactiveFull() internal view returns (IRiskModule.Market memory m) {
        m = rm.getMarket(FULL);
        m.active = false;
    }

    // ─── Router suffix ───

    /// @notice The router names its caller in the last 20 bytes of the calldata; `multicall` passes that suffix on to
    /// each batched call, so the whole batch acts for that wallet.
    function test_multicall_fromTheRouterActsForTheSuffixedWallet() public {
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (_mint(bob, -500, 500, 1e18)));
        calls[1] = abi.encodeCall(IAaveAdapter.pledge, (_mint(bob, -500, 500, 1e18)));

        vm.prank(ROUTER);
        (bool ok,) = address(adapter).call(abi.encodePacked(abi.encodeCall(adapter.multicall, (calls)), bob));
        assertTrue(ok);
        address account = adapter.accountOf(bob, CUSTOM);
        assertEq(vault.positionsOf(account).length, 2, "both pledged for the suffixed wallet");
        assertEq(adapter.accountOf(ROUTER, CUSTOM), address(0), "none for the router itself");
    }

    /// @notice Anyone else's suffix is ignored: a caller cannot act for a wallet by appending its address.
    function test_multicall_ignoresASuffixFromAnyoneButTheRouter() public {
        bytes32 bobKey = _mint(bob, -500, 500, 1e18);
        bytes[] memory calls = new bytes[](1);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (bobKey));

        vm.prank(carol);
        (bool ok,) = address(adapter).call(abi.encodePacked(abi.encodeCall(adapter.multicall, (calls)), bob));
        assertFalse(ok, "carol cannot pledge bob's NFT");
        assertEq(pm.ownerOf(uint256(bobKey)), bob);
        assertEq(adapter.accountOf(bob, CUSTOM), address(0));
    }
}
