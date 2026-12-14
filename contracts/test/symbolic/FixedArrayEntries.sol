// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {FlashloanRepay} from "../../src/FlashloanRepay.sol";
import {IAaveV3FlashLoanReceiver} from "../../src/dependencies/aave/IAaveV3FlashLoanReceiver.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {Swap} from "../../src/libraries/SwapCalls.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @title DelegateEntries
/// @notice Base of the fixed-length hevm entry points of `script/security-slow.sh` (`hevm src:<Name>`). hevm 0.58 has
/// no symbolic ABI encoding for dynamic arrays (`Internal Error: TODO: symbolic abi encoding for bytes[]`, and the same
/// for `address[]`), so it cannot run an entry point that takes one. Each wrapper takes fixed-length arguments, builds
/// the array the real caller would send and delegatecalls the analysed runtime code with it: `msg.sender` stays the
/// symbolic caller, the storage is this contract's (empty, as on the bare `src:` target) and the code's own immutables
/// are the filled ones. Any other call, such as OpenZeppelin `Multicall`'s delegatecall to `address(this)`, is passed on
/// to the same code by the fallback.
/// @dev No state variables: the analysed code owns every storage slot. The revert data of the analysed code is passed
/// on unchanged, so a Panic(1) can only come from an `assert` in that code.
abstract contract DelegateEntries {
    /// @notice The analysed runtime code (`HEVM_SRC_ADDRESS` in the script).
    address public immutable IMPL;

    constructor(
        address impl
    ) {
        IMPL = impl;
    }

    fallback() external payable {
        _delegate(msg.data);
    }

    receive() external payable {}

    function _delegate(
        bytes memory data
    ) internal returns (bytes memory result) {
        bool ok;
        (ok, result) = IMPL.delegatecall(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(result, 0x20), mload(result))
            }
        }
    }
}

/// @title LoopArgs
/// @notice Builds the struct arguments of the loop entry points from flat ones for hevm. hevm 0.58 cannot parse a
/// struct (tuple) parameter in `--sig` (`Internal Error: ... ParserError: Expected type name`, run 48215164161, batch
/// 1), and the structs hold dynamic arrays besides. Each run uses one leg with a one-hop path and empty hook data: a
/// symbolic-length `bytes` makes hevm copy a buffer of unbounded size (run 45056172049).
abstract contract LoopArgs {
    /// @param leg amountIn, minOut and sqrtPriceLimitX96.
    /// @param hop the hop's intermediate currency and hooks.
    function _legs(
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing
    ) internal pure returns (ILoopExecutor.Leg[] memory legs) {
        PathKey[] memory path = new PathKey[](1);
        path[0] = PathKey({
            intermediateCurrency: Currency.wrap(hop[0]),
            fee: fee,
            tickSpacing: tickSpacing,
            hooks: IHooks(hop[1]),
            hookData: ""
        });
        legs = new ILoopExecutor.Leg[](1);
        legs[0] = ILoopExecutor.Leg({
            amountIn: uint128(leg[0]), minOut: uint128(leg[1]), sqrtPriceLimitX96: uint160(leg[2]), path: path
        });
    }

    /// @param s borrowAmount, swapAmount, minSwapOut, sqrtPriceLimitX96 and minLiquidityAdded.
    function _steps(
        uint256[5] calldata s,
        ILoopExecutor.Leg[] memory legs
    ) internal pure returns (ILoopExecutor.Step[] memory steps) {
        steps = new ILoopExecutor.Step[](1);
        steps[0] = ILoopExecutor.Step({
            borrowAmount: uint128(s[0]),
            swapAmount: uint128(s[1]),
            minSwapOut: uint128(s[2]),
            sqrtPriceLimitX96: uint160(s[3]),
            minLiquidityAdded: uint128(s[4]),
            legs: legs
        });
    }

    /// @param l maxFinalDebt, minHealthFactor, minTotalLiquidityAdded and deadline.
    function _limits(
        uint256[4] calldata l
    ) internal pure returns (ILoopExecutor.Limits memory) {
        return ILoopExecutor.Limits({
            maxFinalDebt: l[0], minHealthFactor: l[1], minTotalLiquidityAdded: uint128(l[2]), deadline: uint48(l[3])
        });
    }

    /// @param u repayAmount, liquidity, amount0Min, amount1Min, minSwapOut, sqrtPriceLimitX96, maxFinalDebt,
    /// minHealthFactor and deadline.
    function _unwind(
        uint256[9] calldata u,
        ILoopExecutor.Leg[] memory legs
    ) internal pure returns (ILoopExecutor.Unwind memory) {
        return ILoopExecutor.Unwind({
            repayAmount: u[0],
            liquidity: uint128(u[1]),
            amount0Min: uint128(u[2]),
            amount1Min: uint128(u[3]),
            minSwapOut: uint128(u[4]),
            sqrtPriceLimitX96: uint160(u[5]),
            maxFinalDebt: u[6],
            minHealthFactor: u[7],
            deadline: uint48(u[8]),
            legs: legs
        });
    }
}

