// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig,
    StableFeeState
} from "../../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    VolatileFeeConfig,
    VolatileFeeState
} from "../../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {BaseHook} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/utils/BaseHook.sol";
import {IUniswapV4PoolManager} from "../../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopHook} from "../../../src/hooks/LoopHook.sol";
import {UniswapV4State} from "../../../src/integrations/UniswapV4State.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {BeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title LoopHookHarness
/// @notice LoopHook plus entry points a rule can call with plain values (certora/specs/LoopHook.spec,
/// test/halmos/LoopHookFee.halmos.t.sol): the pool ID of a key, `beforeSwap` and `beforeAddLiquidity` called with the
/// key's fields, the pool's price as the hook reads it, and the fee configuration and state of a pool as plain values.
/// @dev `validateHookAddress` is a no-op so the harness deploys at any address; the deployed hook's address flags are
/// checked by `04_DeployLoopHook` and its tests, not here. The callback wrappers keep BaseHook's `onlyPoolManager` and
/// reach the hook's own `_beforeSwap` and `_beforeAddLiquidity` through a self-call that builds the calldata `PoolKey`;
/// the self-call entries accept only the harness itself.
contract LoopHookHarness is LoopHook {
    /// @notice A self-call entry was called by another address than the harness.
    error NotSelf();

    constructor(
        IPoolManager manager,
        address adapter,
        address executor,
        uint256 maxTempFeeBlockGap,
        address authority
    ) LoopHook(manager, adapter, executor, maxTempFeeBlockGap, authority) {}

    /// @dev Deploys at any address; see the contract's `@dev`.
    function validateHookAddress(
        BaseHook
    ) internal pure override {}

    // ─── Keys ───

    /// @notice The pool ID LoopHook computes for the key (`keccak256(abi.encode(key))`).
    function poolIdOf(
        address currency0,
        address currency1,
        uint24 fee,
        int24 tickSpacing,
        address hooks
    ) external pure returns (bytes32) {
        return keccak256(abi.encode(_key(currency0, currency1, fee, tickSpacing, hooks)));
    }

    function _key(
        address currency0,
        address currency1,
        uint24 fee,
        int24 tickSpacing,
        address hooks
    ) private pure returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(currency0),
            currency1: Currency.wrap(currency1),
            fee: fee,
            tickSpacing: tickSpacing,
            hooks: IHooks(hooks)
        });
    }

    // ─── Callbacks with plain arguments ───

    /// @notice `beforeSwap(sender, key, params, "")` as the PoolManager calls it; the delta as its raw `int256`.
    function swapFee(
        address sender,
        address currency0,
        address currency1,
        uint24 fee,
        int24 tickSpacing,
        address hooks,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96
    ) external onlyPoolManager returns (bytes4 selector, int256 delta, uint24 lpFeeOverride) {
        return this.beforeSwapSelf(
            sender,
            _key(currency0, currency1, fee, tickSpacing, hooks),
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: sqrtPriceLimitX96
            }),
            ""
        );
    }

    /// @notice Self-call entry of `swapFee`: LoopHook's `_beforeSwap` on calldata.
    function beforeSwapSelf(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        bytes calldata hookData
    ) external returns (bytes4 selector, int256 delta, uint24 lpFeeOverride) {
        if (msg.sender != address(this)) revert NotSelf();
        BeforeSwapDelta d;
        (selector, d, lpFeeOverride) = _beforeSwap(sender, key, params, hookData);
        delta = BeforeSwapDelta.unwrap(d);
    }

    /// @notice `beforeAddLiquidity(sender, key, params, "")` as the PoolManager calls it.
    function addCheck(
        address sender,
        address currency0,
        address currency1,
        uint24 fee,
        int24 tickSpacing,
        address hooks,
        int24 tickLower,
        int24 tickUpper,
        int256 liquidityDelta,
        bytes32 salt
    ) external view onlyPoolManager returns (bytes4) {
        return this.beforeAddSelf(
            sender,
            _key(currency0, currency1, fee, tickSpacing, hooks),
            IPoolManager.ModifyLiquidityParams({
                tickLower: tickLower, tickUpper: tickUpper, liquidityDelta: liquidityDelta, salt: salt
            }),
            ""
        );
    }

    /// @notice Self-call entry of `addCheck`: LoopHook's `_beforeAddLiquidity` on calldata.
    function beforeAddSelf(
        address sender,
        PoolKey calldata key,
        IPoolManager.ModifyLiquidityParams calldata params,
        bytes calldata hookData
    ) external view returns (bytes4) {
        if (msg.sender != address(this)) revert NotSelf();
        return _beforeAddLiquidity(sender, key, params, hookData);
    }

    // ─── Plain views ───

    /// @notice The pool's square-root price as the hook reads it (`UniswapV4State.slot0` on the PoolManager).
    function poolPrice(
        bytes32 pool
    ) external view returns (uint160 sqrtPriceX96) {
        (sqrtPriceX96,) = UniswapV4State.slot0(IUniswapV4PoolManager(address(poolManager)), pool);
    }

    /// @notice A StablePair pool's fee state.
    function stableStateOf(
        bytes32 pool
    ) external view returns (uint40 decayingFeeE12, uint160 sqrtAmmPriceX96, uint40 blockNumber) {
        (, StableFeeState memory s) = this.stableFee(pool);
        return (s.decayingFeeE12, s.sqrtAmmPriceX96, s.blockNumber);
    }

    /// @notice A VolatilePair pool's fee state.
    function volatileStateOf(
        bytes32 pool
    )
        external
        view
        returns (uint40 blockNumber, uint160 sqrtPriceTopX96, uint24 askPermFeeE6, uint24 tempFeeE6, bool tempOnBid)
    {
        (, VolatileFeeState memory s) = this.volatileFee(pool);
        return (s.blockNumber, s.sqrtPriceTopX96, s.askPermFeeE6, s.tempFeeE6, s.tempOnBid);
    }

    /// @notice One word for a pool's fee mode and both configurations (not their states).
    function feeConfigOf(
        bytes32 pool
    ) external view returns (bytes32) {
        (StableFeeConfig memory stable,) = this.stableFee(pool);
        (VolatileFeeConfig memory volatile_,) = this.volatileFee(pool);
        return keccak256(abi.encode(this.feeMode(pool), stable, volatile_));
    }
}
