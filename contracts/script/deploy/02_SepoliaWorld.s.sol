// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IUniswapV2Pair} from "../../src/dependencies/uniswap-v2/IUniswapV2Pair.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {
    IAaveOracleBinding,
    IPoolInit,
    IUniNpm,
    IUniswapV3FactoryAdmin,
    IWorldUniswapV2Factory
} from "./02_DeployWorld.s.sol";
import {CardinalityGrowth} from "./lib/CardinalityGrowth.sol";
import {WorldAaveV3} from "./lib/WorldAaveV3.sol";
import {WorldFeeds} from "./lib/WorldFeeds.sol";
import {WorldUniswapV4} from "./lib/WorldUniswapV4.sol";
import {AaveV4ReferenceSpokeStandIn} from "./local/AaveV4ReferenceSpokeStandIn.sol";
import {BlocklistToken} from "./local/HostileTokens.sol";
import {TestToken} from "./local/TestToken.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {console2} from "forge-std/console2.sol";

/// @notice A Chainlink feed's read side (AggregatorV3Interface).
interface ISepoliaFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

interface IUniswapV2FactoryRead {
    function getPair(
        address a,
        address b
    ) external view returns (address);
}

interface IV4StateViewSlot0 {
    function getSlot0(
        bytes32 poolId
    ) external view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
}

