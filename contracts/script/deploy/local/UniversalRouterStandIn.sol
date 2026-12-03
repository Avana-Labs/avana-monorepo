// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {IV4Router} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/interfaces/IV4Router.sol";
import {Actions} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/Actions.sol";
import {PathKey} from "../../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {IUniversalRouter} from "../../../src/dependencies/uniswap-v4/IUniversalRouter.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @notice The Uniswap v3 factory and pool calls the stand-in's `V3_SWAP_EXACT_IN` makes.
interface IUniswapV3FactoryPools {
    function getPool(
        address tokenA,
        address tokenB,
        uint24 fee
    ) external view returns (address pool);
}

interface IUniswapV3PoolSwap {
    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        bytes calldata data
    ) external returns (int256 amount0, int256 amount1);
}

/// @title UniversalRouterStandIn
/// @notice The Universal Router 2.0 swap commands on a test network that has no Universal Router: `execute` with
/// `V3_SWAP_EXACT_IN` (a packed multi-hop v3 path) and `V4_SWAP`, whose actions are v4-periphery 1.0.1's
/// `SWAP_EXACT_IN_SINGLE`, `SWAP_EXACT_IN` (multi-hop), `SETTLE`, `SETTLE_ALL`, `TAKE` and `TAKE_ALL`. The caller of
/// `execute` pays through Permit2; a later command of the same call spends the router's own balance (`CONTRACT_BALANCE`,
/// `OPEN_DELTA`, `ADDRESS_THIS`), as the liquidation bot's v3-then-v4 routes do. The same calldata runs on the
/// canonical router on Ethereum and Base.
/// @dev Follows `V4Router`, `V3SwapRouter` and the router's `Dispatcher`: the caller is the locker and payer, each
/// swap's price limit is the pool's extreme, the minimum output is checked on the swap, and `SETTLE_ALL` and
/// `TAKE_ALL` settle the router's whole open delta against their maximum and minimum. Native ETH and every other
/// command and action are refused; `V3_SWAP_EXACT_IN` needs the v3 factory the stand-in was built with.
contract UniversalRouterStandIn is IUniversalRouter, IUnlockCallback {
    using SafeERC20 for IERC20;
    using TransientStateLibrary for IPoolManager;

    /// @dev Universal Router `Commands` and the command type mask.
    uint8 private constant V3_SWAP_EXACT_IN = 0x00;
    uint8 private constant V4_SWAP = 0x10;
    uint8 private constant COMMAND_TYPE_MASK = 0x3f;
    /// @dev v4-periphery `ActionConstants`, shared by the router's v3 commands.
    uint256 private constant OPEN_DELTA = 0;
    uint256 private constant CONTRACT_BALANCE = 1 << 255;
    address private constant MSG_SENDER = address(1);
    address private constant ADDRESS_THIS = address(2);
    /// @dev A packed v3 path's token and fee widths.
    uint256 private constant ADDR_SIZE = 20;
    uint256 private constant HOP_SIZE = 23;

    error TransactionDeadlinePassed();
    error ContractLocked();
    error InvalidCommandType(uint256 commandType);
    error UnsupportedAction(uint256 action);
    error NotPoolManager();
    error NativeCurrency();
    error NoV3Factory();
    error InvalidPath();
    error NotV3Pool();
    error V3TooLittleReceived();
    error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived);
    error V4TooMuchRequested(uint256 maxAmountInRequested, uint256 amountRequested);

    IPoolManager public immutable POOL_MANAGER;
    IAllowanceTransfer public immutable PERMIT2;
    /// @notice The Uniswap v3 factory whose pools `V3_SWAP_EXACT_IN` swaps in; zero refuses the command.
    IUniswapV3FactoryPools public immutable V3_FACTORY;

    address private transient _locker;

    constructor(
        IPoolManager poolManager,
        IAllowanceTransfer permit2,
        IUniswapV3FactoryPools v3Factory
    ) {
        POOL_MANAGER = poolManager;
        PERMIT2 = permit2;
        V3_FACTORY = v3Factory;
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
            if (command == V4_SWAP) {
                // The callback settles every delta it opens; it returns nothing.
                // forge-lint: disable-next-line(unused-return)
                POOL_MANAGER.unlock(inputs[i]);
            } else if (command == V3_SWAP_EXACT_IN) {
                (address recipient, uint256 amountIn, uint256 amountOutMin, bytes memory path, bool payerIsUser) =
                    abi.decode(inputs[i], (address, uint256, uint256, bytes, bool));
                _v3SwapExactIn(
                    _recipient(recipient), amountIn, amountOutMin, path, payerIsUser ? msg.sender : address(this)
                );
            } else {
                revert InvalidCommandType(command);
            }
        }
        _locker = address(0);
    }

    // ─── Uniswap v3 ───

    /// @dev `V3SwapRouter.v3SwapExactInput`: each hop's output is the next hop's input, held by this router between
    /// hops; the first hop is paid by `payer`, the rest by this router; the last output is checked against the minimum.
    function _v3SwapExactIn(
        address recipient,
        uint256 amountIn,
        uint256 amountOutMin,
        bytes memory path,
        address payer
    ) private {
        if (address(V3_FACTORY) == address(0)) revert NoV3Factory();
        if (path.length < ADDR_SIZE + HOP_SIZE || (path.length - ADDR_SIZE) % HOP_SIZE != 0) revert InvalidPath();
        if (amountIn == CONTRACT_BALANCE) amountIn = IERC20(_pathToken(path, 0)).balanceOf(address(this));
        uint256 hops = (path.length - ADDR_SIZE) / HOP_SIZE;
        for (uint256 i; i < hops; ++i) {
            address tokenIn = _pathToken(path, i * HOP_SIZE);
            uint24 fee = _pathFee(path, i * HOP_SIZE + ADDR_SIZE);
            address tokenOut = _pathToken(path, (i + 1) * HOP_SIZE);
            bool zeroForOne = tokenIn < tokenOut;
            address pool = V3_FACTORY.getPool(tokenIn, tokenOut, fee);
            if (pool == address(0)) revert InvalidPath();
            (int256 amount0, int256 amount1) = IUniswapV3PoolSwap(pool)
                .swap(
                    i + 1 == hops ? recipient : address(this),
                    zeroForOne,
                    SafeCast.toInt256(amountIn),
                    zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1,
                    abi.encode(tokenIn, tokenOut, fee, i == 0 ? payer : address(this))
                );
            amountIn = SafeCast.toUint256(-(zeroForOne ? amount1 : amount0));
        }
        if (amountIn < amountOutMin) revert V3TooLittleReceived();
    }

    /// @notice Pays a v3 pool the input it asks for, from the hop's payer.
    function uniswapV3SwapCallback(
        int256 amount0Delta,
        int256 amount1Delta,
        bytes calldata data
    ) external {
        (address tokenIn, address tokenOut, uint24 fee, address payer) =
            abi.decode(data, (address, address, uint24, address));
        if (_locker == address(0) || msg.sender != V3_FACTORY.getPool(tokenIn, tokenOut, fee)) revert NotV3Pool();
        uint256 amount = SafeCast.toUint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        _pay(tokenIn, payer, msg.sender, amount);
    }

    function _pathToken(
        bytes memory path,
        uint256 offset
    ) private pure returns (address token) {
        // Reads 20 bytes at `offset` of the packed path, checked to be inside it by the caller's length checks.
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            token := shr(96, mload(add(add(path, 32), offset)))
        }
    }

    function _pathFee(
        bytes memory path,
        uint256 offset
    ) private pure returns (uint24 fee) {
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            fee := shr(232, mload(add(add(path, 32), offset)))
        }
    }

    // ─── Uniswap v4 ───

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
            } else if (action == Actions.SETTLE) {
                (Currency currency, uint256 amount, bool payerIsUser) = abi.decode(params[i], (Currency, uint256, bool));
                _settle(currency, amount, payerIsUser ? _locker : address(this));
            } else if (action == Actions.SETTLE_ALL) {
                (Currency currency, uint256 maxAmount) = abi.decode(params[i], (Currency, uint256));
                _settleAll(currency, maxAmount);
            } else if (action == Actions.TAKE) {
                (Currency currency, address recipient, uint256 amount) =
                    abi.decode(params[i], (Currency, address, uint256));
                _take(currency, _recipient(recipient), amount);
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
    /// against the minimum; intermediate currencies net to zero inside the PoolManager. An `OPEN_DELTA` amount spends
    /// the router's whole credit of the input (settled by an earlier `SETTLE`).
    function _swapExactIn(
        IV4Router.ExactInputParams memory p
    ) private {
        Currency currencyIn = p.currencyIn;
        uint256 amountIn = p.amountIn;
        if (amountIn == OPEN_DELTA) {
            amountIn = SafeCast.toUint256(POOL_MANAGER.currencyDelta(address(this), currencyIn));
        }
        for (uint256 i; i < p.path.length; ++i) {
            PathKey memory hop = p.path[i];
            Currency currencyOut = hop.intermediateCurrency;
            bool zeroForOne = currencyIn < currencyOut;
            (Currency c0, Currency c1) = zeroForOne ? (currencyIn, currencyOut) : (currencyOut, currencyIn);
            BalanceDelta delta = POOL_MANAGER.swap(
                PoolKey(c0, c1, hop.fee, hop.tickSpacing, hop.hooks),
                IPoolManager.SwapParams(
                    zeroForOne,
                    -SafeCast.toInt256(amountIn),
                    zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                ),
                hop.hookData
            );
            amountIn = SafeCast.toUint256(int256(zeroForOne ? delta.amount1() : delta.amount0()));
            currencyIn = currencyOut;
        }
        if (amountIn < p.amountOutMinimum) revert V4TooLittleReceived(p.amountOutMinimum, amountIn);
    }

    /// @dev `SETTLE`: `CONTRACT_BALANCE` pays the router's whole balance, `OPEN_DELTA` the router's whole debt.
    function _settle(
        Currency currency,
        uint256 amount,
        address payer
    ) private {
        if (Currency.unwrap(currency) == address(0)) revert NativeCurrency();
        if (amount == CONTRACT_BALANCE) {
            amount = IERC20(Currency.unwrap(currency)).balanceOf(address(this));
        } else if (amount == OPEN_DELTA) {
            amount = SafeCast.toUint256(-POOL_MANAGER.currencyDelta(address(this), currency));
        }
        _settleFrom(currency, payer, amount);
    }

    function _settleAll(
        Currency currency,
        uint256 maxAmount
    ) private {
        if (Currency.unwrap(currency) == address(0)) revert NativeCurrency();
        uint256 amount = SafeCast.toUint256(-POOL_MANAGER.currencyDelta(address(this), currency));
        if (amount > maxAmount) revert V4TooMuchRequested(maxAmount, amount);
        _settleFrom(currency, _locker, amount);
    }

    function _settleFrom(
        Currency currency,
        address payer,
        uint256 amount
    ) private {
        if (amount == 0) return;
        POOL_MANAGER.sync(currency);
        _pay(Currency.unwrap(currency), payer, address(POOL_MANAGER), amount);
        // The settled amount is the one paid above.
        // forge-lint: disable-next-line(unused-return)
        POOL_MANAGER.settle();
    }

    /// @dev `TAKE`: `OPEN_DELTA` takes the router's whole credit.
    function _take(
        Currency currency,
        address recipient,
        uint256 amount
    ) private {
        if (Currency.unwrap(currency) == address(0)) revert NativeCurrency();
        if (amount == OPEN_DELTA) amount = SafeCast.toUint256(POOL_MANAGER.currencyDelta(address(this), currency));
        if (amount != 0) POOL_MANAGER.take(currency, recipient, amount);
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

    // ─── Payments ───

    /// @dev Pays `amount` of `token` to `to`: from this router's balance, or from `payer` through Permit2.
    function _pay(
        address token,
        address payer,
        address to,
        uint256 amount
    ) private {
        if (payer == address(this)) IERC20(token).safeTransfer(to, amount);
        else PERMIT2.transferFrom(payer, to, SafeCast.toUint160(amount), token);
    }

    /// @dev The router's recipient constants: `MSG_SENDER` is the caller of `execute`, `ADDRESS_THIS` this router.
    function _recipient(
        address recipient
    ) private view returns (address) {
        if (recipient == MSG_SENDER) return _locker;
        if (recipient == ADDRESS_THIS) return address(this);
        return recipient;
    }
}
