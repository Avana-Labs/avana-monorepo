// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev A loop hook that names its executor.
contract LoopAuthTestHook {
    address public EXECUTOR;

    function setExecutor(
        address executor
    ) external {
        EXECUTOR = executor;
    }
}

/// @dev An executor that uses the authorization the adapter opens for it: a borrow in a loop, a repayment in an unwind.
/// `borrowAgain` and `repayAgain` try the same calls after the adapter's call has returned.
contract LoopAuthTestExecutor {
    address public immutable ADAPTER;
    address public immutable HOOK;
    address public immutable DEBT_ASSET;
    uint256 public drawn;
    uint256 public repaid;

    constructor(
        address adapter,
        address hook,
        address debtAsset
    ) {
        (ADAPTER, HOOK, DEBT_ASSET) = (adapter, hook, debtAsset);
    }

    function loop(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Step[] calldata,
        ILoopExecutor.Limits calldata
    ) external returns (ILoopExecutor.Totals memory totals) {
        drawn = IAaveAdapter(ADAPTER).borrowForLoop(wallet, positionKey, reserveId, 1e17);
        totals.borrowed = drawn;
    }

    function unwind(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata,
        bool
    ) external returns (ILoopExecutor.UnwindTotals memory totals) {
        IERC20(DEBT_ASSET).approve(ADAPTER, type(uint256).max);
        repaid = IAaveAdapter(ADAPTER).repayForLoop(wallet, positionKey, reserveId, 1e16);
        totals.repaid = repaid;
    }

    function borrowAgain(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId
    ) external {
        IAaveAdapter(ADAPTER).borrowForLoop(wallet, positionKey, reserveId, 1e17);
    }

    function repayAgain(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId
    ) external {
        IAaveAdapter(ADAPTER).repayForLoop(wallet, positionKey, reserveId, 1e16);
    }
}

/// @dev A wallet contract that runs a loop, deleverage or close and then, in the same call (one transaction, so the
/// transient slot is still live), has the executor try again. Returns the executor's revert data; empty if it succeeded.
contract LoopAuthTestWallet {
    function loopThenBorrow(
        IAaveAdapter adapter,
        LoopAuthTestExecutor executor,
        bytes32 key,
        uint256 marketId,
        uint256 reserveId
    ) external returns (bytes memory err) {
        ILoopExecutor.Limits memory limits;
        adapter.loop(key, executor.HOOK(), marketId, reserveId, new ILoopExecutor.Step[](0), limits);
        try executor.borrowAgain(address(this), key, reserveId) {}
        catch (bytes memory e) {
            err = e;
        }
    }

    function unwindThenRepay(
        IAaveAdapter adapter,
        LoopAuthTestExecutor executor,
        bytes32 key,
        uint256 marketId,
        uint256 reserveId,
        bool closing
    ) external returns (bytes memory err) {
        ILoopExecutor.Unwind memory params;
        if (closing) adapter.close(key, executor.HOOK(), marketId, reserveId, params);
        else adapter.deleverage(key, executor.HOOK(), marketId, reserveId, params);
        try executor.repayAgain(address(this), key, reserveId) {}
        catch (bytes memory e) {
            err = e;
        }
    }
}

/// @notice The authorization `loop`, `deleverage` and `close` open for the pool's executor lasts for that call only:
/// once the call returns, the executor can no longer borrow or repay for the wallet, even in the same transaction.
contract AaveAdapterLoopAuthorizationUnitTest is AaveAdapterTestBase {
    LoopAuthTestHook internal hook;
    LoopAuthTestExecutor internal executor;
    LoopAuthTestWallet internal wallet;
    bytes32 internal key;

    function setUp() public override {
        super.setUp();
        hook = new LoopAuthTestHook();
        executor = new LoopAuthTestExecutor(address(adapter), address(hook), address(usdc));
        hook.setExecutor(address(executor));
        wallet = new LoopAuthTestWallet();
        UniswapV4PoolKey memory poolKey;
        poolKey.hooks = address(hook);
        vm.mockCall(address(vault), abi.encodeCall(IUniswapV4Integration.poolKey, (POOL)), abi.encode(poolKey));
        vm.mockCall(
            address(vault), abi.encodeCall(IUniswapV4Integration.isApprovedHook, (address(hook))), abi.encode(true)
        );
        vm.prank(address(wallet));
        pm.setApprovalForAll(address(vault), true);
        key = _mint(address(wallet), FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(address(wallet), key);
    }

    function _noAuthorization() internal view returns (bytes memory) {
        return abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor));
    }

    function test_loop_authorizesTheExecutorOnlyDuringTheCall() public {
        bytes memory err = wallet.loopThenBorrow(adapter, executor, key, FULL, DEBT_RESERVE);
        assertEq(executor.drawn(), 1e17, "the executor borrowed during the loop");
        assertEq(err, _noAuthorization(), "and not after it");
    }

    function test_deleverage_authorizesTheExecutorOnlyDuringTheCall() public {
        vm.prank(address(wallet));
        adapter.borrow(FULL, DEBT_RESERVE, 2e17, address(wallet));
        usdc.mint(address(executor), 1e18);
        bytes memory err = wallet.unwindThenRepay(adapter, executor, key, FULL, DEBT_RESERVE, false);
        assertEq(executor.repaid(), 1e16, "the executor repaid during the deleverage");
        assertEq(err, _noAuthorization(), "and not after it");
    }

    function test_close_authorizesTheExecutorOnlyDuringTheCall() public {
        vm.prank(address(wallet));
        adapter.borrow(FULL, DEBT_RESERVE, 2e17, address(wallet));
        usdc.mint(address(executor), 1e18);
        bytes memory err = wallet.unwindThenRepay(adapter, executor, key, FULL, DEBT_RESERVE, true);
        assertEq(executor.repaid(), 1e16, "the executor repaid during the close");
        assertEq(err, _noAuthorization(), "and not after it");
    }

    function test_borrowForLoop_refusedWithNoOpenCall() public {
        vm.prank(address(executor));
        vm.expectRevert(_noAuthorization());
        adapter.borrowForLoop(address(wallet), key, DEBT_RESERVE, 1e17);
    }

    function test_repayForLoop_refusedWithNoOpenCall() public {
        vm.prank(address(executor));
        vm.expectRevert(_noAuthorization());
        adapter.repayForLoop(address(wallet), key, DEBT_RESERVE, 1e16);
    }
}
