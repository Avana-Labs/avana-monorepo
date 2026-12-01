// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig,
    StableFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    VolatileFeeConfig,
    VolatileFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {UniswapV4PoolKey} from "../dependencies/uniswap-v4/IUniswapV4PoolManager.sol";

/// @title ILoopHook
/// @notice Avana's Uniswap v4 hook for Loop pools: it admits only liquidity inside an active Avana market's band, records
/// the liquidity the PositionManager adds to each NFT for its executor, and prices every swap with Uniswap Labs' dynamic
/// fee for the pool's mode: StablePair for a pegged pair, VolatilePair for any other.
/// @dev Every Loop pool has a dynamic fee and one mode, set by governance before the pool is registered. The fee
/// functions are Uniswap Labs' StablePairHook and VolatilePairHook (github.com/Uniswap/v4-hooks-public at `d75a8bf`,
/// MIT, audited by OpenZeppelin): their fee libraries unchanged, and their per-pool configuration, state and swap
/// logic carried over line for line. Loops, deleverages and closes run in the hook's executor (`ILoopExecutor`). The
/// design record is `contracts/design/loop-hook.md`.
interface ILoopHook {
    /// @notice A pool's fee mode; `None` until governance configures it.
    enum FeeMode {
        None,
        Stable,
        Volatile
    }

    /// @notice A constructor argument is not a contract, the executor names another hook or adapter, the adapter's
    /// LPVault uses another PoolManager, or the temporary-fee block gap is zero.
    error InvalidDeployment();
    /// @notice A liquidity add outside an active Avana market of this exact pool or outside the market's band.
    error IneligibleRange(bytes32 pool, uint256 marketId, int24 tickLower, int24 tickUpper);
    /// @notice The key is not a dynamic-fee pool of this hook, or a pool has no fee mode.
    error InvalidFeePolicy(bytes32 pool);
    /// @notice A routed debt asset cannot be the zero address (native ETH).
    error InvalidRoutedDebtAsset(address asset);

    /// @notice Governance approved or revoked `asset` as a routed debt asset of this hook's loops.
    event RoutedDebtAssetApproval(address indexed asset, bool approved);

    /// @notice Approves or revokes `asset` as a debt asset the executor may route into a Loop pool's two tokens (GHO
    /// first). Restricted to the governance role.
    /// @dev A loop whose debt reserve is not one of the pool's tokens borrows only an approved asset. Deleverages and
    /// closes do not read the list: they only lower risk.
    function setRoutedDebtAssetApproval(
        address asset,
        bool approved
    ) external;

    /// @notice Revokes `asset` as a routed debt asset at once. Restricted to the tighten role (revoke-only).
    function revokeRoutedDebtAsset(
        address asset
    ) external;

    /// @notice Whether a loop may borrow `asset` and route it into a Loop pool's two tokens.
    function isRoutedDebtAsset(
        address asset
    ) external view returns (bool approved);

    /// @notice Sets a dynamic-fee pool of this hook to the StablePair fee. Restricted.
    /// @dev Validates `config` as `StableFeeConfiguration` does (`IStableFeeConfiguration` errors), resets the pool's
    /// fee state and emits `IStableFeeConfiguration.FeeConfigUpdated`, as it does. Callable before the pool is registered, so a registered pool always has a fee.
    function setStableFeeConfig(
        UniswapV4PoolKey calldata key,
        StableFeeConfig calldata config
    ) external;

    /// @notice Sets a dynamic-fee pool of this hook to the VolatilePair fee. Restricted.
    /// @dev Validates `config` as `VolatileFeeConfiguration` does (`IVolatileFeeConfiguration` errors), resets the
    /// pool's fee state to neutral and emits `IVolatileFeeConfiguration.FeeConfigUpdated`, as it does. The first swap of
    /// each block of a VolatilePair pool emits `IVolatilePairHook.FeeStateUpdated`, as VolatilePairHook does.
    function setVolatileFeeConfig(
        UniswapV4PoolKey calldata key,
        VolatileFeeConfig calldata config
    ) external;

    /// @notice The LP fee, in pips, the next swap of `pool` in direction `zeroForOne` pays now: the same computation
    /// `beforeSwap` applies (`getFee` of Uniswap's hooks for one direction).
    /// @dev The LP fee only: a v4 protocol fee, when the PoolManager charges one, comes on top of it. Reverts
    /// `InvalidFeePolicy` for a pool without a fee mode.
    function quoteFee(
        bytes32 pool,
        bool zeroForOne
    ) external view returns (uint24 fee);

    /// @notice A pool's fee mode.
    function feeMode(
        bytes32 pool
    ) external view returns (FeeMode mode);

    /// @notice A StablePair pool's configuration and state; zeros for a pool in another mode.
    function stableFee(
        bytes32 pool
    ) external view returns (StableFeeConfig memory config, StableFeeState memory state);

    /// @notice A VolatilePair pool's configuration and state; zeros for a pool in another mode.
    function volatileFee(
        bytes32 pool
    ) external view returns (VolatileFeeConfig memory config, VolatileFeeState memory state);

    /// @notice Liquidity the canonical PositionManager has added to `positionKey` in `pool` so far in this
    /// transaction; the executor checks each top-up against its change.
    function observedLiquidity(
        bytes32 pool,
        bytes32 positionKey
    ) external view returns (uint256 liquidity);

    /// @notice The executor of this hook's loops, deleverages and closes.
    function EXECUTOR() external view returns (address executor);

    /// @notice The AaveAdapter of the pools' markets.
    function ADAPTER() external view returns (address adapter);

    /// @notice Most blocks after the previous block open at which VolatilePair's temporary fee still applies (Uniswap's
    /// `maxTempFeeBlockGap`, set per chain).
    function MAX_TEMP_FEE_BLOCK_GAP() external view returns (uint256 blocks);
}
