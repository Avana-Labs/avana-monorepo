// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {ClTestToken} from "../utils/fixtures/ClPoolFixture.sol";
import {UniswapV4WorldFixture} from "../utils/fixtures/UniswapV4WorldFixture.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";

/// @dev A hook as `registerHookedPool` reads it: a fee quote.
contract QuotingHookStub {
    function quoteFee(
        bytes32,
        bool
    ) external pure returns (uint24) {
        return 3000;
    }
}

/// @notice What `registerHookedPool` accepts on the real PoolManager: only an approved hook, and only with the
/// dynamic-fee flag, checked before the hook is asked anything.
contract UniswapV4IntegrationHookedPoolTest is UniswapV4WorldFixture {
    uint24 internal constant DYNAMIC_FEE = 1 << 23;
    /// @dev An address with none of the hook flags the integration forbids.
    address internal constant HOOK = address(uint160(0xA7A7) << 16);

    UniswapV4Integration internal vault;
    ClTestToken internal t0;
    ClTestToken internal t1;

    function setUp() public {
        _deployV4World();
        (ClTestToken a, ClTestToken b, bool aIsToken0) = _sortedTokens("TKA", 18, "TKB", 18);
        (t0, t1) = aIsToken0 ? (a, b) : (b, a);
        vault = new UniswapV4Integration(address(new AccessManager(address(this))), address(posm));
        vm.etch(HOOK, address(new QuotingHookStub()).code);
        vault.setHookApproval(HOOK, true);
    }

    function _hookedKey(
        uint24 fee
    ) internal view returns (UniswapV4PoolKey memory k) {
        k = UniswapV4PoolKey({currency0: address(t0), currency1: address(t1), fee: fee, tickSpacing: 60, hooks: HOOK});
    }

    /// @notice Bug hunted: an approved hook on a static-fee pool. The hook's fee would never apply, so the pool is
    /// refused, and before the hook is called.
    function test_registerHookedPool_refusesAStaticFeePoolOfAnApprovedHook() public {
        UniswapV4PoolKey memory k = _hookedKey(3000);
        vm.expectCall(HOOK, abi.encodeWithSelector(QuotingHookStub.quoteFee.selector), 0);
        vm.expectRevert(
            abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, keccak256(abi.encode(k)))
        );
        vault.registerHookedPool(k);
        assertEq(vault.poolKey(keccak256(abi.encode(k))).hooks, address(0), "not registered");
    }

    /// @notice The dynamic-fee flag with any fee bits set is not the dynamic fee either.
    function test_registerHookedPool_refusesTheFlagWithFeeBits() public {
        UniswapV4PoolKey memory k = _hookedKey(DYNAMIC_FEE | 3000);
        vm.expectRevert(
            abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, keccak256(abi.encode(k)))
        );
        vault.registerHookedPool(k);
    }

    /// @notice The same key with the dynamic fee passes the fee check: the hook is asked for its quote, and the pool is
    /// then refused only because it was never initialized.
    function test_registerHookedPool_dynamicFeeReachesTheHooksQuote() public {
        UniswapV4PoolKey memory k = _hookedKey(DYNAMIC_FEE);
        bytes32 poolId = keccak256(abi.encode(k));
        vm.expectCall(HOOK, abi.encodeCall(QuotingHookStub.quoteFee, (poolId, true)), 1);
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, poolId));
        vault.registerHookedPool(k);
    }

    /// @notice Bug hunted: a hooked pool registered under the wrong id, so its market reads another pool's state. An
    /// initialized dynamic-fee pool of an approved hook is registered under the hash of its key, and nowhere else.
    function test_registerHookedPool_storesTheKeyUnderItsHash() public {
        UniswapV4PoolKey memory k = _hookedKey(DYNAMIC_FEE);
        bytes32 poolId = keccak256(abi.encode(k));
        (bool ok,) = address(pm)
            .call(
                abi.encodeWithSignature(
                    "initialize((address,address,uint24,int24,address),uint160)", k, uint160(1 << 96)
                )
            );
        assertTrue(ok, "pool initialized");

        vm.expectEmit(address(vault));
        emit IUniswapV4Integration.PoolRegistered(poolId, address(t0), address(t1), DYNAMIC_FEE, 60);
        bytes32 returned = vault.registerHookedPool(k);

        assertEq(returned, poolId);
        UniswapV4PoolKey memory stored = vault.poolKey(poolId);
        assertEq(stored.hooks, HOOK);
        assertEq(stored.currency0, address(t0));
        assertEq(stored.currency1, address(t1));
        assertEq(stored.fee, DYNAMIC_FEE);
        assertEq(vault.poolKey(bytes32(0)).currency1, address(0), "nothing under the zero id");
    }

    /// @notice A revoked hook is no longer approved, and approving it again takes the governance call.
    function test_revokeHook_clearsTheApproval() public {
        assertTrue(vault.isApprovedHook(HOOK));
        vm.expectEmit(address(vault));
        emit IUniswapV4Integration.HookApprovalSet(HOOK, false);
        vault.revokeHook(HOOK);
        assertFalse(vault.isApprovedHook(HOOK));
        vault.setHookApproval(HOOK, true);
        assertTrue(vault.isApprovedHook(HOOK));
    }

    /// @notice A hook whose approval was revoked can register no further pool, dynamic fee or not.
    function test_registerHookedPool_refusesARevokedHook() public {
        vault.revokeHook(HOOK);
        assertFalse(vault.isApprovedHook(HOOK));
        UniswapV4PoolKey memory k = _hookedKey(DYNAMIC_FEE);
        vm.expectCall(HOOK, abi.encodeWithSelector(QuotingHookStub.quoteFee.selector), 0);
        vm.expectRevert(
            abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, keccak256(abi.encode(k)))
        );
        vault.registerHookedPool(k);
    }

    /// @notice A hook that could run on a removal (flag bits 9 and 8) or return a delta (bits 3 to 0) could block or
    /// skim a withdrawal or a liquidation: it cannot be approved, and neither can an address without code.
    function test_setHookApproval_refusesAHookWithoutCodeOrWithARemovalFlag() public {
        address noCode = address(uint160(0xB0B0) << 16);
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, noCode));
        vault.setHookApproval(noCode, true);

        uint160[6] memory flags = [uint160(1 << 9), 1 << 8, 1 << 3, 1 << 2, 1 << 1, 1];
        for (uint256 i; i < flags.length; ++i) {
            address flagged = address(uint160(HOOK) | flags[i]);
            vm.etch(flagged, HOOK.code);
            vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, flagged));
            vault.setHookApproval(flagged, true);
            assertFalse(vault.isApprovedHook(flagged));
        }
    }
}
