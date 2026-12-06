// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";

/// @notice The adapter called through its `ROUTER`: the router appends the wallet to the calldata, and the adapter acts
/// for that wallet (the last 20 bytes), never for the router or for bytes elsewhere in the call.
contract AaveAdapterRouterUnitTest is AaveAdapterTestBase {
    address internal constant ROUTER = address(uint160(uint256(keccak256("avana.test.adapter-router"))));

    function _adapterRouter() internal pure override returns (address) {
        return ROUTER;
    }

    /// @dev `call` from the router with `wallet` appended, as the router forwards a wallet's call.
    function _routed(
        bytes memory call,
        address wallet
    ) internal returns (bytes memory ret) {
        vm.prank(ROUTER);
        bool ok;
        (ok, ret) = address(adapter).call(abi.encodePacked(call, wallet));
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function test_router_pledgesForTheWalletInTheSuffix() public {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        bytes memory ret = _routed(abi.encodeCall(IAaveAdapter.pledge, (key)), alice);
        (uint256 marketId, uint128 credit) = abi.decode(ret, (uint256, uint128));
        assertEq(marketId, FULL);
        assertEq(credit, 1e18);
        assertEq(_supplied(alice, FULL), 1e18, "the suffix wallet's account is supplied");
        assertTrue(adapter.accountOf(alice, FULL) != address(0));
        assertEq(adapter.accountOf(ROUTER, FULL), address(0), "the router gets no account");
    }

    function test_router_withdrawsForTheWalletInTheSuffix() public {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(alice, key);
        _routed(abi.encodeCall(IAaveAdapter.withdraw, (key, 0, 0, 0, alice)), alice);
        assertEq(pm.ownerOf(uint256(key)), alice, "the whole position goes back to the wallet");
        assertEq(_supplied(alice, FULL), 0);
    }

    function test_router_refusesAWithdrawalForAnotherWallet() public {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(alice, key);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotPositionOwner.selector, key, bob));
        _routed(abi.encodeCall(IAaveAdapter.withdraw, (key, 0, 0, 0, bob)), bob);
        assertEq(_supplied(alice, FULL), 1e18);
    }

    function test_router_multicallPassesTheSuffixToEachCall() public {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IAaveAdapter.pledge, (key));
        calls[1] = abi.encodeCall(IAaveAdapter.borrow, (FULL, DEBT_RESERVE, 1e17, alice));
        uint256 before = usdc.balanceOf(alice);
        _routed(abi.encodeWithSignature("multicall(bytes[])", calls), alice);
        assertEq(_supplied(alice, FULL), 1e18, "pledged for the suffix wallet");
        assertEq(usdc.balanceOf(alice) - before, 1e17, "borrowed for the suffix wallet");
        assertEq(adapter.accountOf(ROUTER, FULL), address(0), "the router gets no account");
    }

    function test_suffixFromAnotherCallerIsIgnored() public {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1e18);
        _pledge(alice, key);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotPositionOwner.selector, key, bob));
        (bool ok,) =
            address(adapter).call(abi.encodePacked(abi.encodeCall(IAaveAdapter.withdraw, (key, 0, 0, 0, bob)), alice));
        assertTrue(ok, "expectRevert matched the revert");
        assertEq(_supplied(alice, FULL), 1e18);
    }
}
