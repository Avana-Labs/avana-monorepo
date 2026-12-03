// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";

/// @title ILoopExecutor
/// @notice Runs a wallet's loop, deleverage and close on one pledged Uniswap v4 NFT of a LoopHook pool in a single
/// transaction. Each LoopHook names its one executor (`ILoopHook.EXECUTOR`), and each executor its one hook.
/// @dev Only the AaveAdapter enters `loop` and `unwind`, inside the wallet's own adapter call, which holds the adapter's
/// reentrancy lock and a transient authorization scoped to this executor, the wallet, the position, the debt reserve
/// and the kind of call. Every check of a quote reverts the whole transaction. A debt reserve that is one of the pool's
/// two tokens takes the single-pool path: each swap runs through the Loop pool itself. Any other debt reserve (GHO) is
/// routed: each step swaps the loan into both pool tokens by two quoted multi-hop paths (`Leg`), and the unwind swaps
/// both back. The design record is `contracts/design/loop-hook.md`.
interface ILoopExecutor {
    /// @notice One exact-input multi-hop swap of a routed loop or unwind, through the Universal Router's v4 router.
    /// Leg 0 is token0's, leg 1 token1's. A loop's leg swaps the debt asset into its pool token; an unwind's leg swaps
    /// all of its pool token removed into the debt asset.
    /// @dev The path starts at the leg's input (the executor sets it) and must end at its output, with one to `MAX_HOPS`
    /// hops; each hop names no hook or this executor's LoopHook, and carries no hook data. A leg that does not swap is
    /// all zeros with an empty path.
    /// @param amountIn A loop's debt asset swapped, exact input; zero in an unwind, whose input is measured.
    /// @param minOut Least output of the whole path; zero exactly when the leg does not swap.
    /// @param sqrtPriceLimitX96 Furthest Loop-pool price the leg may leave, in the direction it moves the Loop pool (up
    /// when it buys token0 or sells token1, down otherwise), checked after the leg whether or not its path crosses the
    /// Loop pool; zero exactly when the leg does not swap.
    /// @param path The hops, as the v4 router's `ExactInputParams.path`.
    struct Leg {
        uint128 amountIn;
        uint128 minOut;
        uint160 sqrtPriceLimitX96;
        PathKey[] path;
    }

    /// @notice One step of a loop: borrow, swap part of the loan into the other pool token (or, routed, all of it into
    /// both pool tokens), add both to the NFT.
    /// @param borrowAmount Debt token drawn on the wallet's account; above zero.
    /// @param swapAmount Part of the loan swapped, exact input; zero for no swap, at most `borrowAmount`; zero when routed.
    /// @param minSwapOut Least other-token output; zero exactly when `swapAmount` is zero.
    /// @param sqrtPriceLimitX96 Furthest pool price the swap may leave; zero exactly when `swapAmount` is zero.
    /// @param minLiquidityAdded Least liquidity the step adds to the NFT; above zero.
    /// @param legs Empty for a debt reserve in the pool; for a routed debt reserve, exactly two (token0's, token1's),
    /// whose inputs add up to `borrowAmount`.
    struct Step {
        uint128 borrowAmount;
        uint128 swapAmount;
        uint128 minSwapOut;
        uint160 sqrtPriceLimitX96;
        uint128 minLiquidityAdded;
        Leg[] legs;
    }

    /// @notice The bounds a loop's quote holds after its last step.
    /// @param maxFinalDebt Most debt of the reserve on the account afterwards; above zero.
    /// @param minHealthFactor Least health factor afterwards (18 decimals); at least one.
    /// @param minTotalLiquidityAdded Least liquidity added over all steps; above zero.
    /// @param deadline Last timestamp the quote is valid.
    struct Limits {
        uint256 maxFinalDebt;
        uint256 minHealthFactor;
        uint128 minTotalLiquidityAdded;
        uint48 deadline;
    }

