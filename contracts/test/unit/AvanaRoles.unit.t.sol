// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaAccess} from "../../script/deploy/lib/AvanaAccess.sol";
import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {AvanaTest} from "../utils/AvanaTest.sol";

/// @title AvanaRolesUnitTest
/// @notice The role ids Avana adds to its AccessManager: two distinct non-zero ids, neither the admin nor the public
/// role, each with a label, and the delay `AvanaAccess` gives each role (12 hours; 4 to 5 days, or the configured delay
/// as it is on Ethereum Sepolia and the local chain).
/// @dev Role ids part of TEST-062 (role map). Which function takes which role, and who holds it, is tested in
/// `AccessManagerRoles.unit.t.sol` and with each contract that uses the role.
contract AvanaRolesUnitTest is AvanaTest {
    uint64 internal constant PUBLIC_ROLE = type(uint64).max;

    // TEST-062 verifies: REQ-ACCESS-003, REQ-ACCESS-006, REQ-ACCESS-008, REQ-ACCESS-009
    function test_TEST_062_roleIdsAreDistinctAndNotAdminOrPublic() public pure {
        uint64[2] memory ids = [AvanaRoles.TIGHTEN_ROLE, AvanaRoles.GOVERNANCE_ROLE];
        for (uint256 i; i < ids.length; ++i) {
            assertNotEq(ids[i], AvanaRoles.ADMIN_ROLE, "Avana role equals ADMIN_ROLE");
            assertNotEq(ids[i], PUBLIC_ROLE, "Avana role equals PUBLIC_ROLE");
            for (uint256 j = i + 1; j < ids.length; ++j) {
                assertNotEq(ids[i], ids[j], "two roles share an id");
            }
        }
    }

    // TEST-062 verifies: REQ-ACCESS-003
    function test_TEST_062_adminRoleIsTheManagersAdminRole() public view {
        assertEq(AvanaRoles.ADMIN_ROLE, accessManager.ADMIN_ROLE());
    }

    // TEST-062 verifies: REQ-ACCESS-003
    function test_TEST_062_everyRoleHasALabel() public pure {
        uint64[] memory ids = AvanaAccess.roles();
        assertEq(ids.length, 2);
        for (uint256 i; i < ids.length; ++i) {
            assertGt(bytes(AvanaAccess.roleLabel(ids[i])).length, 0, "empty label");
        }
        assertEq(AvanaAccess.roleLabel(AvanaRoles.TIGHTEN_ROLE), "AVANA_TIGHTEN_ROLE");
        assertEq(AvanaAccess.roleLabel(AvanaRoles.GOVERNANCE_ROLE), "AVANA_GOVERNANCE_ROLE");
    }

    // TEST-062 verifies: REQ-ACCESS-155
    /// @notice The tighten delay is 12 hours; off Ethereum Sepolia and the local chain (Ethereum and Base mainnet among
    /// them) the governance delay is the configured normal delay when it lies between 4 and 5 days, else 4 days.
    function test_TEST_062_roleDelays() public view {
        assertEq(AvanaAccess.roleDelay(AvanaRoles.TIGHTEN_ROLE, 0), 12 hours);
        uint256[3] memory others = [uint256(1), 8453, 84_532];
        for (uint256 i; i < others.length; ++i) {
            uint256 id = others[i];
            assertEq(AvanaAccess.governanceDelay(4 days, id), 4 days);
            assertEq(AvanaAccess.governanceDelay(5 days, id), 5 days);
            assertEq(AvanaAccess.governanceDelay(432_000, id), 432_000);
            assertEq(AvanaAccess.governanceDelay(4 days + 1, id), 4 days + 1);
            assertEq(AvanaAccess.governanceDelay(4 days - 1, id), 4 days);
            assertEq(AvanaAccess.governanceDelay(5 days + 1, id), 4 days);
            assertEq(AvanaAccess.governanceDelay(60, id), 4 days);
            assertEq(AvanaAccess.governanceDelay(30, id), 4 days);
            assertEq(AvanaAccess.governanceDelay(0, id), 4 days);
        }
    }

    // TEST-062 verifies: REQ-ACCESS-155
    /// @notice On Ethereum Sepolia and the local chain the governance delay is the configured one as it is, up to 5
    /// days; above 5 days it is 4 days.
    function test_TEST_062_testNetworkGovernanceDelay() public pure {
        uint256[2] memory ids = [AvanaAccess.SEPOLIA_CHAIN_ID, AvanaAccess.LOCAL_CHAIN_ID];
        for (uint256 i; i < ids.length; ++i) {
            assertEq(AvanaAccess.governanceDelay(30, ids[i]), 30);
            assertEq(AvanaAccess.governanceDelay(0, ids[i]), 0);
            assertEq(AvanaAccess.governanceDelay(432_000, ids[i]), 432_000);
            assertEq(AvanaAccess.governanceDelay(5 days, ids[i]), 5 days);
            assertEq(AvanaAccess.governanceDelay(5 days + 1, ids[i]), 4 days);
        }
    }

    // TEST-062 verifies: REQ-ACCESS-155
    /// @notice The one-argument governance delay and the role delay read the chain they run on.
    function test_TEST_062_governanceDelayReadsTheChain() public {
        assertEq(AvanaAccess.governanceDelay(30), 30, "local chain");
        vm.chainId(AvanaAccess.SEPOLIA_CHAIN_ID);
        assertEq(AvanaAccess.governanceDelay(30), 30, "Sepolia");
        assertEq(AvanaAccess.roleDelay(AvanaRoles.GOVERNANCE_ROLE, 30), 30, "Sepolia role delay");
        vm.chainId(1);
        assertEq(AvanaAccess.governanceDelay(30), 4 days, "Ethereum");
        assertEq(AvanaAccess.roleDelay(AvanaRoles.GOVERNANCE_ROLE, 30), 4 days, "Ethereum role delay");
        vm.chainId(8453);
        assertEq(AvanaAccess.governanceDelay(30), 4 days, "Base");
    }

    // TEST-062 verifies: REQ-ACCESS-155
    function testFuzz_TEST_062_governanceDelayStaysInRange(
        uint256 normal,
        uint256 chainId
    ) public pure {
        vm.assume(chainId != AvanaAccess.SEPOLIA_CHAIN_ID && chainId != AvanaAccess.LOCAL_CHAIN_ID);
        uint32 d = AvanaAccess.governanceDelay(normal, chainId);
        assertGe(d, 4 days);
        assertLe(d, 5 days);
    }

    // TEST-062 verifies: REQ-ACCESS-155
    function testFuzz_TEST_062_testNetworkDelayAtMostFiveDays(
        uint256 normal
    ) public pure {
        assertLe(AvanaAccess.governanceDelay(normal, AvanaAccess.SEPOLIA_CHAIN_ID), 5 days);
    }
}
