// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {AaveGuardianRole} from "./lib/AaveGuardianRole.sol";
import {
    AAssetListing,
    ADynamicReserveConfig,
    AFlags,
    AInterestRateData,
    ALiquidationConfigUpdate,
    AReserveConfig,
    AReserveListing,
    ARoleMembership,
    ARoleUpdate,
    ASpokeAssetConfig,
    ASpokeConfig,
    ASpokeToAssetsAddition,
    ATargetFunctionRoleUpdate,
    AavePayloads,
    IAaveHubLimits,
    IAaveListedViews
} from "./lib/AavePayloads.sol";

/// @notice The Aave AccessManager's views the Guardian grant reads, so a rerun adds only what is missing.
interface IGuardianAccessViews {
    function isRoleLabeled(
        uint64 roleId
    ) external view returns (bool);
    function hasRole(
        uint64 roleId,
        address account
    ) external view returns (bool isMember, uint32 executionDelay);
    function getTargetFunctionRole(
        address target,
        bytes4 selector
    ) external view returns (uint64);
}

interface IFlashAcl {
    function addFlashBorrower(
        address borrower
    ) external;
    function isFlashBorrower(
        address borrower
    ) external view returns (bool);
}

interface ITestTokenMint {
    function mint(
        address to,
        uint256 amount
    ) external;
    function approve(
        address spender,
        uint256 amount
    ) external returns (bool);
}

interface ILendSpoke {
    function getReserveId(
        address hub,
        uint256 assetId
    ) external view returns (uint256);
    function supply(
        uint256 reserveId,
        uint256 amount,
        address onBehalfOf
    ) external returns (uint256, uint256);
    function getUserSuppliedAssets(
        uint256 reserveId,
        address user
    ) external view returns (uint256);
}

