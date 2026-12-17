// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {RiskModule} from "../../src/RiskModule.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {LPPriceMath} from "../../src/libraries/LPPriceMath.sol";
import {BandTestFeed, BandTestReferenceSpoke, BandTestToken} from "../utils/mocks/BandOracleMocks.sol";
import {RiskTestAaveOracle, RiskTestHub, RiskTestSpoke, RiskTestVault} from "../utils/mocks/RiskModuleTestMocks.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {Test} from "forge-std/Test.sol";

/// @notice Two refusals of the RiskModule on the same fixture as RiskModule.Markets.unit.t.sol: a liquidation fee
/// recipient for a Spoke that was never registered, and the borrow-time collateral check on a market that is not active.
contract RiskModuleRefusalsUnitTest is Test {
    bytes32 internal constant POOL = bytes32(uint256(0xB001));
    int24 internal constant SPACING = 10;

    AccessManager internal am;
    RiskModule internal rm;
    RiskTestHub internal hub;
    RiskTestSpoke internal spoke;
    BandTestToken internal weth;
    BandTestToken internal usdc;
    BandTestFeed internal ethUsd;
    BandTestReferenceSpoke internal referenceSpoke;
    uint256 internal wethId;
    uint256 internal usdcId;

    function setUp() public {
        am = new AccessManager(address(this));
        weth = new BandTestToken("WETH", 18);
        usdc = new BandTestToken("USDC", 6);
        ethUsd = new BandTestFeed(8, 1800e8);
        referenceSpoke = new BandTestReferenceSpoke(8);
        referenceSpoke.init();
        wethId = referenceSpoke.addReserve(address(weth), 18, address(ethUsd));
        usdcId = referenceSpoke.addReserve(address(usdc), 6, address(new BandTestFeed(8, 1e8)));
        referenceSpoke.setDynamicReserveConfig(wethId, IAaveV4Spoke.DynamicReserveConfig(8300, 10_500, 0));
        referenceSpoke.setDynamicReserveConfig(usdcId, IAaveV4Spoke.DynamicReserveConfig(7800, 10_450, 0));
        referenceSpoke.setLiquidationConfig(IAaveV4Spoke.LiquidationConfig(1.05e18, 0.95e18, 10_000));
        hub = new RiskTestHub();
        spoke = new RiskTestSpoke();
        spoke.setOracle(address(new RiskTestAaveOracle()));
        spoke.setLiquidationConfig(IAaveV4Spoke.LiquidationConfig(1.05e18, 0.95e18, 10_000));
        rm = new RiskModule(
            address(am), address(new RiskTestVault(address(weth), address(usdc), SPACING)), makeAddr("module")
        );
        rm.registerSpoke(address(spoke), address(hub), IRiskModule.SpokeKind.Volatile, address(referenceSpoke));
    }

    /// @notice A recipient set for a Spoke the RiskModule does not know would be read by no liquidation: refused, and
    /// nothing is stored for it.
    function test_setLiquidationFeeRecipient_refusesAnUnregisteredSpoke() public {
        address unknown = makeAddr("unknown spoke");
        address recipient = makeAddr("recipient");
        vm.expectRevert(abi.encodeWithSelector(IRiskModule.SpokeNotRegistered.selector, unknown));
        rm.setLiquidationFeeRecipient(unknown, 3, recipient);
        assertEq(rm.liquidationFeeRecipient(unknown, 3), address(0));

        rm.setLiquidationFeeRecipient(address(spoke), 3, recipient);
        assertEq(rm.liquidationFeeRecipient(address(spoke), 3), recipient);
    }

    /// @notice Bug hunted: a borrow against a market that was listed but never activated (no vault token, no oracle, no
    /// checked Aave reserve). The borrow-time check refuses it before reading any Aave configuration.
    function test_checkCollateralConfig_refusesAListedMarketThatIsNotActive() public {
        IRiskModule.ListPoolParams memory p;
        p.pool = POOL;
        p.spoke = address(spoke);
        p.tickSpacing = SPACING;
        p.listingTick = ClTickMath.getTickAtSqrtPrice(LPPriceMath.sqrtPriceX96(uint256(ethUsd.answer()), 1e8, 18, 6));
        p.ltvBps = 7500;
        (p.reserveId0, p.reserveId1) = (wethId, usdcId);
        (uint256 full, uint256 custom) = rm.listPool(p);
        assertFalse(rm.getMarket(full).active);

        vm.expectRevert(abi.encodeWithSelector(IRiskModule.ActivationCheckFailed.selector, full, bytes32("inactive")));
        rm.checkCollateralConfig(full);
        vm.expectRevert(abi.encodeWithSelector(IRiskModule.ActivationCheckFailed.selector, custom, bytes32("inactive")));
        rm.checkCollateralConfig(custom);
    }

    /// @notice A market id that was never listed is not active either.
    function test_checkCollateralConfig_refusesAnUnlistedMarket() public {
        vm.expectRevert(abi.encodeWithSelector(IRiskModule.ActivationCheckFailed.selector, 99, bytes32("inactive")));
        rm.checkCollateralConfig(99);
    }
}
