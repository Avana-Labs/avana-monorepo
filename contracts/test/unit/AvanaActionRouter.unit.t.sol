// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAvanaActionRouter} from "../../src/interfaces/IAvanaActionRouter.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {AvanaActionRouter} from "../../src/routers/AvanaActionRouter.sol";
import {ISpokePositionManagers, ISwapRouterExactInput} from "../../src/routers/RouterExternal.sol";
import {RouterPermitToken, RouterTestHelpers} from "../utils/RouterTestHelpers.sol";
import {AdapterTestHub, AdapterTestSpoke} from "../utils/mocks/AaveAdapterTestMocks.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";

/// @notice The adapter tests' Spoke with Aave V4's signed position-manager approval, over a simple digest.
contract RouterTestSpoke is AdapterTestSpoke {
    mapping(address user => uint256 nonce) public managerNonces;

    constructor(
        AdapterTestHub hub
    ) AdapterTestSpoke(hub) {}

    function managerDigest(
        address user,
        address manager,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), user, manager, true, nonce, deadline));
    }

    function setUserPositionManagersWithSig(
        ISpokePositionManagers.SetUserPositionManagers calldata p,
        bytes calldata signature
    ) external {
        require(p.nonce == managerNonces[p.onBehalfOf]++ && block.timestamp <= p.deadline, "nonce or deadline");
        (bytes32 r, bytes32 s) = (bytes32(signature[0:32]), bytes32(signature[32:64]));
        address signer = ecrecover(
            managerDigest(p.onBehalfOf, p.updates[0].positionManager, p.nonce, p.deadline), uint8(signature[64]), r, s
        );
        require(signer == p.onBehalfOf && p.updates[0].approve, "bad signature");
        approval[p.updates[0].positionManager][p.onBehalfOf] = true;
    }
}

/// @notice A TokenizationSpoke stand-in: an ERC-4626 vault of the hub asset.
contract RouterTestShares is ERC4626 {
    constructor(
        IERC20 asset_
    ) ERC20("Shares", "SHR") ERC4626(asset_) {}
}

/// @notice An Umbrella stake token stand-in: ERC-4626 with EIP-2612, owned by its Umbrella, with a rewards controller.
contract RouterTestStake is ERC4626, ERC20Permit {
    address public immutable owner;
    address public immutable REWARDS_CONTROLLER;

    constructor(
        IERC20 asset_,
        address umbrella,
        address rewards
    ) ERC20("Stake", "STK") ERC4626(asset_) ERC20Permit("Stake") {
        (owner, REWARDS_CONTROLLER) = (umbrella, rewards);
    }

    function decimals() public view override(ERC20, ERC4626) returns (uint8) {
        return ERC4626.decimals();
    }
}

contract RouterTestUmbrella {
    mapping(address stakeToken => bool listed) public isUmbrellaStkToken;

    function list(
        address stakeToken
    ) external {
        isUmbrellaStkToken[stakeToken] = true;
    }
}

/// @notice A RewardsController stand-in: `claimAllRewardsPermit` over a simple digest that binds the caller and receiver.
contract RouterTestRewards {
    address[] internal _rewards;
    mapping(address user => uint256[] amounts) internal _accrued;
    mapping(address user => uint256 nonce) public nonces;

    constructor(
        address[] memory rewards
    ) {
        _rewards = rewards;
    }

    function accrue(
        address user,
        uint256[] calldata amounts
    ) external {
        _accrued[user] = amounts;
    }

    function digest(
        address asset,
        address user,
        address receiver,
        address caller,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), asset, user, receiver, caller, nonce, deadline));
    }

    function claimAllRewardsPermit(
        address asset,
        address user,
        address receiver,
        uint256 deadline,
        IAvanaActionRouter.SignatureParams calldata sig
    ) external returns (address[] memory rewards, uint256[] memory amounts) {
        bytes32 d = digest(asset, user, receiver, msg.sender, nonces[user]++, deadline);
        require(ecrecover(d, sig.v, sig.r, sig.s) == user, "bad claim signature");
        rewards = _rewards;
        amounts = _accrued[user];
        delete _accrued[user];
        for (uint256 i = 0; i < rewards.length; ++i) {
            IERC20(rewards[i]).transfer(receiver, amounts[i]);
        }
    }
}

