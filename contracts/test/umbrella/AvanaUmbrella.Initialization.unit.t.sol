// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaUmbrella} from "../../src/umbrella/AvanaUmbrella.sol";
import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title AvanaUmbrellaInitializationTest
/// @notice Who can initialize and upgrade the Umbrella: nobody initializes an implementation or initializes the proxy
/// again, and only the owner of the proxy's admin upgrades it.
contract AvanaUmbrellaInitializationTest is UmbrellaSpokeBaseTest {
    bytes32 internal constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    address internal attacker = makeAddr("attacker");

    function _implementation(
        address proxy
    ) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, IMPLEMENTATION_SLOT))));
    }

    /// @notice Attack: take over an implementation contract by initializing it, then use it (a self-destruct or a
    /// delegatecall in a later version) against the proxy. Both a fresh implementation and the one behind the proxy
    /// refuse.
    function test_implementationCannotBeInitialized() public {
        AvanaUmbrella fresh = new AvanaUmbrella();
        address live = _implementation(address(umbrella));
        assertTrue(live != address(0) && live != address(umbrella), "the proxy's implementation");
        vm.startPrank(attacker);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        fresh.initialize(attacker, attacker, address(umbrellaStakeTokenImpl), address(transparentProxyFactory));
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        AvanaUmbrella(live)
            .initialize(attacker, attacker, address(umbrellaStakeTokenImpl), address(transparentProxyFactory));
        vm.stopPrank();
        assertFalse(AvanaUmbrella(live).hasRole(bytes32(0), attacker));
    }

    /// @notice Attack: initialize the proxy a second time to become its admin.
    function test_proxyCannotBeInitializedAgain() public {
        vm.prank(attacker);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        umbrella.initialize(attacker, attacker, address(umbrellaStakeTokenImpl), address(transparentProxyFactory));
        vm.prank(defaultAdmin);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        umbrella.initialize(attacker, attacker, address(umbrellaStakeTokenImpl), address(transparentProxyFactory));
        assertFalse(umbrella.hasRole(bytes32(0), attacker));
        assertTrue(umbrella.hasRole(bytes32(0), defaultAdmin));
    }

    /// @notice Attack: initialize the stake token implementation every stake token proxy points at.
    function test_stakeTokenImplementationCannotBeInitialized() public {
        vm.prank(attacker);
        (bool ok,) = address(umbrellaStakeTokenImpl)
            .call(
                abi.encodeWithSignature(
                    "initialize(address,string,string,address,uint256,uint256)",
                    IERC20(address(underlying6Decimals)),
                    "x",
                    "x",
                    attacker,
                    uint256(1),
                    uint256(1)
                )
            );
        assertFalse(ok, "the implementation took an initialization");
    }

    /// @notice Only the owner of the proxy's admin contract upgrades the Umbrella; anyone else is refused, at the admin
    /// contract and at the proxy.
    function test_onlyTheAdminOwnerUpgradesTheProxy() public {
        address admin = transparentProxyFactory.getProxyAdmin(address(umbrella));
        address next = address(new AvanaUmbrella());
        address before = _implementation(address(umbrella));
        bytes memory upgrade =
            abi.encodeWithSignature("upgradeAndCall(address,address,bytes)", address(umbrella), next, "");

        vm.startPrank(attacker);
        (bool ok,) = admin.call(upgrade);
        assertFalse(ok, "a stranger upgraded through the admin contract");
        (ok,) = address(umbrella).call(abi.encodeWithSignature("upgradeToAndCall(address,bytes)", next, ""));
        assertFalse(ok, "a stranger upgraded at the proxy");
        vm.stopPrank();
        assertEq(_implementation(address(umbrella)), before);

        vm.prank(defaultAdmin);
        (ok,) = admin.call(upgrade);
        assertTrue(ok, "the admin's owner upgrades");
        assertEq(_implementation(address(umbrella)), next);
        assertTrue(umbrella.hasRole(bytes32(0), defaultAdmin), "state kept");
    }
}
