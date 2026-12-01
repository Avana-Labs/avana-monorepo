// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {IV4Router} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/interfaces/IV4Router.sol";
import {Actions} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/Actions.sol";
import {PathKey} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {IUniversalRouter} from "../../../src/dependencies/uniswap-v4/IUniversalRouter.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title UniversalRouterStandIn
/// @notice The Universal Router 2.0 `V4_SWAP` command on a test network that has no Universal Router: `execute` with
/// one `V4_SWAP` per input, whose actions are v4-periphery 1.0.1's `SWAP_EXACT_IN_SINGLE`, `SWAP_EXACT_IN` (multi-hop),
/// `SETTLE_ALL` and `TAKE_ALL`, paid through Permit2 by the caller of `execute`. The same calldata runs on the canonical router on Ethereum and Base.
/// @dev Follows `V4Router` and the router's `Dispatcher`: the caller is the locker and payer, the swap's own price limit
/// is the pool's extreme, `amountOutMinimum` is checked on the swap, and `SETTLE_ALL` and `TAKE_ALL` settle the router's
/// whole open delta against their maximum and minimum. Native ETH and every other command and action are refused.
contract UniversalRouterStandIn is IUniversalRouter, IUnlockCallback {
    using TransientStateLibrary for IPoolManager;

    /// @dev Universal Router `Commands.V4_SWAP` and the command type mask.
    uint8 private constant V4_SWAP = 0x10;
    uint8 private constant COMMAND_TYPE_MASK = 0x3f;

    error TransactionDeadlinePassed();
    error ContractLocked();
    error InvalidCommandType(uint256 commandType);
    error UnsupportedAction(uint256 action);
    error NotPoolManager();
    error NativeCurrency();
    error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived);
    error V4TooMuchRequested(uint256 maxAmountInRequested, uint256 amountRequested);

    IPoolManager public immutable POOL_MANAGER;
    IAllowanceTransfer public immutable PERMIT2;

    address private transient _locker;

    constructor(
        IPoolManager poolManager,
        IAllowanceTransfer permit2
    ) {
        POOL_MANAGER = poolManager;
        PERMIT2 = permit2;
    }

    /// @inheritdoc IUniversalRouter
    function execute(
        bytes calldata commands,
        bytes[] calldata inputs,
        uint256 deadline
    ) external payable override {
        if (block.timestamp > deadline) revert TransactionDeadlinePassed();
        if (_locker != address(0)) revert ContractLocked();
        _locker = msg.sender;
        for (uint256 i; i < commands.length; ++i) {
            uint8 command = uint8(commands[i]) & COMMAND_TYPE_MASK;
            if (command != V4_SWAP) revert InvalidCommandType(command);
            // The callback settles every delta it opens; it returns nothing.
            // forge-lint: disable-next-line(unused-return)
            POOL_MANAGER.unlock(inputs[i]);
        }
        _locker = address(0);
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(
        bytes calldata data
    ) external override returns (bytes memory) {
        if (msg.sender != address(POOL_MANAGER)) revert NotPoolManager();
        (bytes memory actions, bytes[] memory params) = abi.decode(data, (bytes, bytes[]));
        if (actions.length != params.length) revert UnsupportedAction(actions.length);
        for (uint256 i; i < actions.length; ++i) {
            uint8 action = uint8(actions[i]);
            if (action == Actions.SWAP_EXACT_IN_SINGLE) {
                _swapExactInSingle(abi.decode(params[i], (IV4Router.ExactInputSingleParams)));
            } else if (action == Actions.SWAP_EXACT_IN) {
                _swapExactIn(abi.decode(params[i], (IV4Router.ExactInputParams)));
            } else if (action == Actions.SETTLE_ALL) {
                (Currency currency, uint256 maxAmount) = abi.decode(params[i], (Currency, uint256));
                _settleAll(currency, maxAmount);
            } else if (action == Actions.TAKE_ALL) {
                (Currency currency, uint256 minAmount) = abi.decode(params[i], (Currency, uint256));
                _takeAll(currency, minAmount);
            } else {
                revert UnsupportedAction(action);
            }
        }
        return "";
    }

    function _swapExactInSingle(
        IV4Router.ExactInputSingleParams memory p
    ) private {
        uint160 limit = p.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta delta = POOL_MANAGER.swap(
            p.poolKey, IPoolManager.SwapParams(p.zeroForOne, -int256(uint256(p.amountIn)), limit), p.hookData
        );
        uint256 amountOut = SafeCast.toUint256(int256(p.zeroForOne ? delta.amount1() : delta.amount0()));
        if (amountOut < p.amountOutMinimum) revert V4TooLittleReceived(p.amountOutMinimum, amountOut);
    }

    /// @dev `V4Router._swapExactInput`: each hop's output is the next hop's input, and the last output is checked
    /// against the minimum; intermediate currencies net to zero inside the PoolManager.
    function _swapExactIn(
        IV4Router.ExactInputParams memory p
    ) private {
        Currency currencyIn = p.currencyIn;
        uint256 amountIn = p.amountIn;
        for (uint256 i; i < p.path.length; ++i) {
            PathKey memory hop = p.path[i];
            Currency currencyOut = hop.intermediateCurrency;
            bool zeroForOne = currencyIn < currencyOut;
            (Currency c0, Currency c1) = zeroForOne ? (currencyIn, currencyOut) : (currencyOut, currencyIn);
            BalanceDelta delta = POOL_MANAGER.swap(
                PoolKey(c0, c1, hop.fee, hop.tickSpacing, hop.hooks),
                IPoolManager.SwapParams(
                    zeroForOne,
                    -int256(amountIn),
                    zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                ),
                hop.hookData
            );
            amountIn = SafeCast.toUint256(int256(zeroForOne ? delta.amount1() : delta.amount0()));
            currencyIn = currencyOut;
        }
        if (amountIn < p.amountOutMinimum) revert V4TooLittleReceived(p.amountOutMinimum, amountIn);
    }

    function _settleAll(
        Currency currency,
        uint256 maxAmount
    ) private {
        if (Currency.unwrap(currency) == address(0)) revert NativeCurrency();
        uint256 amount = SafeCast.toUint256(-POOL_MANAGER.currencyDelta(address(this), currency));
        if (amount > maxAmount) revert V4TooMuchRequested(maxAmount, amount);
        if (amount == 0) return;
        POOL_MANAGER.sync(currency);
        PERMIT2.transferFrom(_locker, address(POOL_MANAGER), SafeCast.toUint160(amount), Currency.unwrap(currency));
        // The settled amount is the delta read above.
        // forge-lint: disable-next-line(unused-return)
        POOL_MANAGER.settle();
    }

    function _takeAll(
        Currency currency,
        uint256 minAmount
    ) private {
        if (Currency.unwrap(currency) == address(0)) revert NativeCurrency();
        uint256 amount = SafeCast.toUint256(POOL_MANAGER.currencyDelta(address(this), currency));
        if (amount < minAmount) revert V4TooLittleReceived(minAmount, amount);
        if (amount != 0) POOL_MANAGER.take(currency, _locker, amount);
    }
}
