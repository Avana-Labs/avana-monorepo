// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaAccess} from "../../script/deploy/lib/AvanaAccess.sol";
import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {AvanaTest} from "../utils/AvanaTest.sol";
import {AccessManaged} from "@openzeppelin/contracts/access/manager/AccessManaged.sol";
import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";
import {IAccessManager} from "@openzeppelin/contracts/access/manager/IAccessManager.sol";

/// @dev A governed contract with one setter of each Avana role.
contract GovernedTarget is AccessManaged {
    uint256 public loosened;
    uint256 public tightened;

    constructor(
        address authority
    ) AccessManaged(authority) {}

    function loosen() external restricted {
        ++loosened;
    }

    function tighten() external restricted {
        ++tightened;
    }
}

/// @title AvanaRolesEscalationUnitTest
/// @notice What a holder of an Avana role cannot do on the AccessManager set up as the deployment sets it up: hand out
/// roles, move a function to another role, drop its own delay, or run a governance setter with the tighten role.
contract AvanaRolesEscalationUnitTest is AvanaTest {
    GovernedTarget internal target;
    address internal steward = makeAddr("riskSteward");

    function setUp() public {
        target = new GovernedTarget(address(accessManager));
        bytes4[] memory s = new bytes4[](1);
        vm.startPrank(aaveGovernanceExecutor);
        s[0] = GovernedTarget.loosen.selector;
        accessManager.setTargetFunctionRole(address(target), s, AvanaRoles.GOVERNANCE_ROLE);
        s[0] = GovernedTarget.tighten.selector;
        accessManager.setTargetFunctionRole(address(target), s, AvanaRoles.TIGHTEN_ROLE);
        accessManager.grantRole(AvanaRoles.TIGHTEN_ROLE, steward, 0);
        vm.stopPrank();
    }

    function _refused(
        address caller,
        bytes memory data
    ) internal {
        vm.prank(caller);
        (bool ok, bytes memory ret) = address(accessManager).call(data);
        assertFalse(ok, "an admin call went through");
        assertEq(
            ret,
            abi.encodeWithSelector(
                IAccessManager.AccessManagerUnauthorizedAccount.selector, caller, AvanaRoles.ADMIN_ROLE
            )
        );
    }

    function _notScheduled(
        bytes memory data
    ) internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            IAccessManager.AccessManagerNotScheduled.selector,
            accessManager.hashOperation(governanceMultisig, address(target), data)
        );
    }

    /// @notice Attack: a role holder (the Safe with both roles, the steward with the tighten role at no delay) tries
    /// every administrative call of the manager. Each needs the admin role, which only the DAO holds.
    function test_roleHoldersCannotAdministerTheManager() public {
        bytes4[] memory s = new bytes4[](1);
        s[0] = GovernedTarget.loosen.selector;
        address[3] memory holders = [governanceMultisig, steward, governor];
        for (uint256 i; i < holders.length; ++i) {
            address h = holders[i];
            _refused(h, abi.encodeCall(IAccessManager.grantRole, (AvanaRoles.ADMIN_ROLE, h, 0)));
            _refused(h, abi.encodeCall(IAccessManager.grantRole, (AvanaRoles.GOVERNANCE_ROLE, attacker, 0)));
            _refused(h, abi.encodeCall(IAccessManager.grantRole, (AvanaRoles.GOVERNANCE_ROLE, h, 0)));
            _refused(h, abi.encodeCall(IAccessManager.revokeRole, (AvanaRoles.ADMIN_ROLE, aaveGovernanceExecutor)));
            _refused(
                h, abi.encodeCall(IAccessManager.setRoleAdmin, (AvanaRoles.GOVERNANCE_ROLE, AvanaRoles.TIGHTEN_ROLE))
            );
            _refused(
                h, abi.encodeCall(IAccessManager.setRoleGuardian, (AvanaRoles.GOVERNANCE_ROLE, AvanaRoles.TIGHTEN_ROLE))
            );
            _refused(h, abi.encodeCall(IAccessManager.setGrantDelay, (AvanaRoles.GOVERNANCE_ROLE, 0)));
            _refused(h, abi.encodeCall(IAccessManager.labelRole, (AvanaRoles.GOVERNANCE_ROLE, "x")));
            _refused(
                h, abi.encodeCall(IAccessManager.setTargetFunctionRole, (address(target), s, AvanaRoles.TIGHTEN_ROLE))
            );
            _refused(h, abi.encodeCall(IAccessManager.setTargetAdminDelay, (address(target), 0)));
            _refused(h, abi.encodeCall(IAccessManager.setTargetClosed, (address(target), true)));
            _refused(h, abi.encodeCall(IAccessManager.updateAuthority, (address(target), h)));
        }
        (bool isAdmin,) = accessManager.hasRole(AvanaRoles.ADMIN_ROLE, governanceMultisig);
        assertFalse(isAdmin);
        assertEq(accessManager.getTargetFunctionRole(address(target), s[0]), AvanaRoles.GOVERNANCE_ROLE);
    }

    /// @notice Every Avana role is granted and guarded by the admin role alone: no Avana role administers another.
    function test_everyRoleIsAdministeredAndGuardedByTheAdminRole() public view {
        uint64[] memory ids = AvanaAccess.roles();
        assertGt(ids.length, 0);
        for (uint256 i; i < ids.length; ++i) {
            assertEq(accessManager.getRoleAdmin(ids[i]), AvanaRoles.ADMIN_ROLE);
            assertEq(accessManager.getRoleGuardian(ids[i]), AvanaRoles.ADMIN_ROLE);
        }
    }

    /// @notice Attack: the steward, who holds the tighten role with no delay, calls a governance setter, directly, through
    /// the manager's `execute`, or by scheduling it.
    function test_tightenHolderCannotRunAGovernanceSetter() public {
        vm.startPrank(steward);
        target.tighten();
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, steward));
        target.loosen();
        bytes memory data = abi.encodeCall(GovernedTarget.loosen, ());
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessManager.AccessManagerUnauthorizedCall.selector, steward, address(target), bytes4(data)
            )
        );
        accessManager.execute(address(target), data);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessManager.AccessManagerUnauthorizedCall.selector, steward, address(target), bytes4(data)
            )
        );
        accessManager.schedule(address(target), data, 0);
        vm.stopPrank();
        assertEq(target.loosened(), 0);
        assertEq(target.tightened(), 1);
    }

    /// @notice Attack: the Safe skips its delay. A governance setter runs only after being scheduled and after the
    /// role's delay; a tighten setter after 12 hours. Neither runs directly or early.
    function test_delayedHolderCannotActBeforeItsDelay() public {
        bytes memory loosen = abi.encodeCall(GovernedTarget.loosen, ());
        bytes memory tighten = abi.encodeCall(GovernedTarget.tighten, ());
        vm.startPrank(governanceMultisig);
        vm.expectRevert(_notScheduled(loosen));
        target.loosen();
        vm.expectRevert(_notScheduled(tighten));
        target.tighten();
        vm.stopPrank();

        assertEq(_delayOf(address(target), loosen), NORMAL_DELAY);
        assertEq(_delayOf(address(target), tighten), AvanaAccess.TIGHTEN_DELAY);
        (bytes32 id, uint256 readyAt) = _scheduleOp(governanceMultisig, address(target), loosen);
        assertEq(readyAt, block.timestamp + NORMAL_DELAY);
        vm.warp(readyAt - 1);
        vm.prank(governanceMultisig);
        vm.expectRevert(abi.encodeWithSelector(IAccessManager.AccessManagerNotReady.selector, id));
        accessManager.execute(address(target), loosen);
        assertEq(target.loosened(), 0);
        vm.warp(readyAt);
        vm.prank(governanceMultisig);
        accessManager.execute(address(target), loosen);
        assertEq(target.loosened(), 1);
    }

    /// @notice The DAO, as guardian, cancels a scheduled governance call; a stranger cannot.
    function test_scheduledCallCanBeCancelledByTheGuardianOnly() public {
        bytes memory loosen = abi.encodeCall(GovernedTarget.loosen, ());
        (, uint256 readyAt) = _scheduleOp(governanceMultisig, address(target), loosen);
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessManager.AccessManagerUnauthorizedCancel.selector,
                attacker,
                governanceMultisig,
                address(target),
                bytes4(loosen)
            )
        );
        accessManager.cancel(governanceMultisig, address(target), loosen);
        vm.prank(aaveGovernanceExecutor);
        accessManager.cancel(governanceMultisig, address(target), loosen);
        vm.warp(readyAt);
        vm.prank(governanceMultisig);
        vm.expectRevert();
        accessManager.execute(address(target), loosen);
        assertEq(target.loosened(), 0);
    }
}