contract RouterTestWeth is ERC20 {
    constructor() ERC20("WETH", "WETH") {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(
        uint256 amount
    ) external {
        _burn(msg.sender, amount);
        payable(msg.sender).transfer(amount);
    }
}

/// @notice A SwapRouter stand-in: pays twice the input of the path's last token; wraps native input; unwraps WETH9.
contract RouterTestSwapRouter {
    address public immutable WETH9;

    constructor(
        address weth
    ) {
        WETH9 = weth;
    }

    receive() external payable {}

    function exactInput(
        ISwapRouterExactInput.ExactInputParams calldata p
    ) external payable returns (uint256 out) {
        require(block.timestamp <= p.deadline, "deadline");
        address tokenIn = address(bytes20(p.path[0:20]));
        address tokenOut = address(bytes20(p.path[p.path.length - 20:]));
        if (msg.value != 0) {
            require(tokenIn == WETH9 && msg.value == p.amountIn, "native");
            RouterTestWeth(WETH9).deposit{value: msg.value}();
        } else {
            IERC20(tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        }
        out = p.amountIn * 2;
        require(out >= p.amountOutMinimum, "slippage");
        IERC20(tokenOut).transfer(p.recipient, out);
    }

    function unwrapWETH9(
        uint256 amountMinimum,
        address recipient
    ) external payable {
        uint256 balance = IERC20(WETH9).balanceOf(address(this));
        require(balance >= amountMinimum, "too little");
        RouterTestWeth(WETH9).withdraw(balance);
        payable(recipient).transfer(balance);
    }
}

/// @notice Unit tests of the action router: Lend supply and withdraw, Umbrella stake, unstake and reward claims, and
/// swaps, each in one call with the fee capped and forwarded, the result credited to the wallet, and nothing left in the
/// router.
contract AvanaActionRouterTest is RouterTestHelpers {
    uint256 internal constant RESERVE = 3;

    AccessManager internal am;
    AvanaActionRouter internal router;
    AdapterTestHub internal hub;
    RouterTestSpoke internal spoke;
    RouterPermitToken internal usdc;
    RouterTestShares internal shares;
    RouterTestUmbrella internal umbrella;
    RouterTestRewards internal rewards;
    RouterTestStake internal stk;
    RouterTestStake internal stkUnderlying;
    RouterPermitToken internal rewardA;
    RouterPermitToken internal rewardB;
    RouterTestWeth internal weth;
    RouterTestSwapRouter internal swapRouter;
    RouterPermitToken internal out;
    FeeSource internal feeSource;
    address internal dave;
    uint256 internal daveKey;

    function setUp() public {
        _deployPermit2();
        (dave, daveKey) = makeAddrAndKey("dave");
        am = new AccessManager(address(this));
        feeSource = new FeeSource(feeTo);
        usdc = new RouterPermitToken("USDC");
        hub = new AdapterTestHub();
        spoke = new RouterTestSpoke(hub);
        hub.setSpoke(address(spoke));
        spoke.setReserve(RESERVE, address(usdc), 1, 0);
        shares = new RouterTestShares(usdc);
        umbrella = new RouterTestUmbrella();
        rewardA = new RouterPermitToken("RA");
        rewardB = new RouterPermitToken("RB");
        address[] memory r = new address[](2);
        (r[0], r[1]) = (address(rewardA), address(rewardB));
        rewards = new RouterTestRewards(r);
        rewardA.mint(address(rewards), 1e24);
        rewardB.mint(address(rewards), 1e24);
        stk = new RouterTestStake(shares, address(umbrella), address(rewards));
        stkUnderlying = new RouterTestStake(usdc, address(umbrella), address(rewards));
        umbrella.list(address(stk));
        umbrella.list(address(stkUnderlying));
        weth = new RouterTestWeth();
        swapRouter = new RouterTestSwapRouter(address(weth));
        out = new RouterPermitToken("OUT");
        out.mint(address(swapRouter), 1e30);

        address[] memory targets = new address[](3);
        IAvanaRouter.TargetKind[] memory kinds = new IAvanaRouter.TargetKind[](3);
        (targets[0], kinds[0]) = (address(spoke), IAvanaRouter.TargetKind.LendSpoke);
        (targets[1], kinds[1]) = (address(umbrella), IAvanaRouter.TargetKind.Umbrella);
        (targets[2], kinds[2]) = (address(swapRouter), IAvanaRouter.TargetKind.SwapRouter);
        router = new AvanaActionRouter(address(am), permit2, address(feeSource), targets, kinds);
        spoke.setManagerActive(address(router), true);

        usdc.mint(dave, 1e24);
        vm.deal(dave, 100 ether);
        vm.prank(dave);
        usdc.approve(permit2, type(uint256).max);
    }

    // ─── Helpers ───

    function _approval() internal pure returns (IAvanaActionRouter.ManagerApproval memory a) {}

    function _signedApproval() internal view returns (IAvanaActionRouter.ManagerApproval memory a) {
        a.deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(daveKey, spoke.managerDigest(dave, address(router), 0, a.deadline));
        a.signature = abi.encodePacked(r, s, v);
    }

    function _approveRouter() internal {
        vm.prank(dave);
        spoke.setUserPositionManager(address(router), true);
    }

    function _noStakePermit() internal pure returns (IAvanaRouter.TokenPermit memory p) {}

    function _assertEmpty() internal view {
        address r = address(router);
        assertEq(usdc.balanceOf(r), 0, "router usdc");
        assertEq(shares.balanceOf(r), 0, "router shares");
        assertEq(stk.balanceOf(r), 0, "router stake");
        assertEq(weth.balanceOf(r), 0, "router weth");
        assertEq(out.balanceOf(r), 0, "router out");
        assertEq(rewardA.balanceOf(r), 0, "router reward");
        assertEq(r.balance, 0, "router native");
        assertEq(usdc.allowance(r, address(spoke)), 0, "spoke allowance");
        assertEq(usdc.allowance(r, address(shares)), 0, "shares allowance");
        assertEq(shares.allowance(r, address(stk)), 0, "stake allowance");
        assertEq(usdc.allowance(r, address(swapRouter)), 0, "swap allowance");
    }

    // ─── Lend ───

    function test_supply_byPermit2CreditsTheWallet() public {
        _approveRouter();
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, address(router), address(usdc), 1e18, address(usdc), 1e15, 0);
        vm.prank(dave);
        uint256 supplied = router.supply(address(spoke), RESERVE, 1e18, 1e15, _approval(), pull);
        assertEq(supplied, 1e18);
        assertEq(spoke.supplied(dave, RESERVE), 1e18);
        assertEq(spoke.supplied(address(router), RESERVE), 0);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_supply_firstTimeWithTheManagerSignatureAndAnErc2612Permit() public {
        IAvanaRouter.Pull memory pull = _permitPull(_tokenPermit(daveKey, usdc, address(router), 1e18 + 1e15));
        IAvanaActionRouter.ManagerApproval memory approval = _signedApproval();
        vm.prank(dave);
        router.supply(address(spoke), RESERVE, 1e18, 1e15, approval, pull);
        assertEq(spoke.supplied(dave, RESERVE), 1e18);
        assertTrue(spoke.approval(address(router), dave));
        assertEq(usdc.allowance(dave, address(router)), 0);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_supply_withoutTheManagerApprovalReverts() public {
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        vm.prank(dave);
        vm.expectRevert(AdapterTestSpoke.Unauthorized.selector);
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), pull);
    }

    function test_supply_erc2612PermitMustMatchTheTotal() public {
        _approveRouter();
        IAvanaRouter.Pull memory pull = _permitPull(_tokenPermit(daveKey, usdc, address(router), 1e18));
        vm.prank(dave);
        vm.expectRevert(IAvanaRouter.PullMismatch.selector);
        router.supply(address(spoke), RESERVE, 1e18, 1e15, _approval(), pull);
    }

    function test_supply_erc2612PermitReplayFindsNoAllowance() public {
        _approveRouter();
        IAvanaRouter.Pull memory pull = _permitPull(_tokenPermit(daveKey, usdc, address(router), 1e18));
        vm.startPrank(dave);
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), pull);
        vm.expectRevert();
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), pull);
        vm.stopPrank();
    }

    function test_supply_rejectsUnknownSpokesZeroAndHighFees() public {
        _approveRouter();
        vm.startPrank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, dave, IAvanaRouter.TargetKind.LendSpoke)
        );
        router.supply(dave, RESERVE, 1e18, 0, _approval(), _noPull());
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.supply(address(spoke), RESERVE, 0, 0, _approval(), _noPull());
        IAvanaRouter.Pull memory pull =
            _permit2Two(daveKey, address(router), address(usdc), 1e18, address(usdc), 2.5e15 + 1, 0);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e15 + 1, 2.5e15));
        router.supply(address(spoke), RESERVE, 1e18, 2.5e15 + 1, _approval(), pull);
        vm.stopPrank();
    }

    function testFuzz_supply_feeCap(
        uint256 amount,
        uint256 fee
    ) public {
        _approveRouter();
        amount = bound(amount, 1, 1e23);
        fee = bound(fee, 0, amount / 100);
        uint256 cap = amount * 25 / 10_000;
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, address(router), address(usdc), amount, address(usdc), fee, 0);
        if (fee == 0) pull = _permit2One(daveKey, address(router), address(usdc), amount, 0);
        if (fee > cap) vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, fee, cap));
        vm.prank(dave);
        router.supply(address(spoke), RESERVE, amount, fee, _approval(), pull);
        if (fee <= cap) {
            assertEq(usdc.balanceOf(feeTo), fee);
            _assertEmpty();
        }
    }

    function test_withdraw_sendsTheAssetsLessTheFee() public {
        _approveRouter();
        IAvanaRouter.Pull memory first = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        vm.prank(dave);
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), first);
        uint256 before = usdc.balanceOf(dave);
        vm.prank(dave);
        uint256 received = router.withdraw(address(spoke), RESERVE, type(uint256).max, 1e15, _approval());
        assertEq(received, 1e18 - 1e15);
        assertEq(usdc.balanceOf(dave) - before, received);
        assertEq(spoke.supplied(dave, RESERVE), 0);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_withdraw_feeAboveTheCapAndUnknownSpoke() public {
        _approveRouter();
        IAvanaRouter.Pull memory first = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        vm.startPrank(dave);
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), first);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1e15, 2.5e14));
        router.withdraw(address(spoke), RESERVE, 1e17, 1e15, _approval());
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, dave, IAvanaRouter.TargetKind.LendSpoke)
        );
        router.withdraw(dave, RESERVE, 1e17, 0, _approval());
        vm.stopPrank();
    }

    function test_withdraw_anotherWalletOnlyReachesItsOwnSupply() public {
        _approveRouter();
        IAvanaRouter.Pull memory first = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        vm.prank(dave);
        router.supply(address(spoke), RESERVE, 1e18, 0, _approval(), first);
        address mallory = makeAddr("mallory");
        vm.prank(mallory);
        vm.expectRevert(AdapterTestSpoke.Unauthorized.selector);
        router.withdraw(address(spoke), RESERVE, 1e18, 0, _approval());
        assertEq(spoke.supplied(dave, RESERVE), 1e18);
    }

    // ─── Umbrella ───

    function test_stake_fromTheAssetMintsTheStakeTokenToTheWallet() public {
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, address(router), address(usdc), 1e18, address(usdc), 1e15, 0);
        vm.prank(dave);
        uint256 staked = router.stake(address(stk), false, 1e18, 1e15, pull);
        assertEq(staked, 1e18);
        assertEq(stk.balanceOf(dave), 1e18);
        assertEq(shares.balanceOf(address(stk)), 1e18);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_stake_fromShares() public {
        vm.startPrank(dave);
        usdc.approve(address(shares), 5e17);
        shares.deposit(5e17, dave);
        shares.approve(permit2, type(uint256).max);
        IAvanaRouter.Pull memory pull =
            _permit2Two(daveKey, address(router), address(shares), 5e17, address(usdc), 5e14, 0);
        router.stake(address(stk), true, 5e17, 5e14, pull);
        vm.stopPrank();
        assertEq(stk.balanceOf(dave), 5e17);
        assertEq(usdc.balanceOf(feeTo), 5e14);
        _assertEmpty();
    }

    function test_stake_aTokenStakedDirectly() public {
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        vm.prank(dave);
        router.stake(address(stkUnderlying), false, 1e18, 0, pull);
        assertEq(stkUnderlying.balanceOf(dave), 1e18);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.InvalidAddress.selector, address(usdc)));
        router.stake(address(stkUnderlying), true, 1e18, 0, _noPull());
    }

    function test_stake_rejectsUnknownStakeTokensZeroAndHighFees() public {
        RouterTestUmbrella other = new RouterTestUmbrella();
        RouterTestStake rogue = new RouterTestStake(shares, address(other), address(rewards));
        other.list(address(rogue));
        RouterTestStake unlisted = new RouterTestStake(shares, address(umbrella), address(rewards));
        vm.startPrank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, address(other), IAvanaRouter.TargetKind.Umbrella)
        );
        router.stake(address(rogue), false, 1e18, 0, _noPull());
        vm.expectRevert(
            abi.encodeWithSelector(
                IAvanaRouter.UnknownTarget.selector, address(unlisted), IAvanaRouter.TargetKind.Umbrella
            )
        );
        router.stake(address(unlisted), false, 1e18, 0, _noPull());
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.stake(address(stk), false, 0, 0, _noPull());
        IAvanaRouter.Pull memory pull =
            _permit2Two(daveKey, address(router), address(usdc), 1e18, address(usdc), 2.5e15 + 1, 0);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e15 + 1, 2.5e15));
        router.stake(address(stk), false, 1e18, 2.5e15 + 1, pull);
        vm.stopPrank();
    }

    function _staked() internal {
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, address(router), address(usdc), 1e18, 9);
        vm.prank(dave);
        router.stake(address(stk), false, 1e18, 0, pull);
    }

    function test_unstake_withThePermitToTheAsset() public {
        _staked();
        uint256 before = usdc.balanceOf(dave);
        IAvanaRouter.TokenPermit memory p = _tokenPermit(daveKey, stk, address(router), 4e17);
        vm.prank(dave);
        uint256 received = router.unstake(address(stk), 4e17, false, 4e14, p);
        assertEq(received, 4e17 - 4e14);
        assertEq(usdc.balanceOf(dave) - before, received);
        assertEq(stk.balanceOf(dave), 6e17);
        assertEq(stk.allowance(dave, address(router)), 0);
        assertEq(usdc.balanceOf(feeTo), 4e14);
        _assertEmpty();
    }

    function test_unstake_toSharesWithAnAllowance() public {
        _staked();
        vm.startPrank(dave);
        stk.approve(address(router), 4e17);
        uint256 received = router.unstake(address(stk), 4e17, true, 1e14, _noStakePermit());
        vm.stopPrank();
        assertEq(received, 4e17 - 1e14);
        assertEq(shares.balanceOf(dave), received);
        assertEq(shares.balanceOf(feeTo), 1e14);
        _assertEmpty();
    }

    function test_unstake_rejectsMismatchedPermitsZeroAndHighFees() public {
        _staked();
        IAvanaRouter.TokenPermit memory p = _tokenPermit(daveKey, stk, address(router), 3e17);
        vm.startPrank(dave);
        vm.expectRevert(IAvanaRouter.PullMismatch.selector);
        router.unstake(address(stk), 4e17, false, 0, p);
        p.token = address(usdc);
        vm.expectRevert(IAvanaRouter.PullMismatch.selector);
        router.unstake(address(stk), 3e17, false, 0, p);
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.unstake(address(stk), 0, false, 0, _noStakePermit());
        stk.approve(address(router), 4e17);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1e15 + 1, 1e15));
        router.unstake(address(stk), 4e17, false, 1e15 + 1, _noStakePermit());
        vm.stopPrank();
    }

    function test_unstake_othersStakeNeedsTheirAllowance() public {
        _staked();
        address mallory = makeAddr("mallory");
        vm.prank(mallory);
        vm.expectRevert();
        router.unstake(address(stk), 1e17, false, 0, _noStakePermit());
    }

    function _claimSig(
        uint256 nonce
    ) internal view returns (uint256 deadline, IAvanaActionRouter.SignatureParams memory sig) {
        deadline = block.timestamp + 1 hours;
        (sig.v, sig.r, sig.s) =
            vm.sign(daveKey, rewards.digest(address(stk), dave, address(router), address(router), nonce, deadline));
    }

    function test_claimRewards_takesEachFeeAndForwardsTheRest() public {
        _staked();
        uint256[] memory accrued = new uint256[](2);
        (accrued[0], accrued[1]) = (1e18, 2e17);
        rewards.accrue(dave, accrued);
        (uint256 deadline, IAvanaActionRouter.SignatureParams memory sig) = _claimSig(0);
        uint256[] memory fees = new uint256[](2);
        (fees[0], fees[1]) = (1e15, 0);
        vm.prank(dave);
        (address[] memory list, uint256[] memory received) = router.claimRewards(address(stk), deadline, sig, fees);
        assertEq(list[0], address(rewardA));
        assertEq(received[0], 1e18 - 1e15);
        assertEq(received[1], 2e17);
        assertEq(rewardA.balanceOf(dave), 1e18 - 1e15);
        assertEq(rewardB.balanceOf(dave), 2e17);
        assertEq(rewardA.balanceOf(feeTo), 1e15);
        _assertEmpty();
        vm.prank(dave);
        vm.expectRevert("bad claim signature");
        router.claimRewards(address(stk), deadline, sig, fees);
    }

    function test_claimRewards_rejectsWrongFeeListsAndHighFees() public {
        _staked();
        uint256[] memory accrued = new uint256[](2);
        (accrued[0], accrued[1]) = (1e18, 0);
        rewards.accrue(dave, accrued);
        (uint256 deadline, IAvanaActionRouter.SignatureParams memory sig) = _claimSig(0);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaActionRouter.FeesLength.selector, 2, 1));
        router.claimRewards(address(stk), deadline, sig, new uint256[](1));
        uint256[] memory fees = new uint256[](2);
        fees[1] = 1;
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 1, 0));
        router.claimRewards(address(stk), deadline, sig, fees);
    }

    // ─── Swap ───

    function _path(
        address a,
        address b
    ) internal pure returns (bytes memory) {
        return abi.encodePacked(a, uint24(500), b);
    }

    function _swap(
        address tokenIn,
        uint256 amountIn,
        bool unwrap
    ) internal view returns (IAvanaActionRouter.SwapCall memory c) {
        c = IAvanaActionRouter.SwapCall({
            router: address(swapRouter),
            path: _path(tokenIn, unwrap ? address(weth) : address(out)),
            amountIn: amountIn,
            minOut: amountIn,
            deadline: block.timestamp,
            unwrapNative: unwrap
        });
    }

    function test_swap_byPermit2PaysTheWallet() public {
        IAvanaRouter.Pull memory pull = _permit2Two(daveKey, address(router), address(usdc), 1e18, address(usdc), 1e15, 0);
        vm.prank(dave);
        uint256 amountOut = router.swap(_swap(address(usdc), 1e18, false), 1e15, pull);
        assertEq(amountOut, 2e18);
        assertEq(out.balanceOf(dave), 2e18);
        assertEq(usdc.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_swap_nativeInputPaysTheFeeAsWeth() public {
        vm.prank(dave);
        router.swap{value: 1e18 + 1e15}(_swap(address(weth), 1e18, false), 1e15, _noPull());
        assertEq(out.balanceOf(dave), 2e18);
        assertEq(weth.balanceOf(feeTo), 1e15);
        _assertEmpty();
    }

    function test_swap_nativeMismatches() public {
        vm.startPrank(dave);
        vm.expectRevert(IAvanaActionRouter.NativeMismatch.selector);
        router.swap{value: 1e18}(_swap(address(weth), 1e18, false), 1e15, _noPull());
        vm.expectRevert(IAvanaActionRouter.NativeMismatch.selector);
        router.swap{value: 1e18}(_swap(address(usdc), 1e18, false), 0, _noPull());
        vm.stopPrank();
    }

    function test_swap_unwrapsTheOutputToTheWallet() public {
        vm.deal(address(this), 10 ether);
        weth.deposit{value: 10 ether}();
        weth.transfer(address(swapRouter), 10 ether);
        IAvanaRouter.Pull memory pull = _permit2One(daveKey, address(router), address(usdc), 1e18, 0);
        uint256 before = dave.balance;
        vm.prank(dave);
        router.swap(_swap(address(usdc), 1e18, true), 0, pull);
        // The stand-in unwraps its whole WETH balance to the wallet.
        assertEq(dave.balance - before, 10 ether);
        _assertEmpty();
    }

    function test_swap_unwrapNeedsAPathEndingInWeth() public {
        IAvanaActionRouter.SwapCall memory c = _swap(address(usdc), 1e18, false);
        c.unwrapNative = true;
        c.minOut = 0;
        vm.prank(dave);
        vm.expectRevert(IAvanaActionRouter.NativeMismatch.selector);
        router.swap(c, 0, _noPull());
    }

    function test_swap_rejectsUnknownRoutersShortPathsAndHighFees() public {
        IAvanaActionRouter.SwapCall memory c = _swap(address(usdc), 1e18, false);
        c.router = dave;
        vm.startPrank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(IAvanaRouter.UnknownTarget.selector, dave, IAvanaRouter.TargetKind.SwapRouter)
        );
        router.swap(c, 0, _noPull());
        c = _swap(address(usdc), 1e18, false);
        c.path = abi.encodePacked(address(usdc));
        vm.expectRevert(IAvanaRouter.InvalidAmount.selector);
        router.swap(c, 0, _noPull());
        vm.expectRevert(abi.encodeWithSelector(IAvanaRouter.FeeAboveCap.selector, 2.5e15 + 1, 2.5e15));
        router.swap(_swap(address(usdc), 1e18, false), 2.5e15 + 1, _noPull());
        vm.stopPrank();
    }
}

/// @notice A RiskModule stand-in for `feeRecipient`.
contract FeeSource {
    address public feeRecipient;

    constructor(
        address recipient
    ) {
        feeRecipient = recipient;
    }
}