/// @title AaveAdapterFixedEntries
/// @notice Fixed-length entry points of `AaveAdapter.multicall(bytes[])` and `AaveAdapter.collectFees(uint256,bytes32[])`
/// for hevm. The batches are the ones the adapter's design record names (design/adapter.md): pledging several NFTs,
/// pledge then borrow, and moving headroom between a wallet's markets (borrow in one, repay in another). Two calls and
/// two position keys per run keep the symbolic search inside one CI job.
contract AaveAdapterFixedEntries is DelegateEntries, LoopArgs {
    constructor(
        address impl
    ) DelegateEntries(impl) {}

    /// @notice `loop(positionKey, expectedHook, expectedMarket, reserveId, [step with one leg], limits)`.
    function loopOneStep(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        uint256[5] calldata step,
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing,
        uint256[4] calldata limits
    ) external {
        ILoopExecutor.Step[] memory steps = _steps(step, _legs(leg, hop, fee, tickSpacing));
        _delegate(
            abi.encodeCall(
                IAaveAdapter.loop, (positionKey, expectedHook, expectedMarket, reserveId, steps, _limits(limits))
            )
        );
    }

    /// @notice `deleverage(positionKey, expectedHook, expectedMarket, reserveId, params with one leg)`.
    function deleverageOneLeg(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        uint256[9] calldata params,
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing
    ) external {
        ILoopExecutor.Unwind memory u = _unwind(params, _legs(leg, hop, fee, tickSpacing));
        _delegate(abi.encodeCall(IAaveAdapter.deleverage, (positionKey, expectedHook, expectedMarket, reserveId, u)));
    }

    /// @notice `close(positionKey, expectedHook, expectedMarket, reserveId, params with one leg)`.
    function closeOneLeg(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        uint256[9] calldata params,
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing
    ) external {
        ILoopExecutor.Unwind memory u = _unwind(params, _legs(leg, hop, fee, tickSpacing));
        _delegate(abi.encodeCall(IAaveAdapter.close, (positionKey, expectedHook, expectedMarket, reserveId, u)));
    }

    /// @notice `multicall([pledge(keyA), pledge(keyB)])`.
    function multicallPledgePledge(
        bytes32 keyA,
        bytes32 keyB
    ) external {
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (keyA));
        calls[1] = abi.encodeCall(IAaveAdapter.pledge, (keyB));
        _delegate(abi.encodeCall(Multicall.multicall, (calls)));
    }

    /// @notice `multicall([pledge(key), borrow(marketId, reserveId, amount, recipient)])`.
    function multicallPledgeBorrow(
        bytes32 key,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        address recipient
    ) external {
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (key));
        calls[1] = abi.encodeCall(IAaveAdapter.borrow, (marketId, reserveId, amount, recipient));
        _delegate(abi.encodeCall(Multicall.multicall, (calls)));
    }

    /// @notice `multicall([borrow(fromMarket, reserveId, amount, recipient), repay(toMarket, reserveId, repayAmount,
    /// wallet)])`.
    function multicallBorrowRepay(
        uint256 fromMarket,
        uint256 toMarket,
        uint256 reserveId,
        uint256 amount,
        uint256 repayAmount,
        address recipient,
        address wallet
    ) external {
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.borrow, (fromMarket, reserveId, amount, recipient));
        calls[1] = abi.encodeCall(IAaveAdapter.repay, (toMarket, reserveId, repayAmount, wallet));
        _delegate(abi.encodeCall(Multicall.multicall, (calls)));
    }

    /// @notice `collectFees(marketId, [keyA, keyB])`.
    function collectFeesTwo(
        uint256 marketId,
        bytes32 keyA,
        bytes32 keyB
    ) external {
        bytes32[] memory keys = new bytes32[](2);
        keys[0] = keyA;
        keys[1] = keyB;
        _delegate(abi.encodeCall(IAaveAdapter.collectFees, (marketId, keys)));
    }
}

