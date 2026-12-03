// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaRouter} from "./IAvanaRouter.sol";
import {ILoopExecutor} from "./ILoopExecutor.sol";

/// @title IAvanaBorrowRouter
/// @notice Borrow and Loop actions in one call each, with the front-end fee in the same transaction. The router calls a
/// registered AaveAdapter as the wallet that called it: each AaveAdapter takes its `ROUTER` as a forwarder of the
/// wallet named in the last 20 bytes of the calldata, and this router only ever names `msg.sender`.
/// @dev Fee legs. LP-value actions (pledge, add liquidity, withdraw collateral) charge in a debt reserve of the market's
/// Spoke, capped at `MAX_FEE_BPS` of the vault-token units moved, valued by the Spoke's AaveOracle. Borrow and LP fee
/// claims take the fee from the proceeds the router receives. Repay, repay with collateral, loop, deleverage and close
/// charge in the debt token, capped on the debt repaid or drawn as the adapter or the Spoke reports it. A fee the wallet
/// pays from its balance is pulled straight to the fee recipient (or, with EIP-2612 permits, through the router in the
/// same call). Fee legs of zero are left out of the `Pull`.
interface IAvanaBorrowRouter is IAvanaRouter {
    /// @notice An NFT permit for the LPVault, run before a pledge. `manager` zero means none: the LPVault is approved.
    /// @param manager A registered `PositionManagerV3` or `PositionManagerV4`.
    /// @param deadline The permit's deadline.
    /// @param nonce The v4 PositionManager's unordered nonce; unused by a v3 manager.
    /// @param signature The wallet's signature: `r ‖ s ‖ v` for a v3 manager, as Uniswap v4 takes it for v4.
    struct NftPermit {
        address manager;
        uint256 deadline;
        uint256 nonce;
        bytes signature;
    }

    /// @notice The position, hook, market and debt reserve of a loop, deleverage or close, as the adapter takes them.
    struct LoopTarget {
        bytes32 positionKey;
        address hook;
        uint256 marketId;
        uint256 reserveId;
    }

    /// @notice The fee reserve is not a registered debt reserve of the market's Spoke.
    error NotDebtReserve(address spoke, uint256 reserveId);

    /// @notice Pledges the wallet's NFT through `adapter` and charges the pledge fee.
    /// @dev Runs `nft`'s permit (spender the adapter's LPVault) when given. `Pull` legs: the fee, in `feeReserveId`'s
    /// token. Cap: `MAX_FEE_BPS` of the credit's oracle value.
    function pledge(
        address adapter,
        bytes32 positionKey,
        NftPermit calldata nft,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint256 marketId, uint128 credit);

    /// @notice Adds liquidity to the wallet's pledged position, paid from the wallet; what the pool does not take goes
    /// back to the wallet.
    /// @dev `amounts`: token0 and token1 desired, then their minimums. `Pull` legs: token0, token1, the fee. Cap:
    /// `MAX_FEE_BPS` of the added credit's oracle value.
    function addLiquidity(
        address adapter,
        bytes32 positionKey,
        uint256[4] calldata amounts,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint128 liquidity, uint128 credit);

    /// @notice Withdraws the wallet's position, the whole NFT (`liquidity` zero) or part of it, to the wallet.
    /// @dev `Pull` legs: the fee. Cap: `MAX_FEE_BPS` of the burned vault tokens' oracle value.
    function withdrawCollateral(
        address adapter,
        bytes32 positionKey,
        uint128 liquidity,
        uint256[2] calldata minAmounts,
        uint256 feeReserveId,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint256 burned);

    /// @notice Borrows for the wallet and sends it the amount drawn less the fee.
    /// @dev Cap: `MAX_FEE_BPS` of the amount drawn.
    function borrow(
        address adapter,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        uint256 fee
    ) external returns (uint256 received);

    /// @notice Repays up to `amount` of the wallet's debt from the wallet; what the debt does not take goes back.
    /// @dev `Pull` legs: the debt token's `amount`, then the fee. Cap: `MAX_FEE_BPS` of the amount repaid.
    function repay(
        address adapter,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint256 repaid);

    /// @notice Repays with collateral: opens the adapter's `allowWithdraw` for a registered operator (FlashloanRepay).
    /// @dev `Pull` legs: the fee, in `reserveId`'s token. Cap: `MAX_FEE_BPS` of the fall in the account's debt of
    /// `reserveId`.
    function repayWithCollateral(
        address adapter,
        address operator,
        bytes32 positionKey,
        uint128 maxLiquidity,
        bytes calldata data,
        uint256 reserveId,
        uint256 fee,
        Pull calldata pull
    ) external returns (uint256 repaid);

    /// @notice Collects the fees of the wallet's positions in a market and sends them to the wallet, less the fee taken
    /// from each token.
    /// @dev `fees`: the fee in token0 and in token1, each capped at `MAX_FEE_BPS` of that token collected.
    function collectFees(
        address adapter,
        uint256 marketId,
        bytes32[] calldata positionKeys,
        uint256[2] calldata fees
    ) external returns (uint256 received0, uint256 received1);

    /// @notice Runs the adapter's `loop` for the wallet.
    /// @dev `Pull` legs: the fee, in the reserve's token. Cap: `MAX_FEE_BPS` of `totals.borrowed`.
    function loop(
        address adapter,
        LoopTarget calldata target,
        ILoopExecutor.Step[] calldata steps,
        ILoopExecutor.Limits calldata limits,
        uint256 fee,
        Pull calldata pull
    ) external returns (ILoopExecutor.Totals memory totals);

    /// @notice Runs the adapter's `deleverage` for the wallet.
    /// @dev `Pull` legs: the fee, in the reserve's token. Cap: `MAX_FEE_BPS` of `totals.repaid`.
    function deleverage(
        address adapter,
        LoopTarget calldata target,
        ILoopExecutor.Unwind calldata params,
        uint256 fee,
        Pull calldata pull
    ) external returns (ILoopExecutor.UnwindTotals memory totals);

    /// @notice Runs the adapter's `close` for the wallet; the NFT and leftovers reach the wallet, then the fee is pulled.
    /// @dev `Pull` legs: the fee, in the reserve's token. Cap: `MAX_FEE_BPS` of `totals.repaid`.
    function close(
        address adapter,
        LoopTarget calldata target,
        ILoopExecutor.Unwind calldata params,
        uint256 fee,
        Pull calldata pull
    ) external returns (ILoopExecutor.UnwindTotals memory totals);
}
