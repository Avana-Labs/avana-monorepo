// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UniswapV4PoolKey} from "../dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {ILPVault} from "./ILPVault.sol";

/// @title IUniswapV4Integration
/// @notice The Uniswap v4 LPVault: custody of PositionManager positions of registered v4 pools, hookless or on a hook
/// of the governance-approved list, keyed by `bytes32(tokenId)`; a pool is named by its `PoolId`, whose key must be
/// registered first.
/// @dev A native leg is wrapped by the PositionManager, so the market's token0 is the wrapped native token.
interface IUniswapV4Integration is ILPVault {
    /// @notice The pool has a hook (`registerPool`) or a hook off the approved list (`registerHookedPool`), or is not
    /// initialized.
    error UnsupportedPool(bytes32 poolId);
    /// @notice The hook is not a contract, or its address flags allow a remove-liquidity callback or a returned delta.
    error InvalidHook(address hook);

    /// @notice A pool key was registered under its `PoolId`.
    event PoolRegistered(bytes32 indexed poolId, address currency0, address currency1, uint24 fee, int24 tickSpacing);
    /// @notice A hook was added to or removed from the approved-hook list.
    event HookApprovalSet(address indexed hook, bool approved);

    /// @notice Registers a hookless, initialized pool's key so a market can be listed on its `PoolId`.
    /// @dev Permissionless and idempotent: the `PoolId` is the key's hash. Reverts `UnsupportedPool`.
    /// @return poolId `keccak256(abi.encode(key))`.
    function registerPool(
        UniswapV4PoolKey calldata key
    ) external returns (bytes32 poolId);

    /// @notice Registers the exact key of an initialized pool whose hook is on the approved-hook list.
    /// @dev Restricted (governance). Reverts `UnsupportedPool` for a hook off the list or an uninitialized pool, and
    /// `InvalidHook` for a hook whose flags allow a remove-liquidity callback or a returned delta. A hooked pool must
    /// have a dynamic fee (`UnsupportedPool` otherwise) and registers only once its hook quotes a fee for it
    /// (`ILoopHook.quoteFee`), so a listed hooked pool always swaps.
    /// @return poolId `keccak256(abi.encode(key))`.
    function registerHookedPool(
        UniswapV4PoolKey calldata key
    ) external returns (bytes32 poolId);

    /// @notice Adds `hook` to, or removes it from, the approved-hook list.
    /// @dev Restricted (governance). Approval reverts `InvalidHook` for a hook that is not a contract or whose address
    /// flags allow a remove-liquidity callback or a returned delta. A removal stops new registrations and every
    /// `AaveAdapter.loop`, `deleverage` and `close` through the hook; pledged positions keep their withdraw, repay and
    /// liquidation paths, which no approved hook can block.
    function setHookApproval(
        address hook,
        bool approved
    ) external;

    /// @notice Removes `hook` from the approved-hook list at once.
    /// @dev Restricted (the tighten role, which the risk steward holds with no delay). It only removes, with the effect of
    /// `setHookApproval(hook, false)`; adding a hook stays with governance.
    function revokeHook(
        address hook
    ) external;

    /// @notice Whether `hook` is on the approved-hook list.
    function isApprovedHook(
        address hook
    ) external view returns (bool approved);

    /// @notice Returns a registered pool key; `tickSpacing == 0` when none.
    function poolKey(
        bytes32 poolId
    ) external view returns (UniswapV4PoolKey memory key);

    /// @notice Returns the PoolManager.
    function POOL_MANAGER() external view returns (address poolManager);

    /// @notice Returns the PositionManager whose positions this LPVault holds.
    function POSITION_MANAGER() external view returns (address positionManager);
}