/// @title AaveDeploymentPayload
/// @notice The Aave-side deployment AIPs (governance README, "Deployment AIP (per chain)"), each an Aave V4 payload on
/// Aave's config engine run by the governance executor, kept apart from Avana's own deployment: they name Avana's
/// contracts only by address.
/// - `AvanaDeployment`: for every Hub and every debt asset of `aavePayload.debtAssets`, the Hub asset with its kinked rate
///   curve; the Lend Spoke on it (open to lenders, no draw) and each CDP Spoke of that Hub (its draw cap, no supply);
///   the debt reserves on those Spokes, the CDP ones not borrowable (Avana's `deployCdpSpoke` requires every borrowable
///   reserve to be an approved debt reserve, and `enableDebtReserve` comes later); each CDP Spoke's liquidation
///   configuration (target health factor, health factor for the max bonus, bonus factor), copied from the CDP Spoke's
///   reference Spoke (`listing.spokes[].referenceSpoke`, read on chain).
/// - `AvanaBootstrapSupply` (test networks): the DAO treasury's bootstrap supply of each Lend Spoke, from the executor.
/// - `AvanaFlashBorrowers` (Aave V3): `FLASH_BORROWER` for Avana's operator FlashLiquidators (`avana.json`).
/// @dev On Ethereum and Base the script writes the payloads' actions only (`aip-<name>.json`) for the AIP author; on
/// test networks it deploys and executes them as the PayloadsController stand-in.
///
/// Pieces, for a mainnet deployment that adds Avana onto Aave's existing Hubs and Spokes one part at a time (every
/// variable optional; unset, the step writes everything as before):
/// - `AVANA_PAYLOAD_PARTS`: comma-separated, of `hub-assets` (the debt assets on each Hub), `lend-spokes`,
///   `cdp-spokes` (the collateral side: each CDP Spoke on its Hub's debt assets, its reserves and liquidation
///   configuration), `guardian`, `bootstrap` (test networks) and `flash-borrowers`.
/// - `AVANA_PAYLOAD_HUBS`: the `aavePayload.hubs` labels to cover; `AVANA_PAYLOAD_SPOKES`: the CDP Spoke labels to
///   cover (one Spoke only, for example). A label the config does not name stops the run.
/// - `AVANA_PAYLOAD_PIECE`: a suffix for the AIP file of a piece (`aip-AvanaDeployment-<piece>.json`), so a second
///   piece does not overwrite the first.
/// A Spoke piece without `hub-assets` needs each debt asset already listed on its Hub, and stops otherwise rather than
/// write a reserve on an asset the Hub does not have.
/// The config is parsed once (`_load`): every key read, and every `$file:path` reference resolved, a single time.
contract AaveDeploymentPayload is AavePayloads {
    /// @notice One debt asset of `aavePayload.debtAssets`.
    struct DebtAsset {
        address token;
        address priceSource;
        bool lendOnly;
        uint40 drawCap;
        bool hasSupplyCap;
        uint40 supplyCap;
        uint256 bootstrapSupply;
    }

    /// @notice One Hub of `aavePayload.hubs`, with what each debt asset (same index as `assets`) takes on it.
    struct HubConfig {
        string label;
        address hub;
        address irStrategy;
        address lendSpoke;
        string[] cdpLabels;
        address[] cdpSpokes;
        bool[] assetOn;
        uint256[] liquidityFee;
        AInterestRateData[] rateModel;
    }

    /// @notice The parsed config and the selected pieces.
    struct Cfg {
        address hubConfigurator;
        address spokeConfigurator;
        address treasurySpoke;
        DebtAsset[] assets;
        HubConfig[] hubs;
        string parts;
        string spokes;
    }

    string internal cfg;
    address internal executor;
    address internal controller;
    address internal engine;
    bool internal execute;

    string internal constant ALL_PARTS = ",hub-assets,lend-spokes,cdp-spokes,guardian,bootstrap,flash-borrowers,";

    function run() external {
        cfg = vm.readFile(_configPath(_network()));
        execute = block.chainid != 1 && block.chainid != 8453;
        executor = _addr(cfg, ".aave.governanceExecutor");
        controller = execute ? _addr(cfg, ".aaveLocal.payloadsController") : address(0);
        engine = _addr(cfg, ".aave.configEngine");
        // DAO-side contracts (the payloads and their data) come from the PayloadsController stand-in, never Avana's
        // deployer: the two deployments only exchange addresses.
        deployer = controller;
        Cfg memory c = _load();
        string memory piece = vm.envOr("AVANA_PAYLOAD_PIECE", string(""));
        string memory suffix = bytes(piece).length == 0 ? "" : string.concat("-", piece);
        _shipPayload(string.concat("AvanaDeployment", suffix), _deployment(c), engine, executor, controller, execute);
        if (execute && _part(c, "bootstrap")) {
            _shipPayload(
                string.concat("AvanaBootstrapSupply", suffix), _bootstrap(c), engine, executor, controller, true
            );
        }
        if (_part(c, "flash-borrowers")) {
            _shipPayload(
                string.concat("AvanaFlashBorrowers", suffix), _flashBorrowers(), engine, executor, controller, execute
            );
        }
    }

    // ─── Config, parsed once ───

    /// @notice Reads the whole `aave`/`aavePayload` config once and applies the piece filters.
    function _load() internal view returns (Cfg memory c) {
        c.parts = _list(vm.envOr("AVANA_PAYLOAD_PARTS", string("")), ALL_PARTS);
        c.spokes = _list(vm.envOr("AVANA_PAYLOAD_SPOKES", string("")), "");
        string memory hubsOnly = _list(vm.envOr("AVANA_PAYLOAD_HUBS", string("")), "");
        c.hubConfigurator = _addr(cfg, ".aave.hubConfigurator");
        c.spokeConfigurator = _addr(cfg, ".aave.spokeConfigurator");
        c.treasurySpoke = _addr(cfg, ".aave.treasurySpoke");

        uint256 nAssets = _count(cfg, ".aavePayload.debtAssets");
        c.assets = new DebtAsset[](nAssets);
        for (uint256 i = 0; i < nAssets; ++i) {
            c.assets[i] = _loadAsset(i);
        }

        uint256 nHubs = _count(cfg, ".aavePayload.hubs");
        uint256 kept;
        HubConfig[] memory hubs = new HubConfig[](nHubs);
        string memory known = ",";
        string memory knownSpokes = ",";
        for (uint256 h = 0; h < nHubs; ++h) {
            string memory label = vm.parseJsonString(cfg, string.concat(_hk(h), ".label"));
            known = string.concat(known, label, ",");
            string[] memory cdps = vm.parseJsonStringArray(cfg, string.concat(_hk(h), ".cdpSpokes"));
            for (uint256 s = 0; s < cdps.length; ++s) {
                knownSpokes = string.concat(knownSpokes, cdps[s], ",");
            }
            if (bytes(hubsOnly).length != 0 && !_has(hubsOnly, label)) continue;
            hubs[kept++] = _loadHub(h, label, cdps, nAssets);
        }
        _requireKnown(hubsOnly, known, "AVANA_PAYLOAD_HUBS");
        _requireKnown(c.spokes, knownSpokes, "AVANA_PAYLOAD_SPOKES");
        _requireKnown(c.parts, ALL_PARTS, "AVANA_PAYLOAD_PARTS");
        assembly ("memory-safe") {
            mstore(hubs, kept)
        }
        c.hubs = hubs;
    }

    function _loadAsset(
        uint256 i
    ) private view returns (DebtAsset memory a) {
        string memory k = _ak(i);
        a.token = _addr(cfg, string.concat(k, ".token"));
        if (vm.keyExistsJson(cfg, string.concat(k, ".priceSource"))) {
            a.priceSource = _addr(cfg, string.concat(k, ".priceSource"));
        }
        a.lendOnly = _assetLendOnly(cfg, i);
        if (vm.keyExistsJson(cfg, string.concat(k, ".drawCap"))) {
            a.drawCap = uint40(vm.parseJsonUint(cfg, string.concat(k, ".drawCap")));
        }
        a.hasSupplyCap = vm.keyExistsJson(cfg, string.concat(k, ".supplyCap"));
        if (a.hasSupplyCap) a.supplyCap = uint40(vm.parseJsonUint(cfg, string.concat(k, ".supplyCap")));
        if (vm.keyExistsJson(cfg, string.concat(k, ".bootstrapSupply"))) {
            a.bootstrapSupply = vm.parseJsonUint(cfg, string.concat(k, ".bootstrapSupply"));
        }
    }

    function _loadHub(
        uint256 h,
        string memory label,
        string[] memory cdps,
        uint256 nAssets
    ) private view returns (HubConfig memory x) {
        x.label = label;
        x.hub = _hubAddress(label);
        x.irStrategy = _addr(cfg, string.concat(".aave.irStrategies.", label));
        x.lendSpoke = _spoke(vm.parseJsonString(cfg, string.concat(_hk(h), ".lendSpoke")));
        x.cdpLabels = cdps;
        x.cdpSpokes = new address[](cdps.length);
        for (uint256 s = 0; s < cdps.length; ++s) {
            x.cdpSpokes[s] = _spoke(cdps[s]);
        }
        x.assetOn = new bool[](nAssets);
        x.liquidityFee = new uint256[](nAssets);
        x.rateModel = new AInterestRateData[](nAssets);
        for (uint256 i = 0; i < nAssets; ++i) {
            x.assetOn[i] = _assetOnHub(cfg, i, label);
            x.liquidityFee[i] = _liquidityFee(i, label);
            x.rateModel[i] = _rateModel(i, label);
        }
    }

    function _hubAddress(
        string memory label
    ) private view returns (address) {
        uint256 n = _count(cfg, ".aave.hubs");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".aave.hubs[", vm.toString(i), "]");
            if (_eq(vm.parseJsonString(cfg, string.concat(k, ".label")), label)) {
                return _addr(cfg, string.concat(k, ".hub"));
            }
        }
        revert(string.concat("no aave.hubs entry ", label));
    }

    function _spoke(
        string memory label
    ) private view returns (address) {
        return _addr(cfg, string.concat(".aave.spokes.", label));
    }

    function _hk(
        uint256 h
    ) private pure returns (string memory) {
        return string.concat(".aavePayload.hubs[", vm.toString(h), "]");
    }

    function _ak(
        uint256 i
    ) private pure returns (string memory) {
        return string.concat(".aavePayload.debtAssets[", vm.toString(i), "]");
    }

    /// @notice The `listing.spokes` reference Spoke of CDP Spoke `label`.
    function _referenceSpokeOf(
        string memory label
    ) private view returns (address) {
        uint256 n = _count(cfg, ".listing.spokes");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".listing.spokes[", vm.toString(i), "]");
            if (_eq(vm.parseJsonString(cfg, string.concat(k, ".label")), label)) {
                return _addr(cfg, string.concat(k, ".referenceSpoke"));
            }
        }
        revert(string.concat("no listing.spokes entry ", label));
    }

    /// @notice The asset's liquidity fee (its reserve factor, bps) on Hub `label`:
    /// `.aavePayload.debtAssets[i].liquidityFeeByHub.<label>`, else its `.liquidityFeeBps`, else 0. Applied when the
    /// asset is listed on the Hub.
    function _liquidityFee(
        uint256 i,
        string memory label
    ) private view returns (uint256) {
        string memory k = string.concat(_ak(i), ".liquidityFeeByHub.", label);
        if (vm.keyExistsJson(cfg, k)) return vm.parseJsonUint(cfg, k);
        k = string.concat(_ak(i), ".liquidityFeeBps");
        return vm.keyExistsJson(cfg, k) ? vm.parseJsonUint(cfg, k) : 0;
    }

    /// @notice The asset's rate curve on Hub `label`, in bps: `.aavePayload.debtAssets[i].rateModelByHub.<label>`, else
    /// its `.rateModel`, else 90 % optimal usage, 0 base, 4 % and 60 % growth. Applied when the asset is listed on the
    /// Hub; an asset listed earlier keeps its curve (a change is an 11-changes rate change).
    function _rateModel(
        uint256 i,
        string memory label
    ) private view returns (AInterestRateData memory) {
        string memory k = string.concat(_ak(i), ".rateModelByHub.", label);
        if (!vm.keyExistsJson(cfg, k)) k = string.concat(_ak(i), ".rateModel");
        if (!vm.keyExistsJson(cfg, k)) return AInterestRateData(9000, 0, 400, 6000);
        return AInterestRateData(
            uint16(vm.parseJsonUint(cfg, string.concat(k, ".optimalUsageBps"))),
            uint32(vm.parseJsonUint(cfg, string.concat(k, ".baseDrawnRateBps"))),
            uint32(vm.parseJsonUint(cfg, string.concat(k, ".rateGrowthBeforeOptimalBps"))),
            uint32(vm.parseJsonUint(cfg, string.concat(k, ".rateGrowthAfterOptimalBps")))
        );
    }

    // ─── Piece filters ───

    /// @notice `",a,b,"` from `"a, b"`, or `fallback_` when `s` is empty.
    function _list(
        string memory s,
        string memory fallback_
    ) private pure returns (string memory out) {
        if (bytes(s).length == 0) return fallback_;
        string[] memory items = vm.split(s, ",");
        out = ",";
        for (uint256 i = 0; i < items.length; ++i) {
            string memory t = vm.trim(items[i]);
            if (bytes(t).length != 0) out = string.concat(out, t, ",");
        }
    }

    function _has(
        string memory list,
        string memory item
    ) private pure returns (bool) {
        return vm.contains(list, string.concat(",", item, ","));
    }

    /// @notice Every item of `list` is in `known`: a misspelt label stops the run instead of leaving a piece out.
    function _requireKnown(
        string memory list,
        string memory known,
        string memory name
    ) private pure {
        if (bytes(list).length == 0) return;
        string[] memory items = vm.split(list, ",");
        for (uint256 i = 0; i < items.length; ++i) {
            if (bytes(items[i]).length == 0) continue;
            require(_has(known, items[i]), string.concat(name, ": unknown ", items[i]));
        }
    }

    function _part(
        Cfg memory c,
        string memory part
    ) private pure returns (bool) {
        return _has(c.parts, part);
    }

    function _cdpSelected(
        Cfg memory c,
        string memory label
    ) private pure returns (bool) {
        return bytes(c.spokes).length == 0 || _has(c.spokes, label);
    }

    // ─── Payloads ───

    /// @notice Whether `spoke` is on Hub asset `token` already (its reserve is listed in the same AIP action).
    function _spokeOn(
        address hub,
        address token,
        address spoke
    ) private view returns (bool) {
        if (!IAaveListedViews(hub).isUnderlyingListed(token)) return false;
        return IAaveListedViews(hub).isSpokeListed(IAaveHubLimits(hub).getAssetId(token), spoke);
    }

    function _deployment(
        Cfg memory c
    ) private view returns (Builder memory b) {
        b = _newBuilder();
        for (uint256 h = 0; h < c.hubs.length; ++h) {
            if (_part(c, "hub-assets")) _hubAssets(b, c, c.hubs[h]);
            _hubSpokes(b, c, c.hubs[h]);
        }
        if (_part(c, "guardian")) _guardianRole(b);
    }

    /// @notice REQ-ACCESS-070: the Aave Protocol Guardian's one-way `freezeReserve` and `pauseReserve` on the
    /// chain's SpokeConfigurator, in a role of their own that the Guardian and the Domain Admin (the executor) hold.
    function _guardianRole(
        Builder memory b
    ) private view {
        address am = _addr(cfg, ".aave.accessManager");
        address configurator = _addr(cfg, ".aave.spokeConfigurator");
        address guardian = _addr(cfg, ".governance.aaveProtocolGuardian");
        uint64 role = uint64(vm.parseJsonUint(cfg, ".aavePayload.guardianRole"));
        // Outside Aave V4's role ranges (0-499, aave-v4 Roles.sol).
        require(role >= 500, "aavePayload.guardianRole: outside 0-499");
        IGuardianAccessViews v = IGuardianAccessViews(am);
        if (!v.isRoleLabeled(role)) {
            _roleUpdate(
                b,
                ARoleUpdate({
                    authority: am,
                    roleId: role,
                    admin: AFlags.KEEP_CURRENT_UINT64,
                    guardian: AFlags.KEEP_CURRENT_UINT64,
                    grantDelay: AFlags.KEEP_CURRENT_UINT32,
                    label: AaveGuardianRole.LABEL,
                    labelUpdate: false
                })
            );
        }
        bytes4[] memory sel = AaveGuardianRole.selectors();
        if (
            v.getTargetFunctionRole(configurator, sel[0]) != role
                || v.getTargetFunctionRole(configurator, sel[1]) != role
        ) {
            _targetFunctionRole(b, ATargetFunctionRoleUpdate(am, configurator, sel, role));
        }
        address[2] memory holders = [guardian, executor];
        for (uint256 i = 0; i < holders.length; ++i) {
            (bool member,) = v.hasRole(role, holders[i]);
            if (!member) _roleMembership(b, ARoleMembership(am, role, holders[i], true, 0));
        }
    }

    /// @notice The debt assets on one Hub: the asset listing, its rate curve, the treasury as fee receiver.
    function _hubAssets(
        Builder memory b,
        Cfg memory c,
        HubConfig memory x
    ) private view {
        for (uint256 i = 0; i < c.assets.length; ++i) {
            address token = c.assets[i].token;
            if (!x.assetOn[i] || IAaveListedViews(x.hub).isUnderlyingListed(token)) continue;
            AAssetListing memory l;
            l.hubConfigurator = c.hubConfigurator;
            l.hub = x.hub;
            l.underlying = token;
            l.feeReceiver = c.treasurySpoke;
            l.liquidityFee = x.liquidityFee[i];
            l.irStrategy = x.irStrategy;
            l.irData = x.rateModel[i];
            _assetListing(b, l);
        }
    }

    /// @notice The Lend Spoke and the CDP Spokes of one Hub on every debt asset, their reserves and the CDP liquidation
    /// configuration.
    function _hubSpokes(
        Builder memory b,
        Cfg memory c,
        HubConfig memory x
    ) private view {
        uint40 maxCap = IAaveHubLimits(x.hub).MAX_ALLOWED_SPOKE_CAP();
        uint24 maxRp = IAaveHubLimits(x.hub).MAX_RISK_PREMIUM_THRESHOLD();
        if (_part(c, "lend-spokes")) _spokeOnAssets(b, c, x, x.lendSpoke, maxCap, false, maxRp);
        if (!_part(c, "cdp-spokes")) return;
        for (uint256 s = 0; s < x.cdpSpokes.length; ++s) {
            if (!_cdpSelected(c, x.cdpLabels[s])) continue;
            // A CDP Spoke new to this Hub also gets its liquidation configuration.
            if (!_spokeOnAssets(b, c, x, x.cdpSpokes[s], 0, true, maxRp)) continue;
            ALiquidationConfigUpdate memory lc;
            lc.spokeConfigurator = c.spokeConfigurator;
            lc.spoke = x.cdpSpokes[s];
            // Aave's own settings: those of the Spoke whose collateral factors and prices the CDP Spoke's markets copy.
            IAaveV4Spoke.LiquidationConfig memory aave =
                IAaveV4Spoke(_referenceSpokeOf(x.cdpLabels[s])).getLiquidationConfig();
            (lc.targetHealthFactor, lc.healthFactorForMaxBonus, lc.liquidationBonusFactor) =
            (aave.targetHealthFactor, aave.healthFactorForMaxBonus, aave.liquidationBonusFactor);
            _liquidationConfigUpdate(b, lc);
        }
    }

    /// @notice One Spoke on every debt asset of its Hub: supply-only at `addCap` (Lend) or draw-only at the asset's draw
    /// cap (CDP), and its reserve on each asset (a CDP debt reserve not borrowable yet, collateral factor 0).
    /// @return isNew Whether the Spoke was on none of this Hub's assets before.
    function _spokeOnAssets(
        Builder memory b,
        Cfg memory c,
        HubConfig memory x,
        address spoke,
        uint40 addCap,
        bool cdp,
        uint24 maxRp
    ) private view returns (bool isNew) {
        ASpokeToAssetsAddition memory add;
        add.hubConfigurator = c.hubConfigurator;
        add.hub = x.hub;
        add.spoke = spoke;
        add.assets = new ASpokeAssetConfig[](c.assets.length);
        uint256 added;
        isNew = true;
        bool listsAssets = _part(c, "hub-assets");
        for (uint256 i = 0; i < c.assets.length; ++i) {
            DebtAsset memory a = c.assets[i];
            if (!x.assetOn[i] || (cdp && a.lendOnly)) continue;
            // A Spoke piece run on its own needs the asset on the Hub already: no reserve on an asset it lacks.
            require(
                listsAssets || IAaveListedViews(x.hub).isUnderlyingListed(a.token),
                string.concat(
                    "debt asset ", vm.toString(a.token), " not on Hub ", x.label, ": add the hub-assets piece"
                )
            );
            if (_spokeOn(x.hub, a.token, spoke)) {
                isNew = false;
                continue;
            }
            require(a.priceSource != address(0), string.concat("no priceSource for ", vm.toString(a.token)));
            uint40 cap = !cdp && a.hasSupplyCap ? a.supplyCap : addCap;
            add.assets[added++] = ASpokeAssetConfig(a.token, ASpokeConfig(cap, cdp ? a.drawCap : 0, maxRp, true, false));
            AReserveListing memory r;
            r.spokeConfigurator = c.spokeConfigurator;
            r.spoke = spoke;
            r.hub = x.hub;
            r.underlying = a.token;
            r.priceSource = a.priceSource;
            r.config = AReserveConfig(0, false, false, !cdp, false);
            r.dynamicConfig = ADynamicReserveConfig(0, 10_000, 0);
            _reserveListing(b, r);
        }
        if (added == 0) return false;
        ASpokeAssetConfig[] memory assets = add.assets;
        assembly ("memory-safe") {
            mstore(assets, added)
        }
        _spokeToAssets(b, add);
    }

    /// @notice The treasury's bootstrap supply of each Lend Spoke: the test-network faucet mints to the executor, which
    /// supplies as the Collector does on Ethereum.
    function _bootstrap(
        Cfg memory c
    ) private returns (Builder memory b) {
        b = _newBuilder();
        address minter = _addr(cfg, ".aavePayload.tokenMinter");
        for (uint256 h = 0; h < c.hubs.length; ++h) {
            HubConfig memory x = c.hubs[h];
            for (uint256 i = 0; i < c.assets.length; ++i) {
                address token = c.assets[i].token;
                uint256 amount = c.assets[i].bootstrapSupply;
                if (amount == 0 || !x.assetOn[i]) continue;
                uint256 reserveId = ILendSpoke(x.lendSpoke).getReserveId(x.hub, IAaveHubLimits(x.hub).getAssetId(token));
                // Supplied once, by the first run that finds the reserve listed.
                if (ILendSpoke(x.lendSpoke).getUserSuppliedAssets(reserveId, executor) != 0) continue;
                vm.broadcast(minter);
                ITestTokenMint(token).mint(executor, amount);
                _postCall(b, token, abi.encodeCall(ITestTokenMint.approve, (x.lendSpoke, amount)));
                _postCall(b, x.lendSpoke, abi.encodeCall(ILendSpoke.supply, (reserveId, amount, executor)));
            }
        }
    }

    function _flashBorrowers() private view returns (Builder memory b) {
        b = _newBuilder();
        string memory avana = vm.readFile(_outputPath("avana"));
        address acl = _addr(cfg, ".aavePayload.flashAcl");
        // The operator FlashLiquidators `03_DeployAvana` deployed (FlashloanRepay pays Aave V3's premium).
        address[] memory borrowers = vm.parseJsonAddressArray(avana, ".flashBorrowers");
        for (uint256 i = 0; i < borrowers.length; ++i) {
            if (IFlashAcl(acl).isFlashBorrower(borrowers[i])) continue;
            _postCall(b, acl, abi.encodeCall(IFlashAcl.addFlashBorrower, (borrowers[i])));
        }
    }
}
