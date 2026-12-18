// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaConfigurationBase} from "../../src/umbrella/interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {UmbrellaConfigLogic} from "../../src/umbrella/libraries/UmbrellaConfigLogic.sol";
import {MockERC20_18_Decimals} from "./utils/mocks/MockERC20_18_Decimals.sol";
import {MockERC20_6_Decimals} from "./utils/mocks/MockERC20_6_Decimals.sol";
import {MockHub} from "./utils/mocks/MockHub.sol";
import {MockOracleWithDecimals} from "./utils/mocks/MockOracleWithDecimals.sol";
import {MockSpoke} from "./utils/mocks/MockSpoke.sol";
import {MockTokenizationSpoke} from "./utils/mocks/MockTokenizationSpoke.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Test} from "forge-std/Test.sol";

/// @dev Calls the linked library as the Umbrella does; `address(this)` is the caller the library reads as the Umbrella.
contract UmbrellaConfigLogicCaller {
    function checkSlashingConfig(
        IUmbrellaConfigurationV4.SlashingConfigUpdate calldata c,
        bool isStakeToken
    ) external view returns (IUmbrellaConfigurationV4.StakeKind) {
        return UmbrellaConfigLogic.checkSlashingConfig(c, isStakeToken);
    }

    function checkSpokeCoverage(
        IUmbrellaConfigurationV4.SpokeCoverage calldata coverage
    ) external view {
        UmbrellaConfigLogic.checkSpokeCoverage(coverage);
    }

    function underlyingAnswer(
        address umbrellaStake,
        address oracle,
        IUmbrellaConfigurationV4.StakeKind kind
    ) external view returns (int256) {
        return UmbrellaConfigLogic.underlyingAnswer(umbrellaStake, oracle, kind);
    }
}

/// @dev A stake token as the checks read it: `asset()` and `decimals()`.
contract StakeStub is ERC20 {
    address public immutable asset;
    uint8 private immutable _DECIMALS;

    constructor(
        address asset_,
        uint8 decimals_
    ) ERC20("Stake", "stk") {
        (asset, _DECIMALS) = (asset_, decimals_);
    }

    function decimals() public view override returns (uint8) {
        return _DECIMALS;
    }
}

