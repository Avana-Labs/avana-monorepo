// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IUniswapV2Pair} from "../../src/dependencies/uniswap-v2/IUniswapV2Pair.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IUniswapV4PositionManager} from "../../src/dependencies/uniswap-v4/IUniswapV4PositionManager.sol";
import {IUniswapV3Pool} from "../../src/dependencies/uniswap/IUniswapV3Pool.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {AaveConfigLogic} from "../../src/libraries/AaveConfigLogic.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {LPPriceMath} from "../../src/libraries/LPPriceMath.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {AccessOperations, IAccessManagerOps} from "./lib/AccessOperations.sol";
import {AvanaAccess} from "./lib/AvanaAccess.sol";
import {CoreRecord} from "./lib/CoreRecord.sol";
import {CoreStack} from "./lib/DeployTypes.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {console2} from "forge-std/console2.sol";

/// @title ListMarkets
/// @notice Step 9: Avana's side of every listing, by `AVANA_LISTING_STEP`. Every pool of `listing.markets` becomes two
/// ERC-20 markets with the same LTV and a band fixed for life: Full range (the pool's lowest and highest usable ticks)
/// and Custom range (the Spoke kind's width around the listing price: Stable ±1%, Correlated ±5%, Volatile 0.345x to
/// 2.898x; the RiskModule's defaults).
/// - `setup`: the operation `listing-setup` for the governance Safe: each CDP Spoke of `listing.spokes` registered on
///   its integration's RiskModule with its kind and reference Spoke (`referenceSpoke`: the Aave V4 Spoke whose AaveOracle
///   prices the pools' tokens and whose collateral factors and liquidation settings the markets copy), each debt
///   reserve of `listing.debtReserves`, the fee (`parameters.globals`) and the keepers.
/// - `markets`: the operation `listing-markets`: `listPool` for each pool not listed yet, with each token's reserve on
///   the Spoke's reference Spoke (the one reserve of that underlying there), at the listing tick of Aave's prices now and
///   the LTV of the lower of the two tokens' collateral factors on the reference Spoke (the other token's when Aave
///   lists one for borrowing only, the market's `ltvBps` when it lists both so; a market's `eModeLtvBps` overrides it
///   for a correlated pair). A hookless Uniswap v4 pool is registered on its LPVault first; a hooked one
///   is registered by `04_DeployLoopHook`'s governance operation before.
/// - `vault-tokens`: each listed market's VaultToken (decimals the RiskModule chose at listing) and LPOracle (the price
///   Spoke and reserves the market recorded), deployed by 03's deployer, and the operation `vault-token-roles` the DAO
///   sends at once as the manager's admin: each token's `mint` and `addValidProxy` to its integration's adapter role
///   and `burn` to its burn role. Writes `deployments-local/<network>/markets.json` (with each market's max
///   liquidation bonus: the higher of its two tokens' on the reference Spoke), which `10_AaveListingPayload` lists on Aave.
/// - `activate`: the operation `listing-activate`: `activateMarket` for each market not active yet, once Aave lists its
///   vault token with its LPOracle as price source.
/// @dev The governance operations are written for the Safe (`AccessOperations`) and, on anvil with `AVANA_SCHEDULE`,
/// scheduled as the Safe; `05_ExecuteOperations` executes them once the governance delay has passed. A rerun proposes
/// only what is not on chain yet.
contract ListMarkets is AccessOperations, CoreRecord {
    uint256 internal constant OP_CAPACITY = 512;

    string internal cfg;
    address internal manager;
    address internal safe;
    /// @dev `listing.spokes[].label` and `listing.tokens[].address` (resolved), read from `cfg` once: the lookups below
    /// scanned them for every market, and each read re-encoded the whole config into memory, which a large Hub file's
    /// config (hundreds of KB) grew past the simulation's gas. Held in storage, which a lookup does not grow.
    string[] internal spokeLabels;
    address[] internal tokenAddresses;
    bool internal tokensLoaded;

    /// @dev One `listing.markets` entry, resolved.
    struct Pool {
        string name;
        uint32 integrationId;
        CoreStack stack;
        address spoke;
        address hub;
        bytes32 id;
        int24 tickSpacing;
        address token0;
        address token1;
        uint256 t0;
        uint256 t1;
        // A Uniswap v4 key to register first; `tickSpacing == 0` for other pools.
        UniswapV4PoolKey v4Key;
    }

    function run() external {
        cfg = vm.readFile(_configPath(_network()));
        manager = _accessManager();
        safe = _addr(cfg, ".governance.governanceSafe");
        uint256 nSpokeLabels = _count(cfg, ".listing.spokes");
        for (uint256 i = 0; i < nSpokeLabels; ++i) {
            spokeLabels.push(vm.parseJsonString(cfg, string.concat(".listing.spokes[", vm.toString(i), "].label")));
        }
        string memory step = vm.envOr("AVANA_LISTING_STEP", string(""));
        if (_eq(step, "setup")) _setup();
        else if (_eq(step, "markets")) _markets();
        else if (_eq(step, "vault-tokens")) _vaultTokens();
        else if (_eq(step, "activate")) _activate();
        else revert(string.concat("AVANA_LISTING_STEP ", step, ": setup, markets, vault-tokens or activate"));
    }

    // ─── setup ───

    function _setup() private {
        Operation memory op = _newOperation("listing-setup", OP_CAPACITY);
        uint256 nSpokes = _count(cfg, ".listing.spokes");
        for (uint256 i = 0; i < nSpokes; ++i) {
            string memory k = string.concat(".listing.spokes[", vm.toString(i), "]");
            uint32 integrationId = uint32(vm.parseJsonUint(cfg, string.concat(k, ".integrationId")));
            address spoke = _addr(cfg, string.concat(k, ".spoke"));
            address hub = _hubOf(cfg, vm.parseJsonString(cfg, string.concat(k, ".hub")));
            uint8 tier = uint8(vm.parseJsonUint(cfg, string.concat(k, ".tier")));
            require(tier >= 1 && tier <= 3, "listing.spokes tier: 1 Stable, 2 Correlated, 3 Volatile");
            address referenceSpoke = _addr(cfg, string.concat(k, ".referenceSpoke"));
            IRiskModule rm = IRiskModule(_stackOf(integrationId).riskModule);
            if (rm.getSpoke(spoke).kind != IRiskModule.SpokeKind.None) continue;
            _add(
                op,
                address(rm),
                abi.encodeCall(IRiskModule.registerSpoke, (spoke, hub, IRiskModule.SpokeKind(tier), referenceSpoke)),
                string.concat("registerSpoke ", vm.parseJsonString(cfg, string.concat(k, ".label")))
            );
        }
        _debtReserves(op);
        CoreStack[] memory stacks = _stacks();
        uint256 shareBps = vm.parseJsonUint(cfg, ".parameters.globals.avanaFeeShareBps");
        address recipient = _addr(cfg, ".parameters.globals.feeRecipient");
        address[] memory keepers = _addrs(cfg, ".keepers");
        for (uint256 s = 0; s < stacks.length; ++s) {
            IRiskModule rm = IRiskModule(stacks[s].riskModule);
            string memory tag = string.concat(" (integration ", vm.toString(stacks[s].integrationId), ")");
            if (rm.feeShareBps() != shareBps || rm.feeRecipient() != recipient) {
                _add(
                    op,
                    address(rm),
                    abi.encodeCall(IRiskModule.setFee, (shareBps, recipient)),
                    string.concat("setFee", tag)
                );
            }
            for (uint256 i = 0; i < keepers.length; ++i) {
                if (rm.isKeeper(keepers[i])) continue;
                _add(
                    op,
                    address(rm),
                    abi.encodeCall(IRiskModule.addKeeper, (keepers[i])),
                    string.concat("addKeeper", tag)
                );
            }
        }
        _scheduleAs(manager, op, safe);
    }

    function _debtReserves(
        Operation memory op
    ) private view {
        uint256 n = _count(cfg, ".listing.debtReserves");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".listing.debtReserves[", vm.toString(i), "]");
            string memory spokeLabel = vm.parseJsonString(cfg, string.concat(k, ".spoke"));
            (uint32 integrationId, address spoke, address hub) = _listingSpoke(spokeLabel);
            string memory symbol = vm.parseJsonString(cfg, string.concat(k, ".symbol"));
            address asset = _debtAsset(symbol);
            uint256 reserveId = IAaveV4Spoke(spoke).getReserveId(hub, IAaveV4Hub(hub).getAssetId(asset));
            IRiskModule rm = IRiskModule(_stackOf(integrationId).riskModule);
            if (rm.getDebtReserve(spoke, reserveId).hub != address(0)) continue;
            _add(
                op,
                address(rm),
                abi.encodeCall(IRiskModule.setDebtReserve, (spoke, reserveId)),
                string.concat("setDebtReserve ", spokeLabel, " ", symbol)
            );
        }
    }

    // ─── markets ───

    function _markets() private {
        _loadTokens();
        Operation memory op = _newOperation("listing-markets", OP_CAPACITY);
        uint256 n = _count(cfg, ".listing.markets");
        for (uint256 i = 0; i < n; ++i) {
            Pool memory p = _pool(i);
            if (p.v4Key.tickSpacing != 0) {
                IUniswapV4Integration v4 = IUniswapV4Integration(p.stack.lpVault);
                if (v4.poolKey(p.id).tickSpacing == 0) {
                    // A hooked pool is registered by governance (04_DeployLoopHook's `loop-hook` operation).
                    require(
                        p.v4Key.hooks == address(0),
                        string.concat(p.name, ": run 04-loop-hook and 04-execute-loop-hook first")
                    );
                    vm.broadcast(_deployerOf());
                    v4.registerPool(p.v4Key);
                }
            }
            IRiskModule rm = IRiskModule(p.stack.riskModule);
            if (rm.marketsOf(p.id).fullRange != 0) continue;
            IRiskModule.ListPoolParams memory lp;
            lp.pool = p.id;
            lp.spoke = p.spoke;
            lp.tickSpacing = p.tickSpacing;
            address referenceSpoke = _addr(cfg, string.concat(_listingSpokeKey(i), ".referenceSpoke"));
            lp.reserveId0 = _priceReserve(referenceSpoke, p.token0);
            lp.reserveId1 = _priceReserve(referenceSpoke, p.token1);
            lp.listingTick = _listingTick(referenceSpoke, lp.reserveId0, lp.reserveId1, p.token0, p.token1);
            lp.ltvBps = _ltv(i, p, referenceSpoke, lp.reserveId0, lp.reserveId1);
            // `listPool` refuses LTV 0 when the operation executes, days after it was scheduled: stop here instead.
            require(lp.ltvBps != 0, string.concat(p.name, ": the LTV is 0"));
            _add(op, address(rm), abi.encodeCall(IRiskModule.listPool, (lp)), string.concat("listPool ", p.name));
            console2.log(string.concat(p.name, ": listing tick"), int256(lp.listingTick));
            console2.log(string.concat(p.name, ": LTV bps"), uint256(lp.ltvBps));
        }
        _scheduleAs(manager, op, safe);
    }

    /// @notice The lower of the two tokens' collateral factors on the reference Spoke (each reserve's current dynamic
    /// config), the other token's when one is 0, the market's `ltvBps` when both are, or the market's `eModeLtvBps`
    /// (correlated pairs).
    function _ltv(
        uint256 i,
        Pool memory p,
        address referenceSpoke,
        uint256 reserveId0,
        uint256 reserveId1
    ) private view returns (uint16) {
        string memory k = string.concat(".listing.markets[", vm.toString(i), "].eModeLtvBps");
        if (vm.keyExistsJson(cfg, k)) {
            require(
                IRiskModule(p.stack.riskModule).getSpoke(p.spoke).kind == IRiskModule.SpokeKind.Correlated,
                string.concat(p.name, ": eModeLtvBps is for a correlated pair on a Correlated Spoke")
            );
            return uint16(vm.parseJsonUint(cfg, k));
        }
        uint16 a = _collateralFactor(IAaveV4Spoke(referenceSpoke), reserveId0);
        uint16 b = _collateralFactor(IAaveV4Spoke(referenceSpoke), reserveId1);
        if (a != 0 && b != 0) return a < b ? a : b;
        // Aave lists stablecoins, and each single-purpose Spoke's borrowed token, for borrowing only (collateral factor
        // 0): a pool with one such token takes the other token's factor, a pool of two the market's `ltvBps`.
        if (a != 0 || b != 0) return a != 0 ? a : b;
        k = string.concat(".listing.markets[", vm.toString(i), "].ltvBps");
        require(
            vm.keyExistsJson(cfg, k),
            string.concat(
                p.name, ": both tokens have collateral factor 0 on the reference Spoke; set the market's ltvBps"
            )
        );
        return uint16(vm.parseJsonUint(cfg, k));
    }

    function _collateralFactor(
        IAaveV4Spoke spoke,
        uint256 reserveId
    ) private view returns (uint16) {
        return spoke.getDynamicReserveConfig(reserveId, spoke.getReserve(reserveId).dynamicConfigKey).collateralFactor;
    }

    /// @notice The tick of Aave's prices on the reference Spoke, computed as the RiskModule's listing check does.
    function _listingTick(
        address referenceSpoke,
        uint256 reserveId0,
        uint256 reserveId1,
        address token0,
        address token1
    ) private view returns (int24) {
        IAaveV4Oracle oracle = IAaveV4Oracle(IAaveV4Spoke(referenceSpoke).ORACLE());
        uint160 sqrtPrice = LPPriceMath.sqrtPriceX96(
            oracle.getReservePrice(reserveId0),
            oracle.getReservePrice(reserveId1),
            IERC20Metadata(token0).decimals(),
            IERC20Metadata(token1).decimals()
        );
        return ClTickMath.getTickAtSqrtPrice(sqrtPrice);
    }

    /// @notice The reference Spoke's reserve of `token`: there must be exactly one, so a second (say a legacy) reserve of
    /// the same underlying can never be picked by accident.
    function _priceReserve(
        address referenceSpoke,
        address token
    ) private view returns (uint256 reserveId) {
        uint256 n = IAaveV4Spoke(referenceSpoke).getReserveCount();
        uint256 found;
        for (uint256 r = 0; r < n; ++r) {
            if (IAaveV4Spoke(referenceSpoke).getReserve(r).underlying != token) continue;
            reserveId = r;
            ++found;
        }
        require(found == 1, string.concat(vm.toString(token), ": not exactly one reserve on the reference Spoke"));
    }

    /// @notice The `listing.spokes` key of `listing.markets[i]`'s Spoke.
    function _listingSpokeKey(
        uint256 i
    ) private view returns (string memory) {
        string memory label = vm.parseJsonString(cfg, string.concat(".listing.markets[", vm.toString(i), "].spoke"));
        return string.concat(".listing.spokes[", vm.toString(_spokeIndex(label)), "]");
    }

    /// @notice The `listing.spokes` index of the entry labelled `label` (the first, as the scan it replaces).
    function _spokeIndex(
        string memory label
    ) private view returns (uint256) {
        uint256 n = spokeLabels.length;
        for (uint256 s = 0; s < n; ++s) {
            if (_eq(spokeLabels[s], label)) return s;
        }
        revert(string.concat("no listing.spokes entry ", label));
    }

    /// @notice Reads `listing.tokens[].address` once, resolved (`_addr`), for `_tokenIndex`.
    function _loadTokens() private {
        if (tokensLoaded) return;
        tokensLoaded = true;
        uint256 n = _count(cfg, ".listing.tokens");
        for (uint256 t = 0; t < n; ++t) {
            tokenAddresses.push(_addr(cfg, string.concat(_tk(t), ".address")));
        }
    }

    // ─── vault-tokens ───

    function _vaultTokens() private {
        _loadTokens();
        _useCoreNamespace();
        uint256 n = _count(cfg, ".listing.markets");
        MarketRow[] memory rows = new MarketRow[](2 * n);
        Operation memory op = _newOperation("vault-token-roles", 4 * n + 1);
        uint256 count;
        vm.startBroadcast(deployer);
        for (uint256 i = 0; i < n; ++i) {
            Pool memory p = _pool(i);
            IRiskModule.PoolMarkets memory pm = IRiskModule(p.stack.riskModule).marketsOf(p.id);
            require(pm.fullRange != 0, string.concat(p.name, " not listed: execute listing-markets first"));
            rows[count++] = _marketRow(p, pm.fullRange, "Full Range", "F", i);
            if (!_eq(p.stack.kind, "uniswap-v2")) {
                rows[count++] = _marketRow(p, pm.customRange, "Custom Range", "C", i);
            }
        }
        vm.stopBroadcast();
        assembly ("memory-safe") {
            mstore(rows, count)
        }
        for (uint256 r = 0; r < count; ++r) {
            _tokenRoles(op, rows[r]);
        }
        _sendAsAdmin(op);
        _writeMarkets(rows);
    }

    /// @dev One market as `markets.json` records it.
    struct MarketRow {
        string name;
        uint32 integrationId;
        uint256 marketId;
        bytes32 pool;
        uint8 kind;
        address spoke;
        address hub;
        address vaultToken;
        address lpOracle;
        uint8 unitDecimals;
        uint16 ltvBps;
        int24 bandLower;
        int24 bandUpper;
        uint256 maxLiquidationBonus;
        uint256 addCap;
    }

    function _marketRow(
        Pool memory p,
        uint256 marketId,
        string memory kindName,
        string memory tag,
        uint256 i
    ) private returns (MarketRow memory row) {
        IRiskModule.Market memory m = IRiskModule(p.stack.riskModule).getMarket(marketId);
        string memory pair = string.concat(
            vm.parseJsonString(cfg, string.concat(_tk(p.t0), ".symbol")),
            "/",
            vm.parseJsonString(cfg, string.concat(_tk(p.t1), ".symbol"))
        );
        string memory prefix = string.concat("I", vm.toString(p.integrationId), ".");
        string memory id = vm.toString(marketId);
        row.name = p.name;
        row.integrationId = p.integrationId;
        row.marketId = marketId;
        row.pool = p.id;
        row.kind = uint8(m.kind);
        row.spoke = m.spoke;
        row.hub = p.hub;
        row.unitDecimals = m.unitDecimals;
        row.ltvBps = m.ltvBps;
        row.bandLower = m.bandLower;
        row.bandUpper = m.bandUpper;
        string memory mk = string.concat(".listing.markets[", vm.toString(i), "]");
        // The higher of the two tokens' max bonus on the reference Spoke, which activateMarket requires of the reserve.
        row.maxLiquidationBonus = AaveConfigLogic.maxTokenBonus(
            IRiskModule(p.stack.riskModule).getSpoke(m.spoke).referenceSpoke, m.priceReserveId0, m.priceReserveId1
        );
        row.addCap = vm.parseJsonUint(cfg, string.concat(mk, ".marketUsdCap"));
        row.vaultToken = _predict(string.concat(prefix, "VaultToken.", id));
        if (row.vaultToken.code.length == 0) {
            IVaultToken.Params memory vp = IVaultToken.Params({
                name: string.concat("Avana ", pair, " ", p.name, " ", kindName),
                symbol: string.concat("av", p.name, "-", tag),
                decimals: m.unitDecimals,
                marketId: marketId,
                hub: p.hub,
                liquidationModule: p.stack.liquidationModule,
                authority: manager
            });
            _deploy3(
                string.concat(prefix, "VaultToken.", id),
                bytes.concat(_artifact("VaultToken.sol", "VaultToken"), abi.encode(vp))
            );
        }
        row.lpOracle = _predict(string.concat(prefix, "LPOracle.", id));
        if (row.lpOracle.code.length == 0) {
            ILPOracle.Params memory op = ILPOracle.Params({
                lpVault: p.stack.lpVault,
                marketId: marketId,
                unitDecimals: m.unitDecimals,
                referenceSpoke: IRiskModule(p.stack.riskModule).getSpoke(m.spoke).referenceSpoke,
                reserveId0: m.priceReserveId0,
                reserveId1: m.priceReserveId1,
                description: string.concat("Avana ", pair, " ", p.name, " ", kindName, " / USD")
            });
            _deploy3(
                string.concat(prefix, "LPOracle.", id),
                bytes.concat(_artifact("LPOracle.sol", "LPOracle"), abi.encode(op))
            );
        }
        console2.log(
            string.concat(p.name, " market ", id, " ", kindName, ": vault token, LPOracle"),
            row.vaultToken,
            row.lpOracle
        );
    }

    function _tokenRoles(
        Operation memory op,
        MarketRow memory row
    ) private view {
        IAccessManagerOps m = IAccessManagerOps(manager);
        uint64 adapterRole = AvanaAccess.coreRole(row.integrationId, AvanaAccess.CORE_ADAPTER);
        uint64 burnRole = AvanaAccess.coreRole(row.integrationId, AvanaAccess.CORE_BURN);
        string memory id = vm.toString(row.marketId);
        if (m.getTargetFunctionRole(row.vaultToken, IVaultToken.mint.selector) != adapterRole) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole,
                    (row.vaultToken, AvanaAccess.vaultTokenAdapterSelectors(), adapterRole)
                ),
                string.concat("vault token ", id, ": mint, addValidProxy to the adapter role")
            );
        }
        if (m.getTargetFunctionRole(row.vaultToken, IVaultToken.burn.selector) != burnRole) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole,
                    (row.vaultToken, AvanaAccess.vaultTokenBurnSelectors(), burnRole)
                ),
                string.concat("vault token ", id, ": burn to the burn role")
            );
        }
    }

    function _writeMarkets(
        MarketRow[] memory rows
    ) private {
        uint256 n = rows.length;
        string[] memory names = new string[](n);
        uint256[] memory ids = new uint256[](n);
        uint256[] memory integrations = new uint256[](n);
        bytes32[] memory pools = new bytes32[](n);
        uint256[] memory kinds = new uint256[](n);
        address[][4] memory a;
        for (uint256 k = 0; k < 4; ++k) {
            a[k] = new address[](n);
        }
        uint256[][5] memory u;
        for (uint256 k = 0; k < 5; ++k) {
            u[k] = new uint256[](n);
        }
        int256[] memory lowers = new int256[](n);
        int256[] memory uppers = new int256[](n);
        for (uint256 i = 0; i < n; ++i) {
            MarketRow memory r = rows[i];
            (names[i], ids[i], integrations[i], pools[i], kinds[i]) =
            (r.name, r.marketId, r.integrationId, r.pool, r.kind);
            (a[0][i], a[1][i], a[2][i], a[3][i]) = (r.spoke, r.hub, r.vaultToken, r.lpOracle);
            (u[0][i], u[1][i], u[2][i], u[3][i], u[4][i]) =
            (r.unitDecimals, r.ltvBps, r.maxLiquidationBonus, r.addCap, 0);
            (lowers[i], uppers[i]) = (r.bandLower, r.bandUpper);
        }
        string memory o = "markets";
        vm.serializeString(o, "names", names);
        vm.serializeUint(o, "marketIds", ids);
        vm.serializeUint(o, "integrationIds", integrations);
        vm.serializeBytes32(o, "pools", pools);
        // 0 Full range, 1 Custom range (`IRiskModule.MarketKind`).
        vm.serializeUint(o, "kinds", kinds);
        vm.serializeAddress(o, "spokes", a[0]);
        vm.serializeAddress(o, "hubs", a[1]);
        vm.serializeAddress(o, "vaultTokens", a[2]);
        vm.serializeAddress(o, "lpOracles", a[3]);
        vm.serializeUint(o, "unitDecimals", u[0]);
        vm.serializeUint(o, "ltvBps", u[1]);
        vm.serializeUint(o, "maxLiquidationBonus", u[2]);
        vm.serializeUint(o, "addCaps", u[3]);
        vm.serializeInt(o, "bandLowers", lowers);
        string memory json = vm.serializeInt(o, "bandUppers", uppers);
        vm.writeJson(json, _outputPath("markets"));
        console2.log("output", _outputPath("markets"));
    }

    // ─── activate ───

    function _activate() private {
        string memory path = _outputPath("markets");
        require(vm.exists(path), "no markets.json: run 09-vault-tokens first");
        string memory json = vm.readFile(path);
        uint256[] memory ids = vm.parseJsonUintArray(json, ".marketIds");
        uint256[] memory integrations = vm.parseJsonUintArray(json, ".integrationIds");
        address[] memory tokens = vm.parseJsonAddressArray(json, ".vaultTokens");
        address[] memory oracles = vm.parseJsonAddressArray(json, ".lpOracles");
        Operation memory op = _newOperation("listing-activate", ids.length);
        for (uint256 i = 0; i < ids.length; ++i) {
            IRiskModule rm = IRiskModule(_stackOf(uint32(integrations[i])).riskModule);
            if (rm.getMarket(ids[i]).active) continue;
            _add(
                op,
                address(rm),
                abi.encodeCall(IRiskModule.activateMarket, (ids[i], tokens[i], oracles[i])),
                string.concat("activateMarket ", vm.toString(ids[i]))
            );
        }
        _scheduleAs(manager, op, safe);
    }

    /// @notice Writes the manager-admin operation `op` for the DAO (the Aave governance executor, the manager's
    /// admin) and, with `AVANA_SCHEDULE` on a test network, runs it at once as one `multicall` through the executor
    /// stand-in, from its PayloadsController stand-in.
    function _sendAsAdmin(
        Operation memory op
    ) private {
        address dao = _addr(cfg, ".governance.aaveGovernanceExecutor");
        if (op.targets.length == 0) {
            console2.log(op.name, "nothing to send: everything is on chain");
            return;
        }
        _writeOperation(manager, dao, op);
        console2.log(op.name, _operationPath(op.name));
        if (!vm.envOr("AVANA_SCHEDULE", false)) return;
        vm.broadcast(_addr(cfg, ".aaveLocal.payloadsController"));
        IAaveExecutor(dao)
            .executeTransaction(manager, 0, "", abi.encodeCall(IAccessManagerOps.multicall, (op.payloads)), false);
        console2.log("sent by the DAO through the governance executor", dao);
    }

    // ─── Config ───

    function _deployerOf() private view returns (address) {
        return vm.envOr("AVANA_DEPLOYER", msg.sender);
    }

    function _tk(
        uint256 t
    ) private pure returns (string memory) {
        return string.concat(".listing.tokens[", vm.toString(t), "]");
    }

    /// @notice The `listing.tokens` index of `token` (the first match; `_loadTokens` has read them).
    function _tokenIndex(
        address token
    ) private view returns (uint256) {
        uint256 n = tokenAddresses.length;
        for (uint256 i = 0; i < n; ++i) {
            if (tokenAddresses[i] == token) return i;
        }
        revert(string.concat("no listing.tokens entry for ", vm.toString(token)));
    }

    function _debtAsset(
        string memory symbol
    ) private view returns (address) {
        uint256 n = _count(cfg, ".listing.debtAssets");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".listing.debtAssets[", vm.toString(i), "]");
            if (_eq(vm.parseJsonString(cfg, string.concat(k, ".symbol")), symbol)) {
                return _addr(cfg, string.concat(k, ".address"));
            }
        }
        revert(string.concat("no listing.debtAssets entry ", symbol));
    }

    /// @notice A `listing.spokes` entry: its integration, Spoke and Hub.
    function _listingSpoke(
        string memory label
    ) private view returns (uint32 integrationId, address spoke, address hub) {
        string memory k = string.concat(".listing.spokes[", vm.toString(_spokeIndex(label)), "]");
        integrationId = uint32(vm.parseJsonUint(cfg, string.concat(k, ".integrationId")));
        spoke = _addr(cfg, string.concat(k, ".spoke"));
        hub = _hubOf(cfg, vm.parseJsonString(cfg, string.concat(k, ".hub")));
    }

    /// @notice `listing.markets[i]` resolved: its stack, Spoke, Hub, pool id, spacing and tokens in pool order. Its
    /// `pool` names an entry of `listing.pools` (a Uniswap v3 or Slipstream pool address) or of
    /// `listing.uniswapV4Pools` (a v4 key, hookless or with an approved hook under `hooks`; native ETH counts as the
    /// PositionManager's WETH9).
    function _pool(
        uint256 i
    ) private view returns (Pool memory p) {
        string memory k = string.concat(".listing.markets[", vm.toString(i), "]");
        p.name = vm.parseJsonString(cfg, string.concat(k, ".name"));
        uint32 spokeIntegration;
        (spokeIntegration, p.spoke, p.hub) = _listingSpoke(vm.parseJsonString(cfg, string.concat(k, ".spoke")));
        p.integrationId = uint32(vm.parseJsonUint(cfg, string.concat(k, ".integrationId")));
        require(p.integrationId == spokeIntegration, string.concat(p.name, ": the Spoke is another integration's"));
        p.stack = _stackOf(p.integrationId);
        string memory poolName = vm.parseJsonString(cfg, string.concat(k, ".pool"));
        string memory v3Key = string.concat(".listing.pools['", poolName, "']");
        if (vm.keyExistsJson(cfg, v3Key)) {
            address pool = _addr(cfg, v3Key);
            p.id = bytes32(uint256(uint160(pool)));
            if (_eq(p.stack.kind, "uniswap-v2")) {
                p.tickSpacing = 1;
                (p.token0, p.token1) = (IUniswapV2Pair(pool).token0(), IUniswapV2Pair(pool).token1());
            } else {
                p.tickSpacing = IUniswapV3Pool(pool).tickSpacing();
                (p.token0, p.token1) = (IUniswapV3Pool(pool).token0(), IUniswapV3Pool(pool).token1());
            }
        } else {
            string memory v4 = string.concat(".listing.uniswapV4Pools['", poolName, "']");
            require(vm.keyExistsJson(cfg, v4), string.concat("no listing.pools or uniswapV4Pools entry ", poolName));
            p.v4Key = UniswapV4PoolKey({
                currency0: _addr(cfg, string.concat(v4, ".currency0")),
                currency1: _addr(cfg, string.concat(v4, ".currency1")),
                fee: uint24(vm.parseJsonUint(cfg, string.concat(v4, ".fee"))),
                tickSpacing: int24(int256(vm.parseJsonUint(cfg, string.concat(v4, ".tickSpacing")))),
                hooks: vm.keyExistsJson(cfg, string.concat(v4, ".hooks"))
                    ? _addr(cfg, string.concat(v4, ".hooks"))
                    : address(0)
            });
            p.id = keccak256(abi.encode(p.v4Key));
            p.tickSpacing = p.v4Key.tickSpacing;
            address weth = IUniswapV4PositionManager(IUniswapV4Integration(p.stack.lpVault).POSITION_MANAGER()).WETH9();
            p.token0 = p.v4Key.currency0 == address(0) ? weth : p.v4Key.currency0;
            p.token1 = p.v4Key.currency1;
        }
        p.t0 = _tokenIndex(p.token0);
        p.t1 = _tokenIndex(p.token1);
    }
}
