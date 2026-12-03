// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveAdapter} from "../../../src/interfaces/IAaveAdapter.sol";
import {IAvanaRouter} from "../../../src/interfaces/IAvanaRouter.sol";
import {DeployBase} from "./DeployBase.sol";
import {CoreStack} from "./DeployTypes.sol";
import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";

/// @title RouterDeployment
/// @notice The borrow router's targets and the check of a router at its address, shared by `03_DeployAvana` (which
/// deploys `AvanaBorrowRouter` in the run that builds the AaveAdapters forwarding for it) and `13_DeployRouters`.
abstract contract RouterDeployment is DeployBase {
    string internal constant BORROW_ROUTER = "AvanaBorrowRouter";
    string internal constant ACTION_ROUTER = "AvanaActionRouter";

    /// @notice The borrow router's targets: every stack's AaveAdapter, every FlashloanRepay as an operator, and the NFT
    /// managers of config `cfg` (`integrations[].positionManagers`: Uniswap v3 and Slipstream as v3 managers, Uniswap v4
    /// as the v4 PositionManager).
    function _borrowTargets(
        string memory cfg,
        CoreStack[] memory stacks
    ) internal view returns (address[] memory t, IAvanaRouter.TargetKind[] memory k) {
        uint256 n = _count(cfg, ".integrations");
        t = new address[](2 * stacks.length + 8 * n);
        k = new IAvanaRouter.TargetKind[](t.length);
        uint256 j;
        for (uint256 i = 0; i < stacks.length; ++i) {
            (t[j], k[j++]) = (stacks[i].aaveAdapter, IAvanaRouter.TargetKind.Adapter);
            if (stacks[i].flashloanRepay != address(0)) {
                (t[j], k[j++]) = (stacks[i].flashloanRepay, IAvanaRouter.TargetKind.Operator);
            }
        }
        for (uint256 i = 0; i < n; ++i) {
            string memory key = string.concat(".integrations[", vm.toString(i), "]");
            string memory kind = vm.parseJsonString(cfg, string.concat(key, ".kind"));
            IAvanaRouter.TargetKind managerKind = _eq(kind, "uniswap-v4")
                ? IAvanaRouter.TargetKind.PositionManagerV4
                : (_eq(kind, "uniswap-v3") || _eq(kind, "slipstream"))
                    ? IAvanaRouter.TargetKind.PositionManagerV3
                    : IAvanaRouter.TargetKind.None;
            if (managerKind == IAvanaRouter.TargetKind.None) continue;
            address[] memory managers = _addrs(cfg, string.concat(key, ".positionManagers"));
            for (uint256 m = 0; m < managers.length && j < t.length; ++m) {
                (t[j], k[j++]) = (managers[m], managerKind);
            }
        }
        (t, k) = _trimTargets(t, k, j);
    }

    function _trimTargets(
        address[] memory t,
        IAvanaRouter.TargetKind[] memory k,
        uint256 n
    ) internal pure returns (address[] memory, IAvanaRouter.TargetKind[] memory) {
        assembly ("memory-safe") {
            mstore(t, n)
            mstore(k, n)
        }
        return (t, k);
    }

    /// @notice Init code of router `name` (`AvanaBorrowRouter` or `AvanaActionRouter`) from its release artifact.
    function _routerCode(
        string memory name,
        address manager,
        address permit2,
        address feeSource,
        address[] memory targets,
        IAvanaRouter.TargetKind[] memory kinds
    ) internal view returns (bytes memory) {
        return bytes.concat(
            _artifact(string.concat(name, ".sol"), name), abi.encode(manager, permit2, feeSource, targets, kinds)
        );
    }

    /// @notice Checks that router `name` at its address in this namespace is the release's router built for this
    /// deployment: its runtime code is the code of the release artifact built with `permit2` and `feeSource` (a
    /// reference is built here by plain CREATE from the script, so call it outside any broadcast; the registry is
    /// storage, so the targets do not change the code), its authority is `manager`, and, for the borrow router, every
    /// AaveAdapter of `stacks` forwards for it. Reverts naming what differs.
    function _checkRouter(
        string memory name,
        address manager,
        address permit2,
        address feeSource,
        CoreStack[] memory stacks
    ) internal {
        address router = _predict(name);
        require(router.code.length != 0, string.concat(name, ": no code at its address"));
        address ref = _deploy(
            string.concat(name, " reference"),
            _routerCode(name, manager, permit2, feeSource, new address[](0), new IAvanaRouter.TargetKind[](0))
        );
        require(
            keccak256(router.code) == keccak256(ref.code),
            string.concat(
                name, ": the code at its address is not this release's router with this Permit2 and fee source"
            )
        );
        require(IAccessManaged(router).authority() == manager, string.concat(name, ": another AccessManager"));
        require(
            address(IAvanaRouter(router).PERMIT2()) == permit2 && IAvanaRouter(router).FEE_SOURCE() == feeSource,
            string.concat(name, ": another Permit2 or fee source")
        );
        if (!_eq(name, BORROW_ROUTER)) return;
        for (uint256 i = 0; i < stacks.length; ++i) {
            require(
                IAaveAdapter(stacks[i].aaveAdapter).ROUTER() == router,
                "an AaveAdapter forwards for another router: 03-avana and this step must share a namespace"
            );
        }
    }
}