    /// @notice What a loop did, summed over its steps.
    /// @param borrowed Debt token drawn.
    /// @param swappedIn Debt token swapped.
    /// @param swappedOut Other token the swaps returned.
    /// @param repaid Debt token the pool did not take, repaid at once.
    /// @param refundedDebt Debt token sent back to the wallet (what the repayment could not use).
    /// @param refundedOther Other token the pool did not take, sent back to the wallet; zero when routed.
    /// @param liquidityAdded Liquidity added to the NFT.
    /// @param finalDebt The account's debt of the reserve afterwards.
    /// @param healthFactor The account's health factor afterwards.
    /// @param routedIn Routed: debt asset each leg swapped (token0's leg, token1's leg); zeros otherwise.
    /// @param routedOut Routed: token0 and token1 the legs returned; zeros otherwise.
    /// @param routedRefunded Routed: token0 and token1 the pool did not take, sent back to the wallet; zeros otherwise.
    struct Totals {
        uint256 borrowed;
        uint256 swappedIn;
        uint256 swappedOut;
        uint256 repaid;
        uint256 refundedDebt;
        uint256 refundedOther;
        uint128 liquidityAdded;
        uint256 finalDebt;
        uint256 healthFactor;
        uint256[2] routedIn;
        uint256[2] routedOut;
        uint256[2] routedRefunded;
    }

    /// @notice A deleverage or close: repay first with an Aave V3 flash loan, then remove liquidity, swap the other
    /// token (routed: both tokens) into the debt token and pay the loan back.
    /// @param repayAmount Debt repaid up front, capped at the debt (`type(uint256).max` repays all of it); above zero. A
    /// close repays exactly this and no more, so the account's other NFTs keep backing the rest.
    /// @param liquidity Liquidity removed from the NFT; above zero, and below the NFT's liquidity for a deleverage.
    /// @param amount0Min Least token0 the removal returns.
    /// @param amount1Min Least token1 the removal returns.
    /// @param minSwapOut Least debt token from swapping all the other token removed; zero keeps it unswapped and sends
    /// it to the wallet. Zero when routed.
    /// @param sqrtPriceLimitX96 Furthest pool price the swap may leave; zero exactly when `minSwapOut` is zero.
    /// @param maxFinalDebt Most debt of the reserve afterwards.
    /// @param minHealthFactor Least health factor afterwards (18 decimals); at least one.
    /// @param deadline Last timestamp the quote is valid.
    /// @param legs Empty for a debt reserve in the pool; for a routed debt reserve, exactly two (token0's, token1's),
    /// each swapping all of its token removed (`amountIn` zero) or, with `minOut` zero, sending it to the wallet.
    struct Unwind {
        uint256 repayAmount;
        uint128 liquidity;
        uint128 amount0Min;
        uint128 amount1Min;
        uint128 minSwapOut;
        uint160 sqrtPriceLimitX96;
        uint256 maxFinalDebt;
        uint256 minHealthFactor;
        uint48 deadline;
        Leg[] legs;
    }

    /// @notice What a deleverage or close did.
    /// @param flashed Debt token flash-borrowed and repaid on the account first.
    /// @param premium The flash loan's premium.
    /// @param repaid Debt repaid in all: the flash-funded repayment and any proceeds left after the loan.
    /// @param liquidityRemoved Liquidity removed from the NFT.
    /// @param swappedIn Other token swapped.
    /// @param swappedOut Debt token the swap returned.
    /// @param refundedDebt Debt token sent to the wallet.
    /// @param refundedOther Other token sent to the wallet; zero when routed.
    /// @param finalDebt The account's debt of the reserve afterwards.
    /// @param healthFactor The account's health factor afterwards.
    /// @param closed Whether the NFT was released to the wallet.
    /// @param routedIn Routed: token0 and token1 the legs swapped; zeros otherwise.
    /// @param routedOut Routed: debt asset each leg returned (token0's leg, token1's leg); zeros otherwise.
    /// @param routedRefunded Routed: token0 and token1 sent to the wallet; zeros otherwise.
    struct UnwindTotals {
        uint256 flashed;
        uint256 premium;
        uint256 repaid;
        uint128 liquidityRemoved;
        uint256 swappedIn;
        uint256 swappedOut;
        uint256 refundedDebt;
        uint256 refundedOther;
        uint256 finalDebt;
        uint256 healthFactor;
        bool closed;
        uint256[2] routedIn;
        uint256[2] routedOut;
        uint256[2] routedRefunded;
    }

