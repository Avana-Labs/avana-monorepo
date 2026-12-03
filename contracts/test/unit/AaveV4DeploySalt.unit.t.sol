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

    /// @dev One test with fixed cases, not a fuzz test: `AVANA_DEPLOY_SALT` is process-wide, and forge runs tests and
    /// fuzz cases on parallel threads, so a test that sets it races any other case that reads it.
    function test_saltFollowsTheDeploySaltEnv() public {
        address[5] memory senders = [
            address(0),
            address(1),
            0xc107F8faf7276E299519FCC737d550e9d483EF01,
            0x7109709ECfa91a80626fF3989D68f67F5b1DD12D,
            address(type(uint160).max)
        ];
        string[7] memory networks = ["ethereum", "base", "sepolia", "anvil", "", "  ", unicode"réseau-üñï"];

        // Unset or empty, it is the salt as before, for every sender and network.
        vm.setEnv("AVANA_DEPLOY_SALT", "");
        for (uint256 i; i < senders.length; ++i) {
            for (uint256 j; j < networks.length; ++j) {
                assertEq(h.baseSaltOf(senders[i], networks[j]), _before(senders[i], networks[j]));
            }
        }

        // A suffix gives another salt with the same sender, and each suffix its own.
        for (uint256 i; i < senders.length; ++i) {
            vm.setEnv("AVANA_DEPLOY_SALT", "sepolia-2");
            bytes32 s = h.baseSaltOf(senders[i], "sepolia");
            assertTrue(s != _before(senders[i], "sepolia"));
            assertEq(bytes20(s), bytes20(senders[i]), "the sender stays in the high 20 bytes");
            vm.setEnv("AVANA_DEPLOY_SALT", "sepolia-3");
            assertTrue(h.baseSaltOf(senders[i], "sepolia") != s);
        }
        vm.setEnv("AVANA_DEPLOY_SALT", "");
    }
}