/// @title FlashloanRepayFixedEntries
/// @notice Fixed-length entry point of `FlashloanRepay.executeOperation(address[],uint256[],uint256[],address,bytes)`
/// for hevm. FlashloanRepay takes a loan of one asset (`onWithdrawAllowed` passes one-element arrays to the Pool, and
/// the callback rejects any other length), so the wrapper sends one asset, amount and premium. The `params` it sends
/// are what `onWithdrawAllowed` builds, `abi.encode(Context)`, with one swap whose call data is three words: a
/// symbolic-length `bytes` made hevm copy a buffer of unbounded size and stop at the memory cap (run 45056172049).
contract FlashloanRepayFixedEntries is DelegateEntries {
    constructor(
        address impl
    ) DelegateEntries(impl) {}

    /// @notice `executeOperation([asset], [amount], [premium], initiator, abi.encode(context))`.
    /// @param nums The context's market id, amount, reserve id, repay amount, amount0Min, amount1Min and the swap's
    /// amount-in offset, in that order.
    function executeOperationOneAsset(
        address asset,
        uint256 amount,
        uint256 premium,
        address initiator,
        address wallet,
        bytes32 positionKey,
        uint128 liquidity,
        uint256[7] calldata nums,
        address swapTokenIn,
        address swapTarget,
        bytes32[3] calldata swapData
    ) external {
        FlashloanRepay.Context memory c = _context(wallet, positionKey, liquidity, nums);
        c.params.swaps = new Swap[](1);
        c.params.swaps[0] = Swap({
            tokenIn: swapTokenIn,
            target: swapTarget,
            data: bytes.concat(swapData[0], swapData[1], swapData[2]),
            amountInOffset: nums[6]
        });
        _call(asset, amount, premium, initiator, abi.encode(c));
    }

    function _context(
        address wallet,
        bytes32 positionKey,
        uint128 liquidity,
        uint256[7] calldata nums
    ) private pure returns (FlashloanRepay.Context memory c) {
        (c.wallet, c.positionKey, c.marketId, c.amount) = (wallet, positionKey, nums[0], nums[1]);
        (c.params.reserveId, c.params.amount, c.params.liquidity) = (nums[2], nums[3], liquidity);
        (c.params.amount0Min, c.params.amount1Min) = (nums[4], nums[5]);
    }

    function _call(
        address asset,
        uint256 amount,
        uint256 premium,
        address initiator,
        bytes memory params
    ) private {
        address[] memory assets = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        uint256[] memory premiums = new uint256[](1);
        assets[0] = asset;
        amounts[0] = amount;
        premiums[0] = premium;
        _delegate(
            abi.encodeCall(IAaveV3FlashLoanReceiver.executeOperation, (assets, amounts, premiums, initiator, params))
        );
    }
}

/// @title LoopExecutorFixedEntries
/// @notice Fixed-length entry points of `LoopExecutor.loop`, `unwind` and `executeOperation` for hevm, one run each:
/// the whole dispatcher at once passed the 14 GB cap (run 48215164161, batch 5), and every entry point takes a struct
/// or a dynamic array. One step, one leg and one asset per run, as `LoopArgs` and `FlashloanRepayFixedEntries` say.
contract LoopExecutorFixedEntries is DelegateEntries, LoopArgs {
    constructor(
        address impl
    ) DelegateEntries(impl) {}

    /// @notice `loop(wallet, positionKey, marketId, reserveId, [step with one leg], limits)`.
    function loopOneStep(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        uint256[5] calldata step,
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing,
        uint256[4] calldata limits
    ) external {
        ILoopExecutor.Step[] memory steps = _steps(step, _legs(leg, hop, fee, tickSpacing));
        _delegate(
            abi.encodeCall(ILoopExecutor.loop, (wallet, positionKey, marketId, reserveId, steps, _limits(limits)))
        );
    }

    /// @notice `unwind(wallet, positionKey, marketId, reserveId, params with one leg, close)`.
    function unwindOneLeg(
        address wallet,
        bytes32 positionKey,
        uint256 marketId,
        uint256 reserveId,
        uint256[9] calldata params,
        uint256[3] calldata leg,
        address[2] calldata hop,
        uint24 fee,
        int24 tickSpacing,
        bool close
    ) external {
        ILoopExecutor.Unwind memory u = _unwind(params, _legs(leg, hop, fee, tickSpacing));
        _delegate(abi.encodeCall(ILoopExecutor.unwind, (wallet, positionKey, marketId, reserveId, u, close)));
    }

    /// @notice `executeOperation([asset], [amount], [premium], initiator, data)` with three words of data.
    function executeOperationOneAsset(
        address asset,
        uint256 amount,
        uint256 premium,
        address initiator,
        bytes32[3] calldata data
    ) external {
        address[] memory assets = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        uint256[] memory premiums = new uint256[](1);
        assets[0] = asset;
        amounts[0] = amount;
        premiums[0] = premium;
        bytes memory params = bytes.concat(data[0], data[1], data[2]);
        _delegate(
            abi.encodeCall(IAaveV3FlashLoanReceiver.executeOperation, (assets, amounts, premiums, initiator, params))
        );
    }
}
