// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaConfigurationBase} from "../../src/umbrella/interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaStkManager} from "../../src/umbrella/interfaces/IUmbrellaStkManager.sol";
import {UmbrellaStakeTokenLogic} from "../../src/umbrella/libraries/UmbrellaStakeTokenLogic.sol";
import {MockERC20_18_Decimals} from "./utils/mocks/MockERC20_18_Decimals.sol";
import {Test} from "forge-std/Test.sol";
import {TransparentProxyFactory} from "solidity-utils/contracts/transparent-proxy/TransparentProxyFactory.sol";
import {
    ITransparentProxyFactory
} from "solidity-utils/contracts/transparent-proxy/interfaces/ITransparentProxyFactory.sol";

/// @dev Calls the linked library as the Umbrella does; `address(this)` is the owner the stake token is initialized with.
contract UmbrellaStakeTokenLogicCaller {
    function deploy(
        ITransparentProxyFactory factory,
        address implementation,
        address admin,
        IUmbrellaStkManager.StakeTokenSetup calldata setup
    ) external returns (address, string memory, string memory) {
        return UmbrellaStakeTokenLogic.deploy(factory, implementation, admin, setup);
    }

    function predict(
        ITransparentProxyFactory factory,
        address implementation,
        address admin,
        IUmbrellaStkManager.StakeTokenSetup calldata setup
    ) external view returns (address) {
        return UmbrellaStakeTokenLogic.predict(factory, implementation, admin, setup);
    }
}

/// @dev Records what a stake token is initialized with.
contract StakeTokenImplStub {
    address public stakedToken;
    string public name;
    string public symbol;
    address public owner;
    uint256 public cooldown;
    uint256 public unstakeWindow;
    uint256 public initializations;

    function initialize(
        address stakedToken_,
        string calldata name_,
        string calldata symbol_,
        address owner_,
        uint256 cooldown_,
        uint256 unstakeWindow_
    ) external {
        (stakedToken, name, symbol, owner) = (stakedToken_, name_, symbol_, owner_);
        (cooldown, unstakeWindow) = (cooldown_, unstakeWindow_);
        ++initializations;
    }
}

/// @notice The stake token's name, symbol, address and deployment on the library itself.
contract UmbrellaStakeTokenLogicUnitTest is Test {
    UmbrellaStakeTokenLogicCaller internal caller;
    TransparentProxyFactory internal factory;
    StakeTokenImplStub internal implementation;
    MockERC20_18_Decimals internal underlying;
    address internal admin = makeAddr("admin");

    function setUp() public {
        caller = new UmbrellaStakeTokenLogicCaller();
        factory = new TransparentProxyFactory();
        implementation = new StakeTokenImplStub();
        underlying = new MockERC20_18_Decimals("Wrapped Ether", "WETH");
    }

    function _setup(
        string memory suffix
    ) internal view returns (IUmbrellaStkManager.StakeTokenSetup memory) {
        return IUmbrellaStkManager.StakeTokenSetup({
            underlying: address(underlying), cooldown: 14 days, unstakeWindow: 2 days, suffix: suffix
        });
    }

    /// @notice A stake token without an underlying is refused before any name is read or proxy deployed.
    function test_deploy_refusesAZeroUnderlying() public {
        IUmbrellaStkManager.StakeTokenSetup memory setup = _setup("v1");
        setup.underlying = address(0);
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        caller.deploy(factory, address(implementation), admin, setup);
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        caller.predict(factory, address(implementation), admin, setup);
    }

    /// @notice The suffix is appended to the name after a space and to the symbol after a dot.
    function test_deploy_namesTheTokenWithItsSuffix() public {
        (address token, string memory name, string memory symbol) =
            caller.deploy(factory, address(implementation), admin, _setup("v1"));
        assertEq(name, "Umbrella Stake Wrapped Ether v1");
        assertEq(symbol, "stkWETH.v1");
        assertEq(token, caller.predict(factory, address(implementation), admin, _setup("v1")));

        StakeTokenImplStub stake = StakeTokenImplStub(token);
        assertEq(stake.stakedToken(), address(underlying));
        assertEq(stake.name(), name);
        assertEq(stake.symbol(), symbol);
        assertEq(stake.owner(), address(caller));
        assertEq(stake.cooldown(), 14 days);
        assertEq(stake.unstakeWindow(), 2 days);
    }

    /// @notice Without a suffix the name and symbol end at the underlying's, with no trailing space or dot.
    function test_deploy_namesTheTokenWithoutASuffix() public {
        (address token, string memory name, string memory symbol) =
            caller.deploy(factory, address(implementation), admin, _setup(""));
        assertEq(name, "Umbrella Stake Wrapped Ether");
        assertEq(symbol, "stkWETH");
        assertEq(StakeTokenImplStub(token).name(), name);
        assertTrue(token != caller.predict(factory, address(implementation), admin, _setup("v1")));
    }

    /// @notice Deploying the same setup again returns the existing token and does not initialize it a second time.
    function test_deploy_returnsTheExistingTokenOfTheSameSetup() public {
        (address first,,) = caller.deploy(factory, address(implementation), admin, _setup("v1"));
        (address second,,) = caller.deploy(factory, address(implementation), admin, _setup("v1"));
        assertEq(first, second);
        assertEq(StakeTokenImplStub(first).initializations(), 1);
    }
}
