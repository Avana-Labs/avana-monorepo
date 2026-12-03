// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {AccessOperations, IAccessManagerOps} from "./lib/AccessOperations.sol";
import {AvanaAccess} from "./lib/AvanaAccess.sol";
import {CoreRecord} from "./lib/CoreRecord.sol";
import {CoreStack} from "./lib/DeployTypes.sol";
import {RouterDeployment} from "./lib/RouterDeployment.sol";
import {console2} from "forge-std/console2.sol";

/// @notice The Aave V4 calls this step reads and proposes on each Lend Spoke.
interface IRouterSpokeConfig {
    function isPositionManagerActive(
        address positionManager
    ) external view returns (bool);

    function updatePositionManager(
        address spoke,
        address positionManager,
        bool active
    ) external;
}

/// @title DeployRouters
/// @notice Step 13: Avana's two routers, through which the app sends every action as one transaction with its fee:
/// - `AvanaBorrowRouter`, which `03_DeployAvana` deploys in the run that builds the AaveAdapters forwarding for it, with
///   every stack's AaveAdapter, every FlashloanRepay as an operator, and the config's NFT managers
///   (`RouterDeployment._borrowTargets`). This step deploys nothing for it: it checks that the router at its address is
///   this release's, built with this Permit2 and fee source, under Avana's AccessManager, and that every AaveAdapter
///   forwards for it (`RouterDeployment._checkRouter`), and stops otherwise;
/// - `AvanaActionRouter`, CREATE3-deployed in 03's namespace, with each hub's Lend Spoke
///   (`aavePayload.hubs[].lendSpoke`) and the Umbrella of `umbrella.json` when `12-umbrella-local` has run; a kept one is
///   checked the same way. Swaps are CoW Protocol orders and use no router.
/// Both take Permit2 (`loopHook.permit2`) and the first stack's RiskModule as the source of the fee recipient.
/// - The operation `router-roles` the DAO sends at once as the manager's admin: `setTarget` to the governance role and
///   the revoke-only `removeTarget` to the tighten role, on both routers (`AvanaAccess`).
/// - The Aave calls that make the action router a position manager of each Lend Spoke (`updatePositionManager`): on a
///   local chain with `AVANA_SCHEDULE`, run by the Aave governance executor; elsewhere written to `routers.json` for the
///   Aave AIP.
/// - The operation `router-targets` for the governance Safe: each configured contract a router does not list yet (for
///   the borrow router, those 03 did not register, such as a stack a later run added).
/// Writes `deployments-local/<network>/routers.json` (both routers, Permit2, the fee source, the Lend Spokes and any Aave
/// calls still to make), which the release manifest and the webapp read.
/// Run: `script/deploy/step.sh 13-routers`.
contract DeployRouters is AccessOperations, CoreRecord, RouterDeployment {
    string internal cfg;
    address internal manager;

    function run() external {
        cfg = vm.readFile(_configPath(_network()));
        _useCoreNamespace();
        manager = _accessManager();
        CoreStack[] memory stacks = _stacks();
        require(stacks.length != 0, "no core stack: run 03-avana first");
        address permit2 = _addr(cfg, ".loopHook.permit2");
        require(permit2.code.length != 0, "loopHook.permit2 has no code");
        address feeSource = stacks[0].riskModule;
        (address[] memory bt, IAvanaRouter.TargetKind[] memory bk) = _borrowTargets(cfg, stacks);
        (address[] memory at, IAvanaRouter.TargetKind[] memory ak, address[] memory lendSpokes) = _actionTargets();
        // 03 deployed the borrow router with the AaveAdapters; whatever is at its address must be that router.
        address borrowRouter = _predict(BORROW_ROUTER);
        require(borrowRouter.code.length != 0, "AvanaBorrowRouter missing: run 03-avana (it deploys the borrow router)");
        _checkRouter(BORROW_ROUTER, manager, permit2, feeSource, stacks);

        vm.startBroadcast(deployer);
        address actionRouter =
            _deployOnce(ACTION_ROUTER, _routerCode(ACTION_ROUTER, manager, permit2, feeSource, at, ak));
        vm.stopBroadcast();
        _checkRouter(ACTION_ROUTER, manager, permit2, feeSource, stacks);

        _roles(borrowRouter, actionRouter);
        _targets(borrowRouter, bt, bk, actionRouter, at, ak);
        bytes[] memory aaveCalls = _lendManagers(actionRouter, lendSpokes);
        _write([borrowRouter, actionRouter, permit2, feeSource], lendSpokes, aaveCalls);
    }

    // ─── Targets ───

    function _actionTargets()
        private
        view
        returns (address[] memory t, IAvanaRouter.TargetKind[] memory k, address[] memory lendSpokes)
    {
        uint256 hubs = _count(cfg, ".aavePayload.hubs");
        string memory umbrellaPath = _outputPath("umbrella");
        bool umbrella = vm.exists(umbrellaPath);
        t = new address[](hubs + (umbrella ? 1 : 0));
        k = new IAvanaRouter.TargetKind[](t.length);
        lendSpokes = new address[](hubs);
        uint256 j;
        for (uint256 i = 0; i < hubs; ++i) {
            string memory label =
                vm.parseJsonString(cfg, string.concat(".aavePayload.hubs[", vm.toString(i), "].lendSpoke"));
            lendSpokes[i] = _addr(cfg, string.concat(".aave.spokes.", label));
            (t[j], k[j++]) = (lendSpokes[i], IAvanaRouter.TargetKind.LendSpoke);
        }
        if (umbrella) {
            // umbrella.json is 12_DeployUmbrella's one record or, after a test network's coverage (umbrella-coverage),
            // one record per covered debt reserve, all naming the same Umbrella.
            string memory u = vm.readFile(umbrellaPath);
            address umbrellaAddress = vm.keyExistsJson(u, ".umbrella")
                ? vm.parseJsonAddress(u, ".umbrella")
                : vm.parseJsonAddress(u, "[0].umbrella");
            (t[j], k[j++]) = (umbrellaAddress, IAvanaRouter.TargetKind.Umbrella);
        }
    }

    // ─── Contracts ───

    /// @dev `name` at its address in 03's namespace; kept when already there.
    function _deployOnce(
        string memory name,
        bytes memory initCode
    ) private returns (address a) {
        a = _predict(name);
        if (a.code.length != 0) {
            console2.log(string.concat(name, ": kept"), a);
            return a;
        }
        a = _deploy3(name, initCode);
        console2.log(name, a);
    }

    // ─── Governance ───

    /// @dev The DAO's function roles on both routers.
    function _roles(
        address borrowRouter,
        address actionRouter
    ) private {
        Operation memory op = _newOperation("router-roles", 4);
        address[2] memory routers = [borrowRouter, actionRouter];
        for (uint256 i = 0; i < 2; ++i) {
            _role(op, routers[i], AvanaAccess.routerGovernanceSelectors(), AvanaRoles.GOVERNANCE_ROLE, "setTarget");
            _role(op, routers[i], AvanaAccess.routerTightenSelectors(), AvanaRoles.TIGHTEN_ROLE, "removeTarget");
        }
        _sendAsDao(manager, op, _addr(cfg, ".governance.aaveGovernanceExecutor"));
    }

    function _role(
        Operation memory op,
        address router,
        bytes4[] memory selectors,
        uint64 role,
        string memory what
    ) private view {
        if (IAccessManagerOps(manager).getTargetFunctionRole(router, selectors[0]) == role) return;
        _add(
            op,
            manager,
            abi.encodeCall(IAccessManagerOps.setTargetFunctionRole, (router, selectors, role)),
            string.concat("Router ", what, " to its role")
        );
    }

    /// @dev Configured contracts a router does not list yet, for the governance Safe.
    function _targets(
        address borrowRouter,
        address[] memory bt,
        IAvanaRouter.TargetKind[] memory bk,
        address actionRouter,
        address[] memory at,
        IAvanaRouter.TargetKind[] memory ak
    ) private {
        Operation memory op = _newOperation("router-targets", bt.length + at.length);
        _missing(op, borrowRouter, bt, bk);
        _missing(op, actionRouter, at, ak);
        _scheduleAs(manager, op, _addr(cfg, ".governance.governanceSafe"));
    }

    function _missing(
        Operation memory op,
        address router,
        address[] memory t,
        IAvanaRouter.TargetKind[] memory k
    ) private view {
        for (uint256 i = 0; i < t.length; ++i) {
            if (IAvanaRouter(router).targetKind(t[i]) == k[i]) continue;
            _add(
                op,
                router,
                abi.encodeCall(IAvanaRouter.setTarget, (t[i], k[i])),
                string.concat("Register ", vm.toString(t[i]))
            );
        }
    }

    /// @dev The action router as a position manager of each Lend Spoke: run by the Aave governance executor on a local
    /// chain with `AVANA_SCHEDULE`; otherwise returned for the Aave AIP. Returns the calls still to make.
    function _lendManagers(
        address actionRouter,
        address[] memory lendSpokes
    ) private returns (bytes[] memory calls) {
        address configurator = _addr(cfg, ".aave.spokeConfigurator");
        calls = new bytes[](lendSpokes.length);
        uint256 n;
        bool send = _isLocalChain(block.chainid) && vm.envOr("AVANA_SCHEDULE", false);
        for (uint256 i = 0; i < lendSpokes.length; ++i) {
            if (IRouterSpokeConfig(lendSpokes[i]).isPositionManagerActive(actionRouter)) continue;
            bytes memory data =
                abi.encodeCall(IRouterSpokeConfig.updatePositionManager, (lendSpokes[i], actionRouter, true));
            if (send) {
                vm.broadcast(_addr(cfg, ".aaveLocal.payloadsController"));
                IAaveExecutor(_addr(cfg, ".aave.governanceExecutor"))
                    .executeTransaction(configurator, 0, "", data, false);
                console2.log("action router: position manager of Lend Spoke", lendSpokes[i]);
            } else {
                calls[n++] = abi.encode(configurator, data);
                console2.log("Aave AIP: updatePositionManager for the action router on", lendSpokes[i]);
            }
        }
        assembly ("memory-safe") {
            mstore(calls, n)
        }
    }

    // ─── Output ───

    function _write(
        address[4] memory addrs,
        address[] memory lendSpokes,
        bytes[] memory aaveCalls
    ) private {
        string memory record = "routers";
        vm.serializeUint(record, "chainId", block.chainid);
        vm.serializeAddress(record, "borrowRouter", addrs[0]);
        vm.serializeAddress(record, "actionRouter", addrs[1]);
        vm.serializeAddress(record, "permit2", addrs[2]);
        vm.serializeAddress(record, "feeSource", addrs[3]);
        vm.serializeBytes(record, "aavePositionManagerCalls", aaveCalls);
        vm.writeJson(vm.serializeAddress(record, "lendSpokes", lendSpokes), _outputPath(record));
        console2.log("routers", _outputPath(record));
    }
}
