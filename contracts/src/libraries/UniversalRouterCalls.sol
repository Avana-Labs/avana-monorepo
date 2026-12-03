// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {IV4Router} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/interfaces/IV4Router.sol";
import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {IUniversalRouter} from "../dependencies/uniswap-v4/IUniversalRouter.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @title UniversalRouterCalls
/// @notice Exact-input v4 swaps through the Universal Router 2.0, paid through Permit2.
/// @dev The caller holds no allowance between calls: each swap grants exactly its input and clears it afterwards.
library UniversalRouterCalls {
    using SafeERC20 for IERC20;

    /// @dev Universal Router command `V4_SWAP`.
    bytes1 private constant V4_SWAP = 0x10;
    /// @dev The v4 router actions of one swap: `Actions.SWAP_EXACT_IN` (0x07), `SETTLE_ALL` (0x0c), `TAKE_ALL` (0x0f).
    bytes private constant SWAP_ACTIONS = hex"070c0f";

    // The LoopExecutor swaps once per leg or step, bounded by its MAX_STEPS and two legs; a failed swap reverts the whole
    // loop or unwind, as intended.
    // forge-lint: disable-start(calls-loop)

    /// @notice One Universal Router `V4_SWAP` (exact input along `path`, settle all, take all), paid through Permit2
    /// with an allowance of exactly `amountIn` for this block, cleared afterwards.
    function exactInput(
        IAllowanceTransfer permit2,
        address router,
        address tokenIn,
        address tokenOut,
        PathKey[] memory path,
        uint256 amountIn,
        uint256 minOut,
        uint256 deadline
    ) internal {
        IERC20(tokenIn).forceApprove(address(permit2), amountIn);
        permit2.approve(tokenIn, router, SafeCast.toUint160(amountIn), SafeCast.toUint48(block.timestamp));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            IV4Router.ExactInputParams({
                currencyIn: Currency.wrap(tokenIn),
                path: path,
                amountIn: SafeCast.toUint128(amountIn),
                amountOutMinimum: SafeCast.toUint128(minOut)
            })
        );
        params[1] = abi.encode(tokenIn, amountIn);
        params[2] = abi.encode(tokenOut, minOut);
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(SWAP_ACTIONS, params);
        IUniversalRouter(router).execute(abi.encodePacked(V4_SWAP), inputs, deadline);
        permit2.approve(tokenIn, router, 0, 0);
        IERC20(tokenIn).forceApprove(address(permit2), 0);
    }

    // forge-lint: disable-end(calls-loop)
}