/// @notice Every refusal of the Umbrella's configuration checks, and the three stake kinds, on the library itself.
contract UmbrellaConfigLogicUnitTest is Test {
    uint256 internal constant ASSET_ID = 7;

    UmbrellaConfigLogicCaller internal caller;
    MockHub internal hub;
    MockSpoke internal spoke;
    MockERC20_18_Decimals internal underlying;
    MockOracleWithDecimals internal oracle;
    StakeStub internal stake;

    function setUp() public {
        caller = new UmbrellaConfigLogicCaller();
        hub = new MockHub();
        spoke = new MockSpoke(1e8, 8);
        underlying = new MockERC20_18_Decimals("Underlying", "UND");
        oracle = new MockOracleWithDecimals(1e8, 8);
        stake = new StakeStub(address(underlying), 18);
        hub.listAsset(ASSET_ID, address(underlying), 18);
        hub.setSpokeListed(ASSET_ID, address(spoke), true);
        hub.setSpokeListed(ASSET_ID, address(caller), true);
        spoke.listReserve(address(hub), ASSET_ID);
    }

    function _config() internal view returns (IUmbrellaConfigurationV4.SlashingConfigUpdate memory c) {
        c = IUmbrellaConfigurationV4.SlashingConfigUpdate({
            hub: address(hub),
            assetId: ASSET_ID,
            umbrellaStake: address(stake),
            liquidationFee: 100,
            umbrellaStakeUnderlyingOracle: address(oracle)
        });
    }

    function test_checkSlashingConfig_acceptsAStakeOfTheHubAsset() public view {
        assertEq(
            uint8(caller.checkSlashingConfig(_config(), true)), uint8(IUmbrellaConfigurationV4.StakeKind.Underlying)
        );
    }

    function test_checkSlashingConfig_refusesEachZeroAddress() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        c.hub = address(0);
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        caller.checkSlashingConfig(c, true);

        c = _config();
        c.umbrellaStake = address(0);
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        caller.checkSlashingConfig(c, true);

        c = _config();
        c.umbrellaStakeUnderlyingOracle = address(0);
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        caller.checkSlashingConfig(c, true);
    }

    function test_checkSlashingConfig_refusesAFeeAboveOneHundredPercent() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        c.liquidationFee = 10_001;
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidLiquidationFee.selector);
        caller.checkSlashingConfig(c, true);
        // Exactly 100 % is the bound.
        c.liquidationFee = 10_000;
        caller.checkSlashingConfig(c, true);
    }

    function test_checkSlashingConfig_refusesATokenTheUmbrellaDidNotCreate() public {
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        caller.checkSlashingConfig(_config(), false);
    }

    function test_checkSlashingConfig_refusesAnAssetTheHubDoesNotList() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        c.assetId = ASSET_ID + 1;
        vm.expectRevert(IUmbrellaConfigurationV4.InvalidAsset.selector);
        caller.checkSlashingConfig(c, true);
    }

    function test_checkSlashingConfig_refusesAStakeWithOtherDecimals() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        c.umbrellaStake = address(new StakeStub(address(underlying), 6));
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidNumberOfDecimals.selector);
        caller.checkSlashingConfig(c, true);
    }

    function test_checkSlashingConfig_refusesAnOracleAnsweringZeroOrBelow() public {
        oracle.setPrice(0);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidOraclePrice.selector);
        caller.checkSlashingConfig(_config(), true);
        oracle.setPrice(-1);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidOraclePrice.selector);
        caller.checkSlashingConfig(_config(), true);
    }

    function test_checkSlashingConfig_refusesAnOracleWithOtherDecimals() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        c.umbrellaStakeUnderlyingOracle = address(new MockOracleWithDecimals(1e18, 18));
        vm.expectRevert(IUmbrellaConfigurationV4.OracleDecimalsMismatch.selector);
        caller.checkSlashingConfig(c, true);
    }

    function test_checkSlashingConfig_kindsHubSharesAndPriced() public {
        IUmbrellaConfigurationV4.SlashingConfigUpdate memory c = _config();
        // Shares of a TokenizationSpoke of this hub asset.
        MockTokenizationSpoke shares = new MockTokenizationSpoke(hub, ASSET_ID, address(underlying));
        c.umbrellaStake = address(new StakeStub(address(shares), 18));
        assertEq(uint8(caller.checkSlashingConfig(c, true)), uint8(IUmbrellaConfigurationV4.StakeKind.HubShares));
        // Shares of a TokenizationSpoke of another hub asset are priced by the oracle.
        MockTokenizationSpoke other = new MockTokenizationSpoke(hub, ASSET_ID + 1, address(underlying));
        c.umbrellaStake = address(new StakeStub(address(other), 18));
        assertEq(uint8(caller.checkSlashingConfig(c, true)), uint8(IUmbrellaConfigurationV4.StakeKind.Priced));
        // A token that is neither the hub asset nor a TokenizationSpoke (no `hub()`) is priced too.
        MockERC20_18_Decimals stranger = new MockERC20_18_Decimals("Other", "OTH");
        c.umbrellaStake = address(new StakeStub(address(stranger), 18));
        assertEq(uint8(caller.checkSlashingConfig(c, true)), uint8(IUmbrellaConfigurationV4.StakeKind.Priced));
    }

    function test_checkSpokeCoverage_acceptsAListedSpoke() public view {
        caller.checkSpokeCoverage(_coverage());
    }

    function test_checkSpokeCoverage_refusesASpokeTheHubDoesNotList() public {
        hub.setSpokeListed(ASSET_ID, address(spoke), false);
        vm.expectRevert(IUmbrellaConfigurationV4.InvalidSpoke.selector);
        caller.checkSpokeCoverage(_coverage());
    }

    function test_checkSpokeCoverage_refusesWhenTheUmbrellaIsNotListed() public {
        hub.setSpokeListed(ASSET_ID, address(caller), false);
        vm.expectRevert(IUmbrellaConfigurationV4.UmbrellaNotListedOnHub.selector);
        caller.checkSpokeCoverage(_coverage());
    }

    function test_checkSpokeCoverage_refusesASpokeWithoutTheReserve() public {
        MockSpoke bare = new MockSpoke(1e8, 8);
        hub.setSpokeListed(ASSET_ID, address(bare), true);
        IUmbrellaConfigurationV4.SpokeCoverage memory coverage = _coverage();
        coverage.spoke = address(bare);
        vm.expectRevert(MockSpoke.ReserveNotListed.selector);
        caller.checkSpokeCoverage(coverage);
    }

    function test_checkSpokeCoverage_refusesASpokeOracleWithOtherDecimals() public {
        MockSpoke wide = new MockSpoke(1e18, 18);
        hub.setSpokeListed(ASSET_ID, address(wide), true);
        wide.listReserve(address(hub), ASSET_ID);
        IUmbrellaConfigurationV4.SpokeCoverage memory coverage = _coverage();
        coverage.spoke = address(wide);
        vm.expectRevert(IUmbrellaConfigurationV4.OracleDecimalsMismatch.selector);
        caller.checkSpokeCoverage(coverage);
    }

    function test_underlyingAnswer_pricesHubSharesByTheirAssets() public {
        MockERC20_6_Decimals usdc = new MockERC20_6_Decimals("USD", "USD");
        MockTokenizationSpoke shares = new MockTokenizationSpoke(hub, ASSET_ID, address(usdc));
        StakeStub sharesStake = new StakeStub(address(shares), shares.decimals());
        // One share converts to one asset in the mock, so the answer is the oracle's.
        assertEq(
            caller.underlyingAnswer(
                address(sharesStake), address(oracle), IUmbrellaConfigurationV4.StakeKind.HubShares
            ),
            int256(uint256(1e8) * shares.convertToAssets(10 ** shares.decimals()) / 10 ** shares.decimals())
        );
        // A priced or underlying stake reads the oracle as is, and a dead oracle is passed through for the caller to refuse.
        assertEq(
            caller.underlyingAnswer(address(stake), address(oracle), IUmbrellaConfigurationV4.StakeKind.Priced), 1e8
        );
        oracle.setPrice(0);
        assertEq(
            caller.underlyingAnswer(
                address(sharesStake), address(oracle), IUmbrellaConfigurationV4.StakeKind.HubShares
            ),
            0
        );
    }

    function _coverage() internal view returns (IUmbrellaConfigurationV4.SpokeCoverage memory) {
        return IUmbrellaConfigurationV4.SpokeCoverage({hub: address(hub), assetId: ASSET_ID, spoke: address(spoke)});
    }
}
