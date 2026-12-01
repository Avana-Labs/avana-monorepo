// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs
// The fee functions below (`_stableLoadPrice`, `_stableFee`, `_stableDecayingFee`, `_volatileTopOfBlock`, `_volatileFee`,
// the `beforeSwap` state writes and events, the configuration checks, resets and events) carry over Uniswap Labs' StablePairHook,
// StableFeeConfiguration, VolatilePairHook and VolatileFeeConfiguration (github.com/Uniswap/v4-hooks-public at
// d75a8bf5d69c5568741c1ae7973d0bc3dd27580e, MIT License, Copyright (c) 2026 Universal Navigation Inc., audited by
// OpenZeppelin) line for line, with Avana's storage in place of their ERC-7201 storage and `block.number` in place of
// `BlockNumberish` (the same value on Ethereum and Base). Their fee libraries are imported unchanged.

import {
    IStableFeeConfiguration,
    StableFeeConfig,
    StableFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    StableFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/libraries/StableFeeCalculation.sol";
import {
    IVolatileFeeConfiguration,
    VolatileFeeConfig,
    VolatileFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {
    IVolatilePairHook
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatilePairHook.sol";
import {
    RelativeMove
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/RelativeMoveLibrary.sol";
import {
    VolatileFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/VolatileFeeCalculation.sol";
import {BaseHook} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/utils/BaseHook.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {UniswapV4State} from "../integrations/UniswapV4State.sol";
import {IAaveAdapter} from "../interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../interfaces/ILoopHook.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../interfaces/IUniswapV4Integration.sol";
import {AccessManaged} from "@openzeppelin/contracts/access/manager/AccessManaged.sol";
import {TransientSlot} from "@openzeppelin/contracts/utils/TransientSlot.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";

/// @title LoopHook
/// @notice Avana's Uniswap v4 hook for Loop pools: admits liquidity only inside an active Avana market's band, records
/// the liquidity the PositionManager adds to each NFT, and prices each swap with Uniswap Labs' StablePair or
/// VolatilePair fee, chosen per pool.
/// @dev Not upgradeable. Its only admin calls are the two fee setters and the routed-debt-asset list (restricted). It
/// holds no tokens. Its address
/// carries exactly the before-add-liquidity, after-add-liquidity and before-swap flags; it has no remove-liquidity
/// callback and returns no delta. Loops, deleverages and closes run in `EXECUTOR`.
contract LoopHook is ILoopHook, BaseHook, AccessManaged {
    using TransientSlot for *;

    /// @dev Base of the transient slots of `observedLiquidity` (`keccak256("avana.loophook.observed")`).
    bytes32 private constant OBSERVED = keccak256("avana.loophook.observed");
    /// @dev `StableFeeConfiguration.MAX_OPTIMAL_FEE_E6` and `MAX_TARGET_MULTIPLIER`.
    uint256 private constant MAX_OPTIMAL_FEE_E6 = 1e4;
    uint256 private constant MAX_TARGET_MULTIPLIER = 100;

    /// @inheritdoc ILoopHook
    address public immutable override EXECUTOR;
    /// @inheritdoc ILoopHook
    address public immutable override ADAPTER;
    /// @inheritdoc ILoopHook
    uint256 public immutable override MAX_TEMP_FEE_BLOCK_GAP;
    /// @notice The RiskModule of the adapter's markets.
    IRiskModule public immutable RISK_MODULE;
    /// @notice The Uniswap v4 LPVault that holds the pledged NFTs.
    IUniswapV4Integration public immutable VAULT;
    /// @notice The canonical PositionManager whose adds the hook records.
    address public immutable POSITION_MANAGER;

    mapping(bytes32 pool => FeeMode mode) private _modes;
    mapping(bytes32 pool => StableFeeConfig config) private _stableConfigs;
    mapping(bytes32 pool => StableFeeState state) private _stableStates;
    mapping(bytes32 pool => VolatileFeeConfig config) private _volatileConfigs;
    mapping(bytes32 pool => VolatileFeeState state) private _volatileStates;
    mapping(address asset => bool approved) private _routedDebtAssets;

    /// @param manager The PoolManager.
    /// @param adapter The AaveAdapter of the Uniswap v4 LPVault's markets.
    /// @param executor The executor deployed for this hook's address.
    /// @param maxTempFeeBlockGap VolatilePair's temporary-fee block gap for this chain (1 on Ethereum).
    /// @param authority The AccessManager.
    // Each address must hold code, which a zero address does not.
    // forge-lint: disable-start(missing-zero-check)
    constructor(
        IPoolManager manager,
        address adapter,
        address executor,
        uint256 maxTempFeeBlockGap,
        address authority
    ) BaseHook(manager) AccessManaged(authority) {
        if (
            adapter.code.length == 0 || executor.code.length == 0 || maxTempFeeBlockGap == 0
                || ILoopExecutor(executor).HOOK() != address(this) || ILoopExecutor(executor).ADAPTER() != adapter
        ) revert InvalidDeployment();
        ADAPTER = adapter;
        EXECUTOR = executor;
        MAX_TEMP_FEE_BLOCK_GAP = maxTempFeeBlockGap;
        RISK_MODULE = IRiskModule(IAaveAdapter(adapter).RISK_MODULE());
        VAULT = IUniswapV4Integration(IAaveAdapter(adapter).LP_VAULT());
        if (VAULT.POOL_MANAGER() != address(manager)) revert InvalidDeployment();
        POSITION_MANAGER = VAULT.POSITION_MANAGER();
    }

    // forge-lint: disable-end(missing-zero-check)

    /// @notice Before and after add liquidity and before swap; nothing else and no returned delta.
    function getHookPermissions() public pure override returns (Hooks.Permissions memory permissions) {
        permissions.beforeAddLiquidity = true;
        permissions.afterAddLiquidity = true;
        permissions.beforeSwap = true;
    }

    // ─── Liquidity ───

    /// @dev A pledged NFT tops up in the market it was pledged to; any other position must route to an active market of
    /// this exact pool, and both ticks must lie inside that market's band.
    function _beforeAddLiquidity(
        address sender,
        PoolKey calldata key,
        IPoolManager.ModifyLiquidityParams calldata params,
        bytes calldata
    ) internal view override returns (bytes4) {
        bytes32 pool = keccak256(abi.encode(key));
        uint256 marketId = 0;
        if (sender == POSITION_MANAGER) marketId = VAULT.getPosition(params.salt).marketId;
        if (marketId == 0) marketId = RISK_MODULE.routeOf(pool, params.tickLower, params.tickUpper);
        IRiskModule.Market memory market = RISK_MODULE.getMarket(marketId);
        if (
            marketId == 0 || !market.active || market.pool != pool
                || !RISK_MODULE.isEligible(marketId, params.tickLower, params.tickUpper)
        ) revert IneligibleRange(pool, marketId, params.tickLower, params.tickUpper);
        return IHooks.beforeAddLiquidity.selector;
    }

    /// @dev Records, for this transaction, the liquidity the canonical PositionManager added to the NFT (its salt).
    function _afterAddLiquidity(
        address sender,
        PoolKey calldata key,
        IPoolManager.ModifyLiquidityParams calldata params,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) internal override returns (bytes4, BalanceDelta) {
        if (sender == POSITION_MANAGER) {
            TransientSlot.Uint256Slot slot = _observedSlot(keccak256(abi.encode(key)), params.salt).asUint256();
            slot.tstore(slot.tload() + SafeCast.toUint256(params.liquidityDelta));
        }
        return (IHooks.afterAddLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    /// @inheritdoc ILoopHook
    function observedLiquidity(
        bytes32 pool,
        bytes32 positionKey
    ) external view override returns (uint256) {
        return _observedSlot(pool, positionKey).asUint256().tload();
    }

    function _observedSlot(
        bytes32 pool,
        bytes32 positionKey
    ) private pure returns (bytes32) {
        return keccak256(abi.encode(OBSERVED, pool, positionKey));
    }

    // ─── Routed debt assets ───

    /// @inheritdoc ILoopHook
    function setRoutedDebtAssetApproval(
        address asset,
        bool approved
    ) external override restricted {
        if (asset == address(0)) revert InvalidRoutedDebtAsset(asset);
        _routedDebtAssets[asset] = approved;
        // Restricted to a governance role: the calls before this event are the AccessManager's check.
        // forge-lint: disable-next-line(reentrancy-events)
        emit RoutedDebtAssetApproval(asset, approved);
    }

    /// @inheritdoc ILoopHook
    function revokeRoutedDebtAsset(
        address asset
    ) external override restricted {
        _routedDebtAssets[asset] = false;
        // Restricted to the tighten role: the calls before this event are the AccessManager's check.
        // forge-lint: disable-next-line(reentrancy-events)
        emit RoutedDebtAssetApproval(asset, false);
    }

    /// @inheritdoc ILoopHook
    function isRoutedDebtAsset(
        address asset
    ) external view override returns (bool) {
        return _routedDebtAssets[asset];
    }

    // ─── Fee configuration ───

    /// @inheritdoc ILoopHook
    function setStableFeeConfig(
        UniswapV4PoolKey calldata key,
        StableFeeConfig calldata config
    ) external override restricted {
        bytes32 pool = _dynamicPool(key);
        // StableFeeConfiguration._updateFeeConfig.
        if (config.k == 0) revert IStableFeeConfiguration.InvalidK(config.k);
        if (config.optimalFeeE6 > MAX_OPTIMAL_FEE_E6) {
            revert IStableFeeConfiguration.InvalidOptimalFeeE6(config.optimalFeeE6);
        }
        if (config.targetMultiplier > MAX_TARGET_MULTIPLIER) {
            revert IStableFeeConfiguration.InvalidTargetMultiplier(config.targetMultiplier);
        }
        _validateReferenceSqrtPriceX96(config.referenceSqrtPriceX96);
        _clearFee(pool);
        // StableFeeConfiguration._resetFeeState.
        _stableStates[pool] = StableFeeState({
            // Uniswap's casts: the sentinel is 1e12 + 1 and block numbers stay below 2^40.
            // forge-lint: disable-start(unsafe-typecast)
            decayingFeeE12: uint40(StableFeeCalculation.UNDEFINED_DECAYING_FEE_E12),
            sqrtAmmPriceX96: 0,
            blockNumber: uint40(block.number)
            // forge-lint: disable-end(unsafe-typecast)
        });
        _stableConfigs[pool] = config;
        _modes[pool] = FeeMode.Stable;
        // Restricted to a governance role: the calls before this event are the AccessManager's check.
        // forge-lint: disable-next-line(reentrancy-events)
        emit IStableFeeConfiguration.FeeConfigUpdated(PoolId.wrap(pool), config);
    }

    /// @inheritdoc ILoopHook
    function setVolatileFeeConfig(
        UniswapV4PoolKey calldata key,
        VolatileFeeConfig calldata config
    ) external override restricted {
        bytes32 pool = _dynamicPool(key);
        // VolatileFeeConfiguration._updateFeeConfig.
        if (config.restingSpreadE6 == 0) revert IVolatileFeeConfiguration.RestingSpreadCannotBeZero();
        if (config.restingSpreadE6 > 2 * VolatileFeeCalculation.MAX_FEE_E6) {
            revert IVolatileFeeConfiguration.RestingSpreadTooLarge(config.restingSpreadE6);
        }
        _validateFractionE6(config.backrunCaptureFractionE6);
        if (config.maxSkewE6 > config.restingSpreadE6) {
            revert IVolatileFeeConfiguration.MaxSkewTooLarge(config.maxSkewE6, config.restingSpreadE6);
        }
        if (2 * uint256(config.maxSkewE6) < config.restingSpreadE6) {
            revert IVolatileFeeConfiguration.MaxSkewTooSmall(config.maxSkewE6, config.restingSpreadE6);
        }
        if (config.maxSkewE6 > VolatileFeeCalculation.MAX_FEE_E6) {
            revert IVolatileFeeConfiguration.MaxSkewAboveMaxFee(config.maxSkewE6);
        }
        if (config.maxSkewStepE6 > 2 * uint256(config.maxSkewE6) - config.restingSpreadE6) {
            revert IVolatileFeeConfiguration.MaxSkewStepTooLarge(
                config.maxSkewStepE6, config.maxSkewE6, config.restingSpreadE6
            );
        }
        if (config.maxMidFadeE6 > VolatileFeeCalculation.MAX_FEE_E6) {
            revert IVolatileFeeConfiguration.MaxMidFadeTooLarge(config.maxMidFadeE6);
        }
        _validateFractionE6(config.restoreFractionE6);
        _validateThresholdE6(config.backrunThresholdE6);
        _validateThresholdE6(config.restoreThresholdE6);
        _clearFee(pool);
        _volatileConfigs[pool] = config;
        // The ask perm fee resets to restingSpread / 2 (rounded down); blockNumber 0 makes the next swap, even in this
        // block, start fresh from the current pool price.
        _volatileStates[pool] = VolatileFeeState({
            blockNumber: 0, sqrtPriceTopX96: 0, askPermFeeE6: config.restingSpreadE6 / 2, tempFeeE6: 0, tempOnBid: false
        });
        _modes[pool] = FeeMode.Volatile;
        // Restricted to a governance role: the calls before this event are the AccessManager's check.
        // forge-lint: disable-next-line(reentrancy-events)
        emit IVolatileFeeConfiguration.FeeConfigUpdated(PoolId.wrap(pool), config);
    }

    /// @dev The `PoolId` of a dynamic-fee pool of this hook; every Loop pool is one.
    function _dynamicPool(
        UniswapV4PoolKey calldata key
    ) private view returns (bytes32 pool) {
        pool = keccak256(abi.encode(key));
        if (key.hooks != address(this) || key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG) revert InvalidFeePolicy(pool);
    }

    /// @dev Drops the configuration and state of either mode, so a pool switching mode starts clean.
    function _clearFee(
        bytes32 pool
    ) private {
        delete _stableConfigs[pool];
        delete _stableStates[pool];
        delete _volatileConfigs[pool];
        delete _volatileStates[pool];
    }

    /// @dev `StableFeeConfiguration._validateReferenceSqrtPriceX96`: the optimal range stays within v4's price limits.
    function _validateReferenceSqrtPriceX96(
        uint256 referenceSqrtPriceX96
    ) private pure {
        uint256 oneMinusMaxFee = StableFeeCalculation.ONE_E6 - MAX_OPTIMAL_FEE_E6;
        uint256 sqrtOneMinusMaxFeeE6 = FixedPointMathLib.sqrt(oneMinusMaxFee * StableFeeCalculation.ONE_E6);
        uint256 minBoundedReferenceSqrtPrice =
            (uint256(TickMath.MIN_SQRT_PRICE) * StableFeeCalculation.ONE_E6 + sqrtOneMinusMaxFeeE6 - 1)
                / sqrtOneMinusMaxFeeE6;
        uint256 maxBoundedReferenceSqrtPrice =
            uint256(TickMath.MAX_SQRT_PRICE) * sqrtOneMinusMaxFeeE6 / StableFeeCalculation.ONE_E6;
        if (
            referenceSqrtPriceX96 < minBoundedReferenceSqrtPrice
                || referenceSqrtPriceX96 >= maxBoundedReferenceSqrtPrice
        ) {
            revert IStableFeeConfiguration.InvalidReferenceSqrtPriceX96(referenceSqrtPriceX96);
        }
    }

    /// @dev `VolatileFeeConfiguration._validateFractionE6`.
    function _validateFractionE6(
        uint24 fractionE6
    ) private pure {
        if (fractionE6 > VolatileFeeCalculation.ONE_E6) revert IVolatileFeeConfiguration.FractionTooLarge(fractionE6);
    }

    /// @dev `VolatileFeeConfiguration._validateThresholdE6`.
    function _validateThresholdE6(
        uint24 thresholdE6
    ) private pure {
        if (thresholdE6 >= VolatileFeeCalculation.ONE_E6) {
            revert IVolatileFeeConfiguration.ThresholdTooLarge(thresholdE6);
        }
    }

    // ─── Fees ───

    /// @inheritdoc ILoopHook
    function quoteFee(
        bytes32 pool,
        bool zeroForOne
    ) external view override returns (uint24) {
        FeeMode mode = _modes[pool];
        if (mode == FeeMode.Stable) {
            (uint256 sqrtAmmPriceX96, bool isNewBlock) = _stableLoadPrice(pool);
            (uint256 lpFeeE12,) = _stableFee(pool, sqrtAmmPriceX96, isNewBlock, zeroForOne);
            return StableFeeCalculation.toFeeE6(lpFeeE12);
        }
        if (mode == FeeMode.Volatile) {
            (VolatileFeeState memory state, VolatileFeeConfig memory config, uint160 price,) = _volatileTopOfBlock(pool);
            return _volatileFee(state, config, price, zeroForOne);
        }
        revert InvalidFeePolicy(pool);
    }

    /// @inheritdoc ILoopHook
    function feeMode(
        bytes32 pool
    ) external view override returns (FeeMode) {
        return _modes[pool];
    }

    /// @inheritdoc ILoopHook
    function stableFee(
        bytes32 pool
    ) external view override returns (StableFeeConfig memory, StableFeeState memory) {
        return (_stableConfigs[pool], _stableStates[pool]);
    }

    /// @inheritdoc ILoopHook
    function volatileFee(
        bytes32 pool
    ) external view override returns (VolatileFeeConfig memory, VolatileFeeState memory) {
        return (_volatileConfigs[pool], _volatileStates[pool]);
    }

    /// @dev The pool's mode decides the fee: StablePairHook's or VolatilePairHook's `_beforeSwap`, state writes included.
    function _beforeSwap(
        address,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        bytes calldata
    ) internal override returns (bytes4, BeforeSwapDelta, uint24) {
        bytes32 pool = keccak256(abi.encode(key));
        FeeMode mode = _modes[pool];
        uint24 feeE6;
        if (mode == FeeMode.Stable) {
            (uint256 sqrtAmmPriceX96, bool isNewBlock) = _stableLoadPrice(pool);
            (uint256 lpFeeE12, uint256 decayingFeeE12) =
                _stableFee(pool, sqrtAmmPriceX96, isNewBlock, params.zeroForOne);
            // Only update the fee state on the first swap of a new block.
            if (isNewBlock) {
                StableFeeState storage state = _stableStates[pool];
                // Uniswap's casts: a fee in 1e12 precision and a block number fit 40 bits; the price came from slot0.
                // forge-lint: disable-start(unsafe-typecast)
                state.decayingFeeE12 = uint40(decayingFeeE12);
                state.sqrtAmmPriceX96 = uint160(sqrtAmmPriceX96);
                state.blockNumber = uint40(block.number);
                // forge-lint: disable-end(unsafe-typecast)
            }
            feeE6 = StableFeeCalculation.toFeeE6(lpFeeE12);
        } else if (mode == FeeMode.Volatile) {
            (VolatileFeeState memory state, VolatileFeeConfig memory config, uint160 price, bool isNewBlock) =
                _volatileTopOfBlock(pool);
            // Persists the top-of-block state on the first swap of a new block.
            if (isNewBlock) {
                _volatileStates[pool] = state;
                // Only the PoolManager calls `beforeSwap`; the call before this event is a static read of its price.
                // forge-lint: disable-start(reentrancy-events)
                emit IVolatilePairHook.FeeStateUpdated(
                    PoolId.wrap(pool),
                    state.blockNumber,
                    state.sqrtPriceTopX96,
                    state.askPermFeeE6,
                    config.restingSpreadE6 - state.askPermFeeE6,
                    state.tempFeeE6,
                    state.tempOnBid
                );
                // forge-lint: disable-end(reentrancy-events)
            }
            feeE6 = _volatileFee(state, config, price, params.zeroForOne);
        } else {
            revert InvalidFeePolicy(pool);
        }
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, feeE6 | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    // ─── StablePair (StablePairHook) ───

    /// @dev `StablePairHook._loadPrice`: the block's first swap reads the pool price; later swaps in the block use it.
    function _stableLoadPrice(
        bytes32 pool
    ) private view returns (uint256 sqrtAmmPriceX96, bool isNewBlock) {
        StableFeeState storage state = _stableStates[pool];
        // Use the start-of-block price to prevent a swap-splitting advantage, or a fresh price after a reset.
        isNewBlock = block.number > state.blockNumber || state.sqrtAmmPriceX96 == 0;
        if (isNewBlock) (sqrtAmmPriceX96,) = UniswapV4State.slot0(IUniswapV4PoolManager(address(poolManager)), pool);
        else sqrtAmmPriceX96 = state.sqrtAmmPriceX96;
    }

    /// @dev `StablePairHook._getFee`: the LP fee for one direction and the decaying fee to persist.
    function _stableFee(
        bytes32 pool,
        uint256 sqrtAmmPriceX96,
        bool isNewBlock,
        bool zeroForOne
    ) private view returns (uint256 lpFeeE12, uint256 decayingFeeE12) {
        StableFeeConfig storage config = _stableConfigs[pool];
        uint256 sqrtReferencePriceX96 = config.referenceSqrtPriceX96;
        uint256 optimalFeeE6 = config.optimalFeeE6;
        uint256 priceRatioX96 = StableFeeCalculation.calculatePriceRatioX96(sqrtAmmPriceX96, sqrtReferencePriceX96);
        int256 closeBoundaryFeeE12 = StableFeeCalculation.calculateCloseBoundaryFee(priceRatioX96, optimalFeeE6);
        // Uniswap's name, kept so the code reads as StablePairHook's.
        // forge-lint: disable-next-line(mixed-case-variable)
        bool ammPriceBelowRP = sqrtAmmPriceX96 < sqrtReferencePriceX96;
        if (closeBoundaryFeeE12 <= 0) {
            // Inside the optimal range: every swapper gets the same pre-impact price at the range's edge.
            lpFeeE12 = StableFeeCalculation.calculateInsideOptimalRangeFee(
                priceRatioX96, optimalFeeE6, ammPriceBelowRP, zeroForOne
            );
            decayingFeeE12 = StableFeeCalculation.UNDEFINED_DECAYING_FEE_E12;
        } else {
            StableFeeState storage state = _stableStates[pool];
            if (isNewBlock) {
                uint256 farBoundaryFeeE12 = StableFeeCalculation.calculateFarBoundaryFee(priceRatioX96, optimalFeeE6);
                decayingFeeE12 = _stableDecayingFee(
                    config,
                    state,
                    // Positive in this branch.
                    // forge-lint: disable-next-line(unsafe-typecast)
                    [sqrtAmmPriceX96, sqrtReferencePriceX96, uint256(closeBoundaryFeeE12), farBoundaryFeeE12],
                    ammPriceBelowRP
                );
            } else {
                // Same block: reuse the decaying fee of the block's first swap.
                decayingFeeE12 = state.decayingFeeE12;
            }
            // Moving further from the reference pays nothing; toward it pays the decaying fee.
            lpFeeE12 = (ammPriceBelowRP == zeroForOne) ? 0 : decayingFeeE12;
        }
    }

    /// @dev `StablePairHook._calculateDecayingFee`; `p` is the AMM price, the reference price, the close boundary fee and
    /// the far boundary fee.
    function _stableDecayingFee(
        StableFeeConfig storage config,
        StableFeeState storage state,
        uint256[4] memory p,
        // Uniswap's name, kept so the code reads as StablePairHook's.
        // forge-lint: disable-next-line(mixed-case-variable)
        bool ammPriceBelowRP
    ) private view returns (uint256 decayingFeeE12) {
        uint256 previousSqrtAmmPriceX96 = state.sqrtAmmPriceX96;
        uint256 previousDecayingFeeE12 = state.decayingFeeE12;
        uint256 decayStartFeeE12;
        if (
            previousDecayingFeeE12 == StableFeeCalculation.UNDEFINED_DECAYING_FEE_E12
                || (previousSqrtAmmPriceX96 < p[1]) != ammPriceBelowRP
        ) {
            // The price just left the optimal range or jumped across the reference: start from the far boundary.
            decayStartFeeE12 = p[3];
        } else if (ammPriceBelowRP == (p[0] < previousSqrtAmmPriceX96)) {
            // The price moved further from the reference: keep the same pre-impact price.
            uint256 priceMovementRatioX96 = StableFeeCalculation.calculatePriceRatioX96(p[0], previousSqrtAmmPriceX96);
            decayStartFeeE12 =
                StableFeeCalculation.adjustPreviousFeeForPriceMovement(priceMovementRatioX96, previousDecayingFeeE12);
        } else if (previousDecayingFeeE12 > p[3]) {
            // The price moved toward the reference below the previous fee: cap at the new far boundary.
            decayStartFeeE12 = p[3];
        } else {
            decayStartFeeE12 = previousDecayingFeeE12;
        }
        uint256 targetFeeE12 = p[3] - p[2] * config.targetMultiplier / MAX_TARGET_MULTIPLIER;
        if (decayStartFeeE12 < targetFeeE12) decayStartFeeE12 = targetFeeE12;
        decayingFeeE12 = StableFeeCalculation.calculateDecayingFee(
            targetFeeE12,
            decayStartFeeE12,
            config.k,
            block.number > state.blockNumber ? block.number - state.blockNumber : 0
        );
    }

    // ─── VolatilePair (VolatilePairHook) ───

    /// @dev `VolatilePairHook._loadTopOfBlockState`: the stored state, advanced in memory to this block's skew and
    /// temporary fee on a new block.
    function _volatileTopOfBlock(
        bytes32 pool
    )
        private
        view
        returns (VolatileFeeState memory state, VolatileFeeConfig memory config, uint160 price, bool isNewBlock)
    {
        state = _volatileStates[pool];
        config = _volatileConfigs[pool];
        (price,) = UniswapV4State.slot0(IUniswapV4PoolManager(address(poolManager)), pool);
        // Block numbers stay below 2^40, as in VolatilePairHook.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint40 currentBlock = uint40(block.number);
        if (currentBlock <= state.blockNumber) return (state, config, price, false);
        if (state.sqrtPriceTopX96 != 0) {
            RelativeMove blockPriceImpact = VolatileFeeCalculation.relativeMove(price, state.sqrtPriceTopX96);
            (state.askPermFeeE6, state.tempFeeE6, state.tempOnBid) =
                VolatileFeeCalculation.newPermAndTempFee(config, state.askPermFeeE6, blockPriceImpact);
            // state.blockNumber is still the previous active block.
            if (currentBlock - state.blockNumber > MAX_TEMP_FEE_BLOCK_GAP) state.tempFeeE6 = 0;
        }
        state.sqrtPriceTopX96 = price;
        state.blockNumber = currentBlock;
        isNewBlock = true;
    }

    /// @dev `VolatilePairHook._getFee`: the block's baseline for the direction, escalated by the in-block displacement.
    function _volatileFee(
        VolatileFeeState memory state,
        VolatileFeeConfig memory config,
        uint160 price,
        bool zeroForOne
    ) private pure returns (uint24) {
        RelativeMove displacementFromTop = VolatileFeeCalculation.relativeMove(price, state.sqrtPriceTopX96);
        uint24 baselineFeeE6 = VolatileFeeCalculation.baselineFee(state, config.restingSpreadE6, zeroForOne);
        if (zeroForOne == displacementFromTop.increased()) {
            // Trading against the displacement is a backrun.
            return VolatileFeeCalculation.displacementBackrunFee(
                baselineFeeE6, displacementFromTop, config.backrunCaptureFractionE6
            );
        }
        // Trading with the displacement is a continuation.
        return VolatileFeeCalculation.displacementContinuingFee(
            baselineFeeE6, displacementFromTop, config.midFadeRateE6, config.maxMidFadeE6
        );
    }
}