/// @title SepoliaWorld
/// @notice Step 2 on Ethereum Sepolia with the real Uniswap (in place of 02_DeployWorld): only what Sepolia lacks.
/// - Our test tokens (`world.tokens`; `kind: blocklist` for USDC, as its issuer can block), minted by the deployer.
/// - Four USD feeds per token, as the world's: `primary` is the token's real Sepolia Chainlink feed when `feed` names one,
///   else our OCR2 feed; `alternate`, `standby` and `second` are always our OCR2 feeds. Our feeds start at the live price
///   (the real feed's answer, else `price8`) and the keeper mirrors mainnet prices into them afterwards.
/// - The small Aave V3 flash pool, every token listed on its primary feed and supplied with `world.aaveV3SupplyUsd`.
/// - Aave's main V4 Spoke stand-in on the pinned AaveOracle, every token on its primary feed.
/// - Fresh pools on Sepolia's real Uniswap (`world.real`): `world.uniswapV2Pools` (pairs on the v2 factory),
///   `world.uniswapPools` (v3, observation cardinality grown) and `world.uniswapV4Pools` (hookless, on the real
///   PoolManager, minted through the real PositionManager and Permit2), each at the live price with full-range
///   liquidity of `usd` dollars. Each v4 pool's reference pool is the pair's v3 fee-500 pool. No pool holds native ETH.
/// Every part reuses what an earlier run recorded in `world.json` (a contract with code, a pool already created), so a
/// rerun resumes; `SEPOLIA_WORLD_SKIP` (comma-separated: tokens, flashPool, referenceSpoke, pools) skips a part, which
/// must then have been recorded. Output: `deployments-local/<network>/world.json`, with the same keys the later steps,
/// the manifest and the faucet read (Uniswap addresses are the real ones; `external` marks them `standIn: false`).
contract SepoliaWorld is WorldFeeds, WorldAaveV3, WorldUniswapV4 {
    int24 internal constant MAX_TICK = 887_272;

    struct TokenInfo {
        address token;
        uint8 decimals;
        uint256 price8;
    }

    mapping(bytes32 => TokenInfo) internal tokens;
    mapping(bytes32 => address) internal primaryFeed;
    string internal cfg;
    string internal recorded;
    address internal me;
    address internal uniV2Factory;
    address internal uniFactory;
    address internal uniNpm;
    address internal flashPool;
    address internal aaveV4ReferenceSpoke;
    address internal aaveV4PriceOracle;
    string internal skip;

    function run() external {
        string memory network = _network();
        require(block.chainid == 11_155_111 || _isLocalChain(block.chainid), "SepoliaWorld is for Ethereum Sepolia");
        cfg = vm.readFile(_configPath(network));
        string memory out = _outputPath("world");
        recorded = vm.exists(out) ? vm.readFile(out) : "{}";
        skip = string.concat(",", vm.envOr("SEPOLIA_WORLD_SKIP", string("")), ",");
        _realUniswap();
        vm.startBroadcast();
        (, me,) = vm.readCallers();
        deployer = me;
        _tokensAndFeeds();
        _flashPool();
        _referenceSpoke();
        if (!_skipped("pools")) {
            _uniswapV2Pools();
            _uniswapPools();
            _uniswapV4Pools();
        } else {
            _rewritePools();
        }
        vm.stopBroadcast();
        _writeWorld(network);
    }

    // ─── Real Uniswap ───

    function _realUniswap() private {
        string memory r = ".world.real";
        uniV2Factory = vm.parseJsonAddress(cfg, string.concat(r, ".v2Factory"));
        uniFactory = vm.parseJsonAddress(cfg, string.concat(r, ".v3Factory"));
        uniNpm = vm.parseJsonAddress(cfg, string.concat(r, ".v3PositionManager"));
        permit2 = vm.parseJsonAddress(cfg, string.concat(r, ".permit2"));
        v4PoolManager = vm.parseJsonAddress(cfg, string.concat(r, ".v4PoolManager"));
        v4PositionManager = vm.parseJsonAddress(cfg, string.concat(r, ".v4PositionManager"));
        v4StateView = vm.parseJsonAddress(cfg, string.concat(r, ".v4StateView"));
        v4Quoter = vm.parseJsonAddress(cfg, string.concat(r, ".v4Quoter"));
        address[8] memory all =
            [uniV2Factory, uniFactory, uniNpm, permit2, v4PoolManager, v4PositionManager, v4StateView, v4Quoter];
        for (uint256 i = 0; i < all.length; ++i) {
            require(all[i].code.length != 0, "world.real names an address without code");
        }
    }

    // ─── Tokens and feeds ───

    function _tokensAndFeeds() private {
        bool skipped = _skipped("tokens");
        address link = _reuse(".link");
        if (link == address(0)) {
            require(!skipped, "tokens skipped but not recorded: link");
            link = address(new TestToken("Test LINK", "LINK", 18, me));
        }
        vm.serializeAddress("world", "link", link);
        _ocrSetup(_network(), link);
        uint256 n = _count(cfg, ".world.tokens");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".world.tokens[", vm.toString(i), "]");
            string memory sym = vm.parseJsonString(cfg, string.concat(k, ".symbol"));
            uint8 dec = uint8(vm.parseJsonUint(cfg, string.concat(k, ".decimals")));
            address real = _realFeed(k);
            uint256 price = real != address(0) ? _livePrice(real) : vm.parseJsonUint(cfg, string.concat(k, ".price8"));
            address t = _reuse(string.concat(".tokens.", sym));
            if (t == address(0)) {
                require(!skipped, string.concat("tokens skipped but not recorded: ", sym));
                t = _newToken(k, sym, dec);
            }
            tokens[keccak256(bytes(sym))] = TokenInfo(t, dec, price);
            vm.serializeString("world", "tokens", vm.serializeAddress("tokens", sym, t));
            _feeds(sym, real, price, skipped);
        }
    }

    /// @notice The token's four feeds; a recorded feed is reused, a real primary feed is only named.
    function _feeds(
        string memory sym,
        address real,
        uint256 price,
        bool skipped
    ) private {
        string[4] memory roles = ["primary", "alternate", "standby", "second"];
        string memory fk = string.concat("feeds.", sym);
        string memory one;
        for (uint256 j = 0; j < 4; ++j) {
            string memory rk = string.concat(".feeds.", sym, ".", roles[j]);
            if (j == 0 && real != address(0)) {
                primaryFeed[keccak256(bytes(sym))] = real;
                one = vm.serializeAddress(fk, roles[j], real);
                continue;
            }
            address proxy = _reuse(rk);
            address aggregator = _reuse(string.concat(rk, "Aggregator"));
            if (proxy == address(0) || aggregator == address(0)) {
                require(!skipped, string.concat("tokens skipped but feed not recorded: ", sym, " ", roles[j]));
                (proxy, aggregator) =
                    _deployFeed(string.concat(sym, " / USD ", roles[j]), int256(price), 1, int192(int256(1e18)));
            }
            if (j == 0) primaryFeed[keccak256(bytes(sym))] = proxy;
            vm.serializeAddress(fk, string.concat(roles[j], "Aggregator"), aggregator);
            one = vm.serializeAddress(fk, roles[j], proxy);
        }
        vm.serializeString("world", "feeds", vm.serializeString("feeds", sym, one));
    }

    /// @notice The `world.tokens` entry's real Sepolia feed (`feed`), or 0 when it names none.
    function _realFeed(
        string memory k
    ) private view returns (address) {
        string memory fk = string.concat(k, ".feed");
        if (!vm.keyExistsJson(cfg, fk) || bytes(vm.parseJsonString(cfg, fk)).length == 0) return address(0);
        address f = vm.parseJsonAddress(cfg, fk);
        require(f.code.length != 0, string.concat("no feed at ", vm.toString(f)));
        return f;
    }

    /// @notice A real feed's answer, which must be an 8-decimals USD price above zero.
    function _livePrice(
        address feed
    ) private view returns (uint256) {
        require(ISepoliaFeed(feed).decimals() == 8, string.concat("feed not 8 decimals: ", vm.toString(feed)));
        (, int256 answer,,,) = ISepoliaFeed(feed).latestRoundData();
        require(answer > 0, string.concat("feed has no price: ", vm.toString(feed)));
        return uint256(answer);
    }

    /// @notice A TestToken, or a `blocklist` one (USDC's issuer can block an address); no hostile kinds on Sepolia.
    function _newToken(
        string memory k,
        string memory sym,
        uint8 dec
    ) private returns (address) {
        string memory kk = string.concat(k, ".kind");
        if (!vm.keyExistsJson(cfg, kk)) return address(new TestToken(string.concat("Test ", sym), sym, dec, me));
        require(
            keccak256(bytes(vm.parseJsonString(cfg, kk))) == keccak256("blocklist"),
            string.concat("Sepolia tokens are TestToken or blocklist: ", sym)
        );
        return address(new BlocklistToken(sym, dec, me));
    }

    // ─── Aave V3 flash pool and the reference Spoke ───

    function _flashPool() private {
        flashPool = _reuse(".aaveV3Pool");
        if (flashPool != address(0)) {
            aaveV3.aclManager = _reuse(".aaveV3ACLManager");
            aaveV3.poolAddressesProvider = _reuse(".aaveV3PoolAddressesProvider");
            aaveV3.poolConfiguratorProxy = _reuse(".aaveV3PoolConfigurator");
            aaveV3.aaveOracle = _reuse(".aaveV3Oracle");
            return;
        }
        require(!_skipped("flashPool"), "flashPool skipped but not recorded");
        _aaveV3Market(me, primaryFeed[keccak256("WETH")]);
        flashPool = aaveV3.poolProxy;
        uint256 usd = vm.parseJsonUint(cfg, ".world.aaveV3SupplyUsd");
        uint256 n = _count(cfg, ".world.tokens");
        for (uint256 i = 0; i < n; ++i) {
            string memory sym = vm.parseJsonString(cfg, string.concat(".world.tokens[", vm.toString(i), "].symbol"));
            TokenInfo memory t = tokens[keccak256(bytes(sym))];
            _aaveV3List(t.token, sym, primaryFeed[keccak256(bytes(sym))]);
            uint256 amount = _amountForUsd(t, usd);
            TestToken(t.token).mint(me, amount);
            TestToken(t.token).approve(flashPool, amount);
            _aaveV3Supply(t.token, amount, me);
        }
        _aaveV3HandOver(me, vm.parseJsonAddress(cfg, ".aaveLocal.aaveDao"));
    }

    function _referenceSpoke() private {
        aaveV4ReferenceSpoke = _reuse(".aaveV4ReferenceSpoke");
        aaveV4PriceOracle = _reuse(".aaveV4PriceOracle");
        if (aaveV4ReferenceSpoke != address(0) && aaveV4PriceOracle != address(0)) return;
        require(!_skipped("referenceSpoke"), "referenceSpoke skipped but not recorded");
        aaveV4PriceOracle = _deploy(
            "AaveV4PriceOracle",
            abi.encodePacked(_artifactIn("out-aave", "AaveOracle.sol", "AaveOracle"), abi.encode(uint8(8)))
        );
        AaveV4ReferenceSpokeStandIn spoke = new AaveV4ReferenceSpokeStandIn(aaveV4PriceOracle, me);
        aaveV4ReferenceSpoke = address(spoke);
        IAaveOracleBinding(aaveV4PriceOracle).setSpoke(aaveV4ReferenceSpoke);
        string memory lk = ".world.aaveV4ReferenceSpoke.liquidationConfig";
        spoke.setLiquidationConfig(
            IAaveV4Spoke.LiquidationConfig({
                targetHealthFactor: uint128(vm.parseJsonUint(cfg, string.concat(lk, ".targetHealthFactor"))),
                healthFactorForMaxBonus: uint64(vm.parseJsonUint(cfg, string.concat(lk, ".healthFactorForMaxBonus"))),
                liquidationBonusFactor: uint16(vm.parseJsonUint(cfg, string.concat(lk, ".liquidationBonusFactor")))
            })
        );
        uint256 n = _count(cfg, ".world.tokens");
        for (uint256 i = 0; i < n; ++i) {
            string memory symbol = vm.parseJsonString(cfg, string.concat(".world.tokens[", vm.toString(i), "].symbol"));
            bytes32 sym = keccak256(bytes(symbol));
            TokenInfo memory t = tokens[sym];
            spoke.addReserve(t.token, t.decimals, primaryFeed[sym], _referenceSpokeReserveConfig(symbol));
        }
    }

    function _referenceSpokeReserveConfig(
        string memory symbol
    ) private view returns (IAaveV4Spoke.DynamicReserveConfig memory c) {
        string memory k = string.concat(".world.aaveV4ReferenceSpoke.reserves.", symbol);
        if (!vm.keyExistsJson(cfg, k)) k = ".world.aaveV4ReferenceSpoke.reserveDefault";
        c.collateralFactor = uint16(vm.parseJsonUint(cfg, string.concat(k, ".collateralFactorBps")));
        c.maxLiquidationBonus = uint32(vm.parseJsonUint(cfg, string.concat(k, ".maxLiquidationBonus")));
    }

    // ─── Pools on the real Uniswap ───

    /// @notice Each v2 pair: created on the real factory when absent, funded with `usd` dollars when it has no supply.
    function _uniswapV2Pools() private {
        uint256 n = _count(cfg, ".world.uniswapV2Pools");
        string memory list = "{}";
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".world.uniswapV2Pools[", vm.toString(i), "]");
            (TokenInfo memory a, TokenInfo memory b) = _pair(k);
            address pair = IUniswapV2FactoryRead(uniV2Factory).getPair(a.token, b.token);
            if (pair == address(0)) pair = IWorldUniswapV2Factory(uniV2Factory).createPair(a.token, b.token);
            if (IUniswapV2Pair(pair).totalSupply() == 0) {
                uint256 sideUsd = vm.parseJsonUint(cfg, string.concat(k, ".usd")) / 2;
                TestToken(a.token).mint(pair, _amountForUsd(a, sideUsd));
                TestToken(b.token).mint(pair, _amountForUsd(b, sideUsd));
                IUniswapV2Pair(pair).mint(me);
            }
            list = vm.serializeAddress("uniswapV2Pools", vm.parseJsonString(cfg, string.concat(k, ".name")), pair);
        }
        vm.serializeString("world", "uniswapV2Pools", list);
    }

    /// @notice Each v3 pool: created and initialized at the live price when absent, then its cardinality grown and a
    /// full-range position minted (the mint is the observation write that takes the grown cardinality).
    function _uniswapPools() private {
        uint256 n = _count(cfg, ".world.uniswapPools");
        string memory list = "{}";
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".world.uniswapPools[", vm.toString(i), "]");
            (TokenInfo memory a, TokenInfo memory b) = _pair(k);
            uint24 fee = uint24(vm.parseJsonUint(cfg, string.concat(k, ".fee")));
            require(IUniswapV3FactoryAdmin(uniFactory).feeAmountTickSpacing(fee) != 0, string.concat("v3 fee off: ", k));
            address pool = IUniswapV3FactoryAdmin(uniFactory).getPool(a.token, b.token, fee);
            if (pool == address(0)) {
                pool = IUniswapV3FactoryAdmin(uniFactory).createPool(a.token, b.token, fee);
                IPoolInit(pool).initialize(_sqrtPrice(a, b));
                CardinalityGrowth.grow(pool, uint16(vm.parseJsonUint(cfg, ".world.observationCardinality")));
                (uint256 a0, uint256 a1) = _fund(a, b, vm.parseJsonUint(cfg, string.concat(k, ".usd")), uniNpm);
                int24 lo = _minTick(IUniswapV3FactoryAdmin(uniFactory).feeAmountTickSpacing(fee));
                IUniNpm(uniNpm)
                    .mint(
                        IUniNpm.MintParams(a.token, b.token, fee, lo, -lo, a0, a1, 0, 0, me, block.timestamp + 1 days)
                    );
            }
            list = vm.serializeAddress("uniswapPools", vm.parseJsonString(cfg, string.concat(k, ".name")), pool);
        }
        vm.serializeString("world", "uniswapPools", list);
    }

    /// @notice Each hookless v4 pool on the real PoolManager, initialized and minted when StateView shows it absent.
    function _uniswapV4Pools() private {
        uint256 n = _count(cfg, ".world.uniswapV4Pools");
        string memory list = "{}";
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".world.uniswapV4Pools[", vm.toString(i), "]");
            (TokenInfo memory a, TokenInfo memory b) = _pair(k);
            UniswapV4PoolKey memory key = UniswapV4PoolKey(
                a.token,
                b.token,
                uint24(vm.parseJsonUint(cfg, string.concat(k, ".fee"))),
                int24(vm.parseJsonInt(cfg, string.concat(k, ".tickSpacing"))),
                address(0)
            );
            bytes32 poolId = keccak256(abi.encode(key));
            (uint160 sqrtNow,,,) = IV4StateViewSlot0(v4StateView).getSlot0(poolId);
            if (sqrtNow == 0) {
                uint256 usd = vm.parseJsonUint(cfg, string.concat(k, ".usd"));
                uint256 a0 = _amountForUsd(a, usd / 2);
                uint256 a1 = _amountForUsd(b, usd / 2);
                TestToken(a.token).mint(me, a0);
                TestToken(b.token).mint(me, a1);
                _v4Pool(key, _sqrtPrice(a, b), a0, a1, me);
            }
            address ref = IUniswapV3FactoryAdmin(uniFactory).getPool(a.token, b.token, 500);
            require(ref != address(0), string.concat("no v3 fee-500 reference pool for ", k));
            string memory name = vm.parseJsonString(cfg, string.concat(k, ".name"));
            list = vm.serializeString("uniswapV4Pools", name, _v4Entry(name, key, poolId, ref));
        }
        vm.serializeString("world", "uniswapV4Pools", list);
    }

    function _v4Entry(
        string memory name,
        UniswapV4PoolKey memory key,
        bytes32 poolId,
        address ref
    ) private returns (string memory) {
        string memory o = string.concat("uniswapV4Pool.", name);
        vm.serializeAddress(o, "currency0", key.currency0);
        vm.serializeAddress(o, "currency1", key.currency1);
        vm.serializeUint(o, "fee", key.fee);
        vm.serializeInt(o, "tickSpacing", key.tickSpacing);
        vm.serializeAddress(o, "hooks", key.hooks);
        vm.serializeBytes32(o, "poolId", poolId);
        return vm.serializeAddress(o, "referencePool", ref);
    }

    /// @notice With `pools` skipped: the recorded pool lists, written again unchanged.
    function _rewritePools() private {
        string[2] memory flat = ["uniswapV2Pools", "uniswapPools"];
        for (uint256 i = 0; i < 2; ++i) {
            string[] memory names = _recordedNames(flat[i]);
            string memory list = "{}";
            for (uint256 j = 0; j < names.length; ++j) {
                list = vm.serializeAddress(flat[i], names[j], vm.parseJsonAddress(recorded, _entry(flat[i], names[j])));
            }
            vm.serializeString("world", flat[i], list);
        }
        string[] memory v4Names = _recordedNames("uniswapV4Pools");
        string memory v4List = "{}";
        for (uint256 j = 0; j < v4Names.length; ++j) {
            string memory e = _entry("uniswapV4Pools", v4Names[j]);
            UniswapV4PoolKey memory key = UniswapV4PoolKey(
                vm.parseJsonAddress(recorded, string.concat(e, ".currency0")),
                vm.parseJsonAddress(recorded, string.concat(e, ".currency1")),
                uint24(vm.parseJsonUint(recorded, string.concat(e, ".fee"))),
                int24(vm.parseJsonInt(recorded, string.concat(e, ".tickSpacing"))),
                vm.parseJsonAddress(recorded, string.concat(e, ".hooks"))
            );
            v4List = vm.serializeString(
                "uniswapV4Pools",
                v4Names[j],
                _v4Entry(
                    v4Names[j],
                    key,
                    vm.parseJsonBytes32(recorded, string.concat(e, ".poolId")),
                    vm.parseJsonAddress(recorded, string.concat(e, ".referencePool"))
                )
            );
        }
        vm.serializeString("world", "uniswapV4Pools", v4List);
    }

    function _recordedNames(
        string memory list
    ) private view returns (string[] memory) {
        string memory k = string.concat(".", list);
        require(vm.keyExistsJson(recorded, k), string.concat("pools skipped but not recorded: ", list));
        return vm.parseJsonKeys(recorded, k);
    }

    /// @notice The JSON path of pool `name` in `list` (bracket form: pool names hold dashes).
    function _entry(
        string memory list,
        string memory name
    ) private pure returns (string memory) {
        return string.concat(".", list, "['", name, "']");
    }

    // ─── Output ───

    function _writeWorld(
        string memory network
    ) private {
        vm.serializeAddress("world", "deployer", me);
        vm.serializeAddress("world", "uniswapV2Factory", uniV2Factory);
        vm.serializeAddress("world", "uniswapV3Factory", uniFactory);
        vm.serializeAddress("world", "uniswapV3PositionManager", uniNpm);
        vm.serializeAddress("world", "aaveV3Pool", flashPool);
        vm.serializeAddress("world", "aaveV3ACLManager", aaveV3.aclManager);
        vm.serializeAddress("world", "aaveV3PoolAddressesProvider", aaveV3.poolAddressesProvider);
        vm.serializeAddress("world", "aaveV3PoolConfigurator", aaveV3.poolConfiguratorProxy);
        vm.serializeAddress("world", "aaveV3Oracle", aaveV3.aaveOracle);
        vm.serializeAddress("world", "aaveV4ReferenceSpoke", aaveV4ReferenceSpoke);
        vm.serializeAddress("world", "aaveV4PriceOracle", aaveV4PriceOracle);
        vm.serializeAddress("world", "permit2", permit2);
        vm.serializeAddress("world", "uniswapV4PoolManager", v4PoolManager);
        vm.serializeAddress("world", "uniswapV4PositionManager", v4PositionManager);
        vm.serializeAddress("world", "uniswapV4StateView", v4StateView);
        vm.serializeAddress("world", "uniswapV4Quoter", v4Quoter);
        vm.serializeAddress("world", "universalRouter", vm.parseJsonAddress(cfg, ".world.real.universalRouter"));
        string memory json = vm.serializeString("world", "external", _externalJson());
        vm.createDir(string.concat(vm.projectRoot(), "/", OUTPUT_DIR, "/", network), true);
        vm.writeJson(json, _outputPath("world"));
        console2.log("world output", _outputPath("world"));
    }

    /// @notice `external` for the manifest producer: the real Uniswap (`standIn: false`), our flash pool, and our tokens
    /// (`standIn: true`, test stand-ins of the mainnet assets).
    function _externalJson() private returns (string memory) {
        _ext("uniswap-v2", "UniswapV2Factory", uniV2Factory, false);
        string memory v2 =
            _ext("uniswap-v2", "UniswapV2Router02", vm.parseJsonAddress(cfg, ".world.real.v2Router02"), false);
        _ext("uniswap-v3", "UniswapV3Factory", uniFactory, false);
        string memory v3 = _ext("uniswap-v3", "NonfungiblePositionManager", uniNpm, false);
        _ext("uniswap-v4", "Permit2", permit2, false);
        _ext("uniswap-v4", "PoolManager", v4PoolManager, false);
        _ext("uniswap-v4", "PositionManager", v4PositionManager, false);
        _ext("uniswap-v4", "StateView", v4StateView, false);
        _ext("uniswap-v4", "UniswapV4Quoter", v4Quoter, false);
        string memory v4 =
            _ext("uniswap-v4", "UniversalRouter", vm.parseJsonAddress(cfg, ".world.real.universalRouter"), false);
        _ext("aave-v3", "PoolAddressesProvider", aaveV3.poolAddressesProvider, false);
        _ext("aave-v3", "PoolConfigurator", aaveV3.poolConfiguratorProxy, false);
        _ext("aave-v3", "ACLManager", aaveV3.aclManager, false);
        _ext("aave-v3", "AaveOracle", aaveV3.aaveOracle, false);
        string memory aave3 = _ext("aave-v3", "Pool (flash loans)", flashPool, false);
        string memory toks;
        uint256 n = _count(cfg, ".world.tokens");
        for (uint256 i = 0; i < n; ++i) {
            string memory sym = vm.parseJsonString(cfg, string.concat(".world.tokens[", vm.toString(i), "].symbol"));
            toks = _ext("token", sym, tokens[keccak256(bytes(sym))].token, true);
        }
        vm.serializeString("external", "uniswap-v2", v2);
        vm.serializeString("external", "uniswap-v3", v3);
        vm.serializeString("external", "uniswap-v4", v4);
        vm.serializeString("external", "aave-v3", aave3);
        return vm.serializeString("external", "token", toks);
    }

    function _ext(
        string memory group,
        string memory name,
        address a,
        bool standIn
    ) private returns (string memory) {
        string memory k = string.concat("ext.", group, ".", name);
        vm.serializeAddress(k, "address", a);
        string memory one = vm.serializeBool(k, "standIn", standIn);
        return vm.serializeString(string.concat("extgroup.", group), name, one);
    }

    // ─── Helpers ───

    /// @notice An address an earlier run recorded at `key` of world.json that still has code, else 0.
    function _reuse(
        string memory key
    ) private view returns (address a) {
        if (!vm.keyExistsJson(recorded, key)) return address(0);
        a = vm.parseJsonAddress(recorded, key);
        if (a.code.length == 0) a = address(0);
    }

    function _skipped(
        string memory part
    ) private view returns (bool) {
        return vm.indexOf(skip, string.concat(",", part, ",")) != type(uint256).max;
    }

    function _pair(
        string memory k
    ) private view returns (TokenInfo memory a, TokenInfo memory b) {
        a = tokens[keccak256(bytes(vm.parseJsonString(cfg, string.concat(k, ".a"))))];
        b = tokens[keccak256(bytes(vm.parseJsonString(cfg, string.concat(k, ".b"))))];
        require(a.token != address(0) && b.token != address(0), string.concat("unknown token in ", k));
        if (a.token > b.token) (a, b) = (b, a);
    }

    /// @notice `sqrt(price1per0 raw) × 2^96` from the 8-decimals USD prices (02_DeployWorld's, with its overflow guard).
    function _sqrtPrice(
        TokenInfo memory t0,
        TokenInfo memory t1
    ) private pure returns (uint160) {
        uint256 num = t0.price8 * 10 ** t1.decimals;
        uint256 den = t1.price8 * 10 ** t0.decimals;
        if (num / den < uint256(1) << 63) return uint160(Math.sqrt(Math.mulDiv(num, uint256(1) << 192, den)));
        return uint160(Math.sqrt(Math.mulDiv(num, uint256(1) << 96, den)) << 48);
    }

    function _amountForUsd(
        TokenInfo memory t,
        uint256 usd
    ) private pure returns (uint256) {
        return Math.mulDiv(usd * 1e8, 10 ** t.decimals, t.price8);
    }

    function _fund(
        TokenInfo memory a,
        TokenInfo memory b,
        uint256 usd,
        address npm
    ) private returns (uint256 a0, uint256 a1) {
        a0 = _amountForUsd(a, usd / 2);
        a1 = _amountForUsd(b, usd / 2);
        TestToken(a.token).mint(me, a0);
        TestToken(b.token).mint(me, a1);
        TestToken(a.token).approve(npm, a0);
        TestToken(b.token).approve(npm, a1);
    }

    function _minTick(
        int24 spacing
    ) private pure returns (int24) {
        return -(MAX_TICK / spacing) * spacing;
    }
}
