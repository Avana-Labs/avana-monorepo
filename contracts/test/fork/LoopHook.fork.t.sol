// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {LoopHookTestBase} from "../utils/LoopHookTestBase.sol";
import {ForkConstants} from "../utils/fixtures/ForkConstants.sol";
import {IV4TestPositionManager, V4PoolActor} from "../utils/fixtures/UniswapV4WorldFixture.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Vm} from "forge-std/Vm.sol";

/// @title LoopHookForkTest
/// @notice The LoopHook against Ethereum's own Uniswap v4 deployment at the pinned fork block: the PoolManager, the
/// PositionManager, Permit2 and the Universal Router 2.0 whose `V4_SWAP` ABI the hook encodes. A loop, a deleverage and
/// a close run their swaps through the canonical router, and the loop's swap pays the quoted StablePair fee there.
/// @dev Aave V4 and the Avana contracts are deployed on the fork from the pinned builds; the pool tokens are fresh test
/// tokens, so the pools are new pools on the canonical PoolManager. Skips without `RPC_MAINNET`.
contract LoopHookForkTest is LoopHookTestBase {
    address internal constant POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;
    address internal constant POSITION_MANAGER = 0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant UNIVERSAL_ROUTER = 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af;

    function _world() internal override {
        string memory rpc = vm.envOr("RPC_MAINNET", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc, ForkConstants.mainnetForkBlock());
        pm = IPoolManager(POOL_MANAGER);
        posm = IV4TestPositionManager(POSITION_MANAGER);
        permit2 = PERMIT2;
        v4Actor = new V4PoolActor(pm);
    }

    function _router() internal view override returns (address) {
        require(UNIVERSAL_ROUTER.code.length != 0, "no Universal Router at the fork block");
        return UNIVERSAL_ROUTER;
    }

    function test_fork_loopSwapsThroughTheUniversalRouter() public {
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), _limits());
        assertEq(t.borrowed, 2000e18);
        assertEq(t.swappedIn, 1000e18);
        assertGe(t.swappedOut, 960e18);
        assertEq(vault.getPosition(position).liquidity, INITIAL_LIQUIDITY + t.liquidityAdded);
        assertEq(token0.balanceOf(address(executor)), 0);
        assertEq(token1.balanceOf(address(executor)), 0);
    }

    function test_fork_deleverageAndCloseSwapThroughTheUniversalRouter() public {
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), _limits());
        uint256 debtBefore = spoke.getUserTotalDebt(debtReserve, account);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory d =
            adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(500e18, 300e18));
        assertGt(d.swappedOut, 280e18);
        assertLt(d.finalDebt, debtBefore - 500e18);
        ILoopExecutor.Unwind memory u = _unwindQuote(type(uint256).max, 900e18);
        u.maxFinalDebt = 0;
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory c = adapter.close(position, address(hook), MARKET, debtReserve, u);
        assertTrue(c.closed);
        assertEq(spoke.getUserTotalDebt(debtReserve, account), 0);
        assertEq(IERC721(POSITION_MANAGER).ownerOf(uint256(position)), alice);
    }

    /// @notice The loop's own swap through the canonical router pays exactly the fee `quoteFee` showed.
    function test_fork_loopSwapPaysTheQuotedFee() public {
        uint24 quoted = hook.quoteFee(_poolId(pool), true);
        vm.recordLogs();
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), _limits());
        bytes32 swapTopic = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == POOL_MANAGER && logs[i].topics[0] == swapTopic) {
                (,,,,, uint24 fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                assertEq(address(uint160(uint256(logs[i].topics[2]))), UNIVERSAL_ROUTER, "the router swapped");
                assertEq(fee, quoted);
                return;
            }
        }
        revert("no swap");
    }
}