    /// @notice A constructor argument is not a contract.
    error InvalidDeployment();
    /// @notice The caller of `loop` or `unwind` is not the AaveAdapter.
    error OnlyAdapter();
    /// @notice The flash-loan callback does not belong to the open unwind.
    error InvalidFlashCallback();
    /// @notice The market's pool is not a pool of this executor's hook, or holds native ETH.
    error WrongPool(bytes32 pool);
    /// @notice The debt reserve is unregistered or on another Hub than the market's Spoke, or a loop's reserve is
    /// neither a pool token nor a routed debt asset the hook approves (`ILoopHook.isRoutedDebtAsset`).
    error UnsupportedDebtAsset(uint256 reserveId, address asset);
    /// @notice A leg breaks the route rules: legs for a pool-token reserve, not two for a routed one, a path with the
    /// wrong end currency, no hop or more than `MAX_HOPS`, a hop through a foreign hook or with hook data, a loop's legs
    /// not spending exactly the loan, or fields inconsistent with whether the leg swaps.
    error InvalidRoute();
    /// @notice The loop's limits are expired or malformed, or it has no steps or more than `MAX_STEPS`.
    error InvalidLimits();
    /// @notice A step breaks the step rules, or the loan differs from the amount asked.
    error InvalidStep();
    /// @notice The unwind's quote is expired or malformed, repays nothing, or a deleverage removes all the liquidity.
    error InvalidUnwind();
    /// @notice The account has no debt of the reserve to repay.
    error NothingToRepay(address account, uint256 reserveId);
    /// @notice A swap took less than its exact input, returned less than its minimum, or left the price limit.
    error SwapOutsideLimits();
    /// @notice A step added less liquidity than its minimum, or other liquidity than the hook observed the PositionManager add.
    error TopUpMismatch(uint128 expectedMinimum, uint128 added, uint128 observed);
    /// @notice The unwind's proceeds do not cover the flash loan and its premium.
    error InsufficientProceeds(uint256 balance, uint256 owed);
    /// @notice The final liquidity, debt or health factor misses the quote's limits.
    error FinalLimits(uint256 liquidityAdded, uint256 debt, uint256 healthFactor);

    /// @notice A loop ran on a pledged NFT.
    event LoopExecuted(
        address indexed wallet, bytes32 indexed positionKey, uint256 indexed marketId, uint256 reserveId, Totals totals
    );
    /// @notice A deleverage or close ran on a pledged NFT.
    event UnwindExecuted(
        address indexed wallet,
        bytes32 indexed positionKey,
        uint256 indexed marketId,
        uint256 reserveId,
        UnwindTotals totals
    );

    /// @notice Runs the wallet's quoted steps on its pledged NFT. Only the AaveAdapter, inside `AaveAdapter.loop`.
    /// @dev Each step borrows, swaps through the Universal Router (routed: both legs), adds both tokens to the same NFT,
    /// repays what the pool did not take and refunds the rest, before the next step draws on the new collateral.
    /// @return totals What the loop did.
    function loop(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        Step[] calldata steps,
        Limits calldata limits
    ) external returns (Totals memory totals);

    /// @notice Deleverages, or with `close` closes, the wallet's pledged NFT. Only the AaveAdapter, inside
    /// `AaveAdapter.deleverage` or `AaveAdapter.close`.
    /// @dev Repays first with an Aave V3 flash loan, so the debt falls before any collateral leaves and Aave checks
    /// the withdrawal against the lower debt. A deleverage repays more with what the loan leaves; a close repays only
    /// its quote's amount and releases the NFT with its remaining liquidity to the wallet, which Aave checks against the
    /// account's remaining debt.
    /// @return totals What the unwind did.
    function unwind(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        Unwind calldata params,
        bool close
    ) external returns (UnwindTotals memory totals);

    /// @notice The most steps one loop may run.
    function MAX_STEPS() external view returns (uint256 maxSteps);

    /// @notice The most hops one routed leg may take.
    function MAX_HOPS() external view returns (uint256 maxHops);

    /// @notice The LoopHook whose pools this executor serves.
    function HOOK() external view returns (address hook);

    /// @notice The AaveAdapter, the only caller of `loop` and `unwind`.
    function ADAPTER() external view returns (address adapter);

    /// @notice The Universal Router the loop and unwind swaps go through.
    function ROUTER() external view returns (address router);

    /// @notice The Aave V3 Pool that lends the unwind's flash loan.
    function FLASH_POOL() external view returns (address pool);
}
