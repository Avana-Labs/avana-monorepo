// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {DeployAaveV4} from "../../script/deploy/01_DeployAaveV4.s.sol";
import {Test} from "forge-std/Test.sol";

/// @dev Exposes 01's base salt.
contract DeployAaveV4SaltHarness is DeployAaveV4 {
    function baseSaltOf(
        address sender,
        string memory network
    ) external view returns (bytes32) {
        return _baseSalt(sender, network);
    }
}

/// @title AaveV4DeploySaltUnitTest
/// @notice 01's base salt: without AVANA_DEPLOY_SALT it is the salt every earlier deployment used (so Ethereum, Base
/// and the existing networks keep their addresses); with it, a different one for the same sender and network.
contract AaveV4DeploySaltUnitTest is Test {
    bytes32 internal constant AAVE_V4_SALT = keccak256("AAVE_V4");
    DeployAaveV4SaltHarness internal h;

    function setUp() public {
        h = new DeployAaveV4SaltHarness();
    }

    /// @dev The salt as 01 computed it before AVANA_DEPLOY_SALT.
    function _before(
        address sender,
        string memory network
    ) internal pure returns (bytes32) {
        return bytes32(bytes20(sender)) | (keccak256(abi.encode(AAVE_V4_SALT, keccak256(bytes(network)))) >> 160);
    }

    function testFuzz_unsetIsTheSaltAsBefore(
        address sender,
        string memory network
    ) public {
        vm.setEnv("AVANA_DEPLOY_SALT", "");
        assertEq(h.baseSaltOf(sender, network), _before(sender, network));
    }

    function test_unsetIsTheSaltAsBeforeOnEveryNetwork() public {
        vm.setEnv("AVANA_DEPLOY_SALT", "");
        string[4] memory networks = ["ethereum", "base", "sepolia", "anvil"];
        address sender = 0xc107F8faf7276E299519FCC737d550e9d483EF01;
        for (uint256 i; i < networks.length; ++i) {
            assertEq(h.baseSaltOf(sender, networks[i]), _before(sender, networks[i]));
        }
    }

    function test_suffixGivesAnotherSaltWithTheSameSender() public {
        address sender = 0xc107F8faf7276E299519FCC737d550e9d483EF01;
        vm.setEnv("AVANA_DEPLOY_SALT", "sepolia-2");
        bytes32 s = h.baseSaltOf(sender, "sepolia");
        assertTrue(s != _before(sender, "sepolia"));
        assertEq(bytes20(s), bytes20(sender), "the sender stays in the high 20 bytes");
        vm.setEnv("AVANA_DEPLOY_SALT", "sepolia-3");
        assertTrue(h.baseSaltOf(sender, "sepolia") != s);
        vm.setEnv("AVANA_DEPLOY_SALT", "");
    }
}
