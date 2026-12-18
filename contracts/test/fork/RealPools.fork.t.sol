// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UniswapV4PoolActor} from "../../script/deploy/local/UniswapV4PoolActor.sol";
import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IUniswapV2Pair} from "../../src/dependencies/uniswap-v2/IUniswapV2Pair.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IUniswapV4PositionManager} from "../../src/dependencies/uniswap-v4/IUniswapV4PositionManager.sol";
import {INonfungiblePositionManager} from "../../src/dependencies/uniswap/INonfungiblePositionManager.sol";
import {IUniswapV3Pool} from "../../src/dependencies/uniswap/IUniswapV3Pool.sol";
import {UniswapV2Integration} from "../../src/integrations/UniswapV2Integration.sol";
import {UniswapV2Positions} from "../../src/integrations/UniswapV2Positions.sol";
import {UniswapV3Integration} from "../../src/integrations/UniswapV3Integration.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {UniswapV4State} from "../../src/integrations/UniswapV4State.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {INfpmPositions} from "../../src/interfaces/INfpmPositions.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {MainnetStackFixture} from "../utils/fixtures/MainnetStackFixture.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IForkEnumerable {
    function totalSupply() external view returns (uint256);
    function tokenByIndex(
        uint256 index
    ) external view returns (uint256);
}

interface IForkV4Manager is IUniswapV4PositionManager {
    function nextTokenId() external view returns (uint256);
}

interface IForkPermit2Allowance {
    function approve(
        address token,
        address spender,
        uint160 amount,
        uint48 expiration
    ) external;
}

interface IForkV2Pair is IUniswapV2Pair {
    function swap(
        uint256 amount0Out,
        uint256 amount1Out,
        address to,
        bytes calldata data
    ) external;
    function sync() external;
}

interface IForkV2Router {
    function addLiquidityETH(
        address token,
        uint256 amountTokenDesired,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    ) external payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
}

/// @title RealPoolForkBase
/// @notice The questions a mainnet deployment has to answer, asked of one live Uniswap USDC/WETH pool with Chainlink's
/// own prices and the pinned Aave V4 (`MainnetStackFixture`): is a pledged position valued at what it really withdraws;
/// can a flash-sized move of the pool, a donation or earned fees raise that value; does Aave lend against exactly that
/// value; does every liquidation pay the liquidator at least the debt it repaid, whatever the pool looks like; and can
/// any wallet, with a position that already exists on mainnet, pledge, borrow, repay and get its NFT back.
/// @dev Independent valuation: the tokens the AMM itself pays for the position (removed by its owner, or unwound by the
/// LiquidationModule's role, inside a state snapshot) at Chainlink's prices read from the proxies. Run one suite at a
/// time: `FOUNDRY_PROFILE=fork forge test -j 2 --match-contract UniswapV3RealPoolForkTest`.
abstract contract RealPoolForkBase is MainnetStackFixture {
    using SafeERC20 for IERC20;

    uint256 internal constant SIZE_USD = 100_000;
    /// @dev Position value against the oracle's: the pool sits within its fee and the feeds' deviation of the fair price,
    /// and the value of liquidity is flat to first order there.
    uint256 internal constant VALUE_TOLERANCE_BPS = 10;

    address internal dave = address(uint160(uint256(keccak256("avana.fork.dave"))));

    // ─── The AMM's part beyond the fixture's ───

    /// @dev Whether positions narrower than the full range exist in this AMM.
    function _hasRanges() internal pure virtual returns (bool) {
        return true;
    }

    /// @dev A stranger gives value to a pledged position or to the contracts around it, every way the AMM allows.
    function _donate(
        bytes32 key
    ) internal virtual;

    /// @dev A position that already exists on mainnet in this pool, with its owner, approved to the LPVault by the owner.
    function _existingPosition() internal virtual returns (address owner, bytes32 key);

    // ─── Valuation ───

    function test_fullRange_oracleValueIsWhatThePositionWithdraws() public {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, SIZE_USD);
        uint256 real = _ownerValue(alice, key);
        (uint256 id, uint128 credit) = _pledge(alice, key);
        assertEq(id, full.id, "routed to the full range market");
        uint256 valued = _oracleValue(full, credit);
        assertLe(valued, real, "never above what it withdraws");
        assertGe(valued, real * (10_000 - VALUE_TOLERANCE_BPS) / 10_000, "and within 10 bps of it");
        assertGe(_unwindValue(key, credit), valued, "a liquidation of all of it gets at least the value");
        emit log_named_decimal_uint("withdraws, USD", real, 8);
        emit log_named_decimal_uint("oracle value, USD", valued, 8);
    }

    function test_customBand_exactBandMatches_innerAndOutOfRangeAreNeverAbove() public {
        if (!_hasRanges()) return;
        (bytes32 exact,,) = _mint(alice, custom.lower, custom.upper, SIZE_USD);
        uint256 real = _ownerValue(alice, exact);
        (uint256 id, uint128 credit) = _pledge(alice, exact);
        assertEq(id, custom.id, "routed to the custom range market");
        uint256 valued = _oracleValue(custom, credit);
        assertLe(valued, real);
        assertGe(valued, real * (10_000 - VALUE_TOLERANCE_BPS) / 10_000);

        int24 mid = (ClTickMath.getTickAtSqrtPrice(_poolSqrt()) / spacing) * spacing;
        // Around the price, wholly above it (one token only) and wholly below it (the other token only).
        _checkNeverAbove(bob, mid - 60 * spacing, mid + 60 * spacing);
        _checkNeverAbove(carol, mid + 100 * spacing, mid + 300 * spacing);
        _checkNeverAbove(dave, mid - 300 * spacing, mid - 100 * spacing);
    }

    function _checkNeverAbove(
        address who,
        int24 lower,
        int24 upper
    ) private {
        (bytes32 key,,) = _mint(who, lower, upper, SIZE_USD);
        uint256 real = _ownerValue(who, key);
        (uint256 id, uint128 credit) = _pledge(who, key);
        assertEq(id, custom.id);
        uint256 valued = _oracleValue(custom, credit);
        assertGt(valued, 0);
        assertLe(valued, real, "a narrower position is valued at or below what it withdraws");
        assertGe(_unwindValue(key, credit), valued);
        emit log_named_decimal_uint("narrow position: oracle value over withdrawn value", valued * 1e4 / real, 4);
    }

    // ─── Borrowing ───

    function test_borrow_aaveLendsUpToTheLtvOfTheOracleValueAndNoFurther() public {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, SIZE_USD);
        (, uint128 credit) = _pledge(alice, key);
        uint256 max = _maxBorrow(full, credit);
        _borrow(alice, full, max * 999 / 1000);
        assertEq(IERC20(USDC).balanceOf(alice), max * 999 / 1000, "real USDC paid out");
        uint256 hf = _healthFactor(alice, full);
        assertApproxEqRel(hf, uint256(1e18) * 1000 / 999, 1e14, "Aave's health factor is the oracle value's");
        vm.expectRevert();
        vm.prank(alice);
        adapter.borrow(full.id, debtReserveId, max * 2 / 1000, alice);
    }

    // ─── Manipulation ───

    function test_flashMoveUp_raisesNoValueAndPledgingIntoItCostsMoreThanItCredits() public {
        _flashMove(3000);
    }

    function test_flashMoveDown_raisesNoValueAndPledgingIntoItCostsMoreThanItCredits() public {
        _flashMove(-3000);
    }

    /// @dev The pool is moved by `bps` inside one transaction's worth of calls, as a flash loan would. Nothing Aave
    /// reads changes; a position minted and pledged at the moved price is credited less than its tokens cost; and the
    /// credit stays covered by what a liquidation unwinds, at the moved price and after the price is back.
    function _flashMove(
        int256 bps
    ) private {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, SIZE_USD);
        (, uint128 credit) = _pledge(alice, key);
        (bytes32 idle,,) = _mint(bob, full.lower, full.upper, SIZE_USD);
        uint160 start = _poolSqrt();
        _moveAndCheckAaveSeesNothing(key, credit, idle, _shifted(start, bps));
        (bytes32 hostile, uint128 hostileCredit) = _pledgeIntoTheMove();
        _swapTo(start);
        assertGe(
            _unwindValue(hostile, hostileCredit),
            _oracleValue(full, hostileCredit),
            "still covered once the price is back"
        );
        assertGe(_unwindValue(key, credit), _oracleValue(full, credit));
    }

    function _moveAndCheckAaveSeesNothing(
        bytes32 key,
        uint128 credit,
        bytes32 idle,
        uint160 target
    ) private {
        uint128 previewBefore = vault.previewCredit(full.id, idle);
        int256 answer = full.oracle.latestAnswer();
        uint256 collateral = spoke.getUserAccountData(_account(alice, full)).totalCollateralValue;
        _swapTo(target);
        assertApproxEqRel(_poolSqrt(), target, 2e15, "the pool moved");
        assertEq(full.oracle.latestAnswer(), answer, "the oracle did not");
        assertEq(spoke.getUserAccountData(_account(alice, full)).totalCollateralValue, collateral);
        uint128 previewDuring = vault.previewCredit(full.id, idle);
        assertGe(previewDuring, previewBefore);
        assertLe(previewDuring, previewBefore + previewBefore / 200, "credit of an unpledged position: fees at most");
        assertGe(_unwindValue(key, credit), _oracleValue(full, credit), "pledged credit covered at the moved price");
    }

    /// @dev The attacker mints at the moved price, pledges and borrows all Aave lends.
    function _pledgeIntoTheMove() private returns (bytes32 hostile, uint128 hostileCredit) {
        uint256 used0;
        uint256 used1;
        (hostile, used0, used1) = _mint(attacker, full.lower, full.upper, 10 * SIZE_USD);
        uint256 cost = _usd(used0, used1);
        (, hostileCredit) = _pledge(attacker, hostile);
        uint256 valued = _oracleValue(full, hostileCredit);
        assertLe(valued, cost, "credited at most what the tokens cost");
        uint256 borrowed = _maxBorrow(full, hostileCredit) * 999 / 1000;
        _borrow(attacker, full, borrowed);
        assertLt(borrowed * _chainlink(USDC) / 1e6, cost * LTV_BPS / 10_000, "borrowed less than the LTV of the cost");
        emit log_named_decimal_uint("attacker's tokens, USD", cost, 8);
        emit log_named_decimal_uint("credited, USD", valued, 8);
    }

    function test_donations_changeNoCreditAndNoCollateral() public {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, SIZE_USD);
        (, uint128 credit) = _pledge(alice, key);
        address account = _account(alice, full);
        uint256 collateral = spoke.getUserAccountData(account).totalCollateralValue;
        uint256 supply = full.vt.totalSupply();

        _donate(key);

        ILPVault.Position memory p = vault.getPosition(key);
        assertEq(p.credit, credit, "record's credit");
        assertEq(vault.getMarket(full.id).totalCredit, credit);
        assertEq(full.vt.totalSupply(), supply, "vault tokens");
        assertEq(spoke.getUserAccountData(account).totalCollateralValue, collateral, "Aave's collateral value");
        assertEq(adapter.syncSupply(alice, full.id), 0, "nothing to mint for the donation");
        // The donation does not lock the position either: its owner takes the NFT back.
        vm.prank(alice);
        adapter.withdraw(key, type(uint128).max, 0, 0, alice);
        (IERC721 nft, uint256 id) = _nftOf(key);
        assertEq(nft.ownerOf(id), alice);
        assertEq(full.vt.totalSupply(), 0);
    }

    function test_fees_earnedByAPledgedPositionAreItsOwnersAndNeverCollateral() public {
        (bytes32 key,,) = _mint(alice, full.lower, full.upper, SIZE_USD);
        (, uint128 credit) = _pledge(alice, key);
        uint256 collateral = spoke.getUserAccountData(_account(alice, full)).totalCollateralValue;
        uint160 start = _poolSqrt();
        for (uint256 i; i < 3; ++i) {
            _swapTo(_shifted(start, 500));
            _swapTo(start);
        }
        assertEq(vault.getPosition(key).credit, credit, "credit");
        assertEq(spoke.getUserAccountData(_account(alice, full)).totalCollateralValue, collateral, "collateral value");
        bytes32[] memory keys = new bytes32[](1);
        keys[0] = key;
        vm.expectRevert();
        vm.prank(stranger);
        adapter.collectFees(full.id, keys);
        (uint256 fee0, uint256 fee1) = vault.feesOf(key);
        uint256 before0 = IERC20(token0).balanceOf(alice);
        uint256 before1 = IERC20(token1).balanceOf(alice);
        vm.prank(alice);
        adapter.collectFees(full.id, keys);
        assertEq(IERC20(token0).balanceOf(alice) - before0, fee0, "token0 fees to the owner");
        assertEq(IERC20(token1).balanceOf(alice) - before1, fee1, "token1 fees to the owner");
        if (_hasRanges()) assertGt(_usd(fee0, fee1), 0, "the swaps paid fees");
    }

    // ─── Any wallet ───

    function test_anyWallet_pledgesBorrowsRepaysAndTakesItsNftBack() public {
        address wallet = makeAddr("anyWallet");
        (bytes32 key,,) = _mint(wallet, full.lower, full.upper, SIZE_USD);
        _cycle(wallet, key);
    }

    function test_existingMainnetPosition_pledgesBorrowsRepaysAndGoesBack() public {
        (address owner, bytes32 key) = _existingPosition();
        emit log_named_address("mainnet owner", owner);
        emit log_named_uint("position", uint256(key));
        _cycle(owner, key);
    }

    function _cycle(
        address wallet,
        bytes32 key
    ) private {
        (,,, uint128 liquidity) = vault.positionInfo(key);
        (IERC721 nft, uint256 tokenId) = _nftOf(key);
        (uint256 id, uint128 credit) = _pledge(wallet, key);
        Mkt memory m = id == full.id ? full : custom;
        assertEq(id, m.id);
        assertEq(nft.ownerOf(tokenId), address(vault));
        address account = _account(wallet, m);
        assertEq(spoke.getUserSuppliedAssets(m.reserveId, account), credit, "credit supplied to Aave");

        uint256 before = IERC20(USDC).balanceOf(wallet);
        uint256 amount = _maxBorrow(m, credit) / 2;
        assertGt(amount, 0);
        _borrow(wallet, m, amount);
        assertEq(IERC20(USDC).balanceOf(wallet) - before, amount);

        // On a Hub whose debt index has moved, Aave rounds the debt up: the wallet owes a unit or two over the draw.
        uint256 debt = spoke.getUserTotalDebt(debtReserveId, account);
        assertGe(debt, amount);
        assertLe(debt - amount, 2, "debt is the draw, rounded up");
        deal(USDC, wallet, IERC20(USDC).balanceOf(wallet) + debt - amount);
        vm.startPrank(wallet);
        IERC20(USDC).forceApprove(address(adapter), debt);
        adapter.repay(m.id, debtReserveId, type(uint256).max, wallet);
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "debt repaid");
        adapter.withdraw(key, type(uint128).max, 0, 0, wallet);
        vm.stopPrank();

        assertEq(nft.ownerOf(tokenId), wallet, "NFT back");
        (,,, uint128 liquidityAfter) = vault.positionInfo(key);
        assertEq(liquidityAfter, liquidity, "with all its liquidity");
        assertEq(m.vt.totalSupply(), 0);
        assertEq(vault.getMarket(m.id).totalCredit, 0);
        assertEq(spoke.getUserSuppliedAssets(m.reserveId, account), 0);
    }

    // ─── Liquidation ───

    function test_liquidation_fullRange_paysAtLeastTheDebtAndAtMostTheBonus() public {
        _liquidationRound(full, false);
    }

    function test_liquidation_customBand_paysAtLeastTheDebtAndAtMostTheBonus() public {
        if (!_hasRanges()) return;
        _liquidationRound(custom, false);
    }

    function test_liquidation_borrowerDustRepayInFront_doesNotStopIt() public {
        _liquidationRound(full, true);
    }

    /// @dev ETH falls 15% at Chainlink, arbitrage moves the pool to the new price, and the position is liquidated
    /// through the module, the only path: Aave's `liquidationCall` from anyone else cannot receive the vault tokens.
    function _liquidationRound(
        Mkt memory m,
        bool frontRun
    ) private {
        (bytes32 key, uint256 debt) = _openUnderwater(m, -1500, true);
        address account = _account(alice, m);
        uint256 hf = _healthFactor(alice, m);
        assertLt(hf, 1e18, "liquidatable");

        deal(USDC, stranger, debt);
        vm.startPrank(stranger);
        IERC20(USDC).forceApprove(address(spoke), debt);
        vm.expectRevert();
        spoke.liquidationCall(m.reserveId, debtReserveId, account, debt, false);
        vm.stopPrank();

        if (frontRun) {
            deal(USDC, alice, 1);
            vm.startPrank(alice);
            IERC20(USDC).forceApprove(address(adapter), 1);
            adapter.repay(m.id, debtReserveId, 1, alice);
            vm.stopPrank();
        }

        ILiquidationModule.LiquidationResult memory r = _liquidate(alice, m, debt);
        _checkPayout(m, r, debt, true);
        assertGt(_healthFactor(alice, m), hf, "health factor restored upward");
        assertLe(
            spoke.getUserSuppliedAssets(m.reserveId, account),
            vault.accountCredit(account, m.id),
            "supply within the credit left"
        );
        assertGt(vault.getPosition(key).credit, 0, "the borrower keeps the rest");
        assertEq(IERC20(token0).balanceOf(feeRecipient), r.fee0, "the fee recipient gets its share and no more");
        assertEq(IERC20(token1).balanceOf(feeRecipient), r.fee1);
    }

    function test_liquidation_poolPushedUpAroundIt_stillPaysAtLeastTheDebt() public {
        _sandwichedLiquidation(3000);
    }

    function test_liquidation_poolPushedDownAroundIt_stillPaysAtLeastTheDebt() public {
        _sandwichedLiquidation(-3000);
    }

    /// @dev The pool is left away from the fair price by 30% when the liquidation lands, as in a sandwich or before
    /// arbitrage. The liquidation goes through and the tokens it pays are worth at least the debt repaid.
    function _sandwichedLiquidation(
        int256 bps
    ) private {
        (, uint256 debt) = _openUnderwater(full, -1500, false);
        _swapTo(_shifted(_fairSqrt(), bps));
        ILiquidationModule.LiquidationResult memory r = _liquidate(alice, full, debt);
        _checkPayout(full, r, debt, false);
    }

    function test_liquidation_deepCrash_emptiesTheAccountReportsTheDeficitAndLocksNothing() public {
        (bytes32 key, uint256 debt) = _openUnderwater(full, -8000, true);
        address account = _account(alice, full);
        ILiquidationModule.LiquidationResult memory r = _liquidate(alice, full, debt);
        _checkPayout(full, r, debt, false);
        assertEq(spoke.getUserSuppliedAssets(full.reserveId, account), 0, "account emptied");
        assertEq(spoke.getUserTotalDebt(debtReserveId, account), 0, "no debt left on the account");
        assertGt(IAaveV4Hub(aave.hub).getSpokeDeficitRay(usdcAssetId, aave.cdpSpoke), 0, "deficit reported to the Hub");
        assertLt(r.debtRepaid, debt, "collateral did not cover the debt");
        // The NFT is not locked by the bad debt: its owner takes it back with whatever is left in it.
        vm.prank(alice);
        adapter.withdraw(key, type(uint128).max, 0, 0, alice);
        (IERC721 nft, uint256 id) = _nftOf(key);
        assertEq(nft.ownerOf(id), alice);
    }

    /// @dev Alice pledges $100,000 in `m`, borrows 97% of what Aave lends, and ETH moves by `ethBps` at Chainlink.
    function _openUnderwater(
        Mkt memory m,
        int256 ethBps,
        bool arbitraged
    ) private returns (bytes32 key, uint256 debt) {
        (key,,) = _mint(alice, m.lower, m.upper, SIZE_USD);
        (, uint128 credit) = _pledge(alice, key);
        debt = _maxBorrow(m, credit) * 97 / 100;
        _borrow(alice, m, debt);
        _moveEthPrice(ethBps);
        if (arbitraged) _swapTo(_fairSqrt());
    }

    function _checkPayout(
        Mkt memory m,
        ILiquidationModule.LiquidationResult memory r,
        uint256 debt,
        bool atFairPrice
    ) private {
        assertGt(r.debtRepaid, 0);
        uint256 repaidUsd = r.debtRepaid * _chainlink(USDC) / 1e6;
        uint256 paidUsd = _usd(r.amount0, r.amount1);
        uint256 feeUsd = _usd(r.fee0, r.fee1);
        assertGe(paidUsd, repaidUsd, "the liquidator is paid at least the debt it repaid");
        // With the pool at the fair price the payout is the seized units' worth: at most Aave's maximum bonus.
        if (atFairPrice) assertLe(paidUsd + feeUsd, repaidUsd * (_lpBonus() + 30) / 10_000, "and at most the bonus");
        // The receiver holds the payout, and the unspent debt asset Aave did not take.
        uint256 refund = debt - r.debtRepaid;
        assertEq(IERC20(token0).balanceOf(liquidator), r.amount0 + (token0 == USDC ? refund : 0), "token0 paid");
        assertEq(IERC20(token1).balanceOf(liquidator), r.amount1 + (token1 == USDC ? refund : 0), "token1 paid");
        // The fee recipient holds Avana's share of the bonus, and after a deficit the cover paid for it as well.
        assertGe(IERC20(token0).balanceOf(feeRecipient), r.fee0, "Avana's share of the bonus");
        assertGe(IERC20(token1).balanceOf(feeRecipient), r.fee1);
        assertGt(feeUsd, 0);
        assertEq(IERC20(token0).balanceOf(address(module)), 0, "module keeps nothing");
        assertEq(IERC20(token1).balanceOf(address(module)), 0);
        assertEq(IERC20(USDC).balanceOf(address(module)), 0);
        assertEq(m.vt.balanceOf(address(module)), 0);
        assertLe(m.vt.totalSupply(), vault.getMarket(m.id).totalCredit, "every vault token backed");
        emit log_named_decimal_uint("debt repaid, USD", repaidUsd, 8);
        emit log_named_decimal_uint("liquidator paid, USD", paidUsd, 8);
        emit log_named_decimal_uint("fee, USD", feeUsd, 8);
    }

    // ─── Helpers ───

    /// @dev What the owner of an unpledged position is paid for all of it, at Chainlink's prices; the state is restored.
    function _ownerValue(
        address owner,
        bytes32 key
    ) internal returns (uint256 usd) {
        uint256 snap = vm.snapshotState();
        (uint256 a0, uint256 a1) = _removeAll(owner, key);
        usd = _usd(a0, a1);
        vm.revertToState(snap);
    }

    /// @dev What a liquidation unwinding `credit` of a pledged position is paid, at Chainlink's prices; state restored.
    function _unwindValue(
        bytes32 key,
        uint128 credit
    ) internal returns (uint256 usd) {
        uint256 snap = vm.snapshotState();
        vm.prank(address(module));
        (,, uint256 a0, uint256 a1) = vault.unwind(key, credit, 0, 0, stranger);
        usd = _usd(a0, a1);
        vm.revertToState(snap);
    }

    function _nftOf(
        bytes32 key
    ) internal view virtual returns (IERC721 nft, uint256 id);

    /// @dev Whether a market takes the position and values it above $1,000.
    function _worthPledging(
        bytes32 pool,
        bytes32 key,
        int24 lower,
        int24 upper
    ) internal view returns (bool) {
        uint256 id = rm.routeOf(pool, lower, upper);
        if (id == 0) return false;
        return _oracleValue(id == full.id ? full : custom, vault.previewCredit(id, key)) > 1000e8;
    }

    /// @dev Raw amount of `token` worth `usd` whole dollars at Chainlink's price.
    function _amountFor(
        address token,
        uint256 usd
    ) internal view returns (uint256) {
        return usd * 1e8 * 10 ** IERC20Metadata(token).decimals() / _chainlink(token);
    }
}

/// @notice Uniswap v3 USDC/WETH 0.05%, the NonfungiblePositionManager and factory live on mainnet.
contract UniswapV3RealPoolForkTest is RealPoolForkBase {
    using SafeERC20 for IERC20;

    address internal constant NPM = 0xC36442b4a4522E871399CD717aBDD847Ab11FE88;
    address internal constant FACTORY = 0x1F98431c8aD98523631AE4a59f267346ea31F984;
    address internal constant POOL = 0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640;
    uint24 internal constant FEE = 500;

    function setUp() public {
        _forkMainnet();
        _deployAaveWithMainnetFeeds();
        am = new AccessManager(address(this));
        _deployStack(address(new UniswapV3Integration(address(am), NPM, FACTORY)));
        _listPool(bytes32(uint256(uint160(POOL))), 10);
    }

    function _poolTokens() internal pure override returns (address, address) {
        return (USDC, WETH);
    }

    function _nftOf(
        bytes32 key
    ) internal pure override returns (IERC721, uint256) {
        return (IERC721(NPM), uint256(key));
    }

    function _mint(
        address who,
        int24 lower,
        int24 upper,
        uint256 usd
    ) internal override returns (bytes32 key, uint256 used0, uint256 used1) {
        uint256 a0 = _amountFor(USDC, usd / 2);
        uint256 a1 = _amountFor(WETH, usd / 2);
        deal(USDC, who, a0);
        deal(WETH, who, a1);
        vm.startPrank(who);
        IERC20(USDC).forceApprove(NPM, a0);
        IERC20(WETH).forceApprove(NPM, a1);
        uint256 id;
        (id,, used0, used1) = INonfungiblePositionManager(NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: USDC,
                    token1: WETH,
                    fee: FEE,
                    tickLower: lower,
                    tickUpper: upper,
                    amount0Desired: a0,
                    amount1Desired: a1,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: who,
                    deadline: block.timestamp
                })
            );
        IERC721(NPM).setApprovalForAll(address(vault), true);
        vm.stopPrank();
        deal(USDC, who, 0);
        deal(WETH, who, 0);
        key = bytes32(id);
    }

    function _removeAll(
        address owner,
        bytes32 key
    ) internal override returns (uint256 amount0, uint256 amount1) {
        (,,,,,,, uint128 liquidity,,,,) = INonfungiblePositionManager(NPM).positions(uint256(key));
        vm.startPrank(owner);
        INonfungiblePositionManager(NPM)
            .decreaseLiquidity(
                INonfungiblePositionManager.DecreaseLiquidityParams({
                    tokenId: uint256(key), liquidity: liquidity, amount0Min: 0, amount1Min: 0, deadline: block.timestamp
                })
            );
        (amount0, amount1) = INonfungiblePositionManager(NPM)
            .collect(
                INonfungiblePositionManager.CollectParams({
                    tokenId: uint256(key),
                    recipient: owner,
                    amount0Max: type(uint128).max,
                    amount1Max: type(uint128).max
                })
            );
        vm.stopPrank();
    }

    function _poolSqrt() internal view override returns (uint160 s) {
        (s,,,,,,) = IUniswapV3Pool(POOL).slot0();
    }

    function _swapTo(
        uint160 target
    ) internal override {
        uint160 current = _poolSqrt();
        if (target == current) return;
        IUniswapV3Pool(POOL).swap(address(this), target < current, type(int128).max, target, "");
    }

    function uniswapV3SwapCallback(
        int256 amount0,
        int256 amount1,
        bytes calldata
    ) external {
        require(msg.sender == POOL, "pool only");
        if (amount0 > 0) _pay(USDC, uint256(amount0));
        if (amount1 > 0) _pay(WETH, uint256(amount1));
    }

    function _pay(
        address token,
        uint256 amount
    ) private {
        deal(token, address(this), amount);
        IERC20(token).safeTransfer(POOL, amount);
    }

    /// @dev A stranger tops the pledged NFT up on the manager (v3 lets anyone), and sends tokens to the pool and LPVault.
    function _donate(
        bytes32 key
    ) internal override {
        uint256 a0 = _amountFor(USDC, 10_000);
        uint256 a1 = _amountFor(WETH, 10_000);
        deal(USDC, stranger, 3 * a0);
        deal(WETH, stranger, 3 * a1);
        vm.startPrank(stranger);
        IERC20(USDC).forceApprove(NPM, a0);
        IERC20(WETH).forceApprove(NPM, a1);
        (uint128 added,,) = INonfungiblePositionManager(NPM)
            .increaseLiquidity(
                INonfungiblePositionManager.IncreaseLiquidityParams({
                    tokenId: uint256(key),
                    amount0Desired: a0,
                    amount1Desired: a1,
                    amount0Min: 0,
                    amount1Min: 0,
                    deadline: block.timestamp
                })
            );
        assertGt(added, 0, "the manager took the stranger's top-up");
        IERC20(USDC).safeTransfer(POOL, a0);
        IERC20(WETH).safeTransfer(POOL, a1);
        IERC20(USDC).safeTransfer(address(vault), a0);
        IERC20(WETH).safeTransfer(address(vault), a1);
        vm.stopPrank();
    }

    /// @dev The newest NFT of this pool with liquidity that a market takes, among the last 3,000 minted.
    function _existingPosition() internal override returns (address owner, bytes32 key) {
        uint256 total = IForkEnumerable(NPM).totalSupply();
        for (uint256 i = 1; i <= 3000; ++i) {
            uint256 id = IForkEnumerable(NPM).tokenByIndex(total - i);
            INfpmPositions.NfpmPositionData memory p = INfpmPositions(NPM).positions(id);
            if (p.token0 != USDC || p.token1 != WETH || p.feeOrTickSpacing != FEE || p.liquidity == 0) continue;
            if (!_worthPledging(bytes32(uint256(uint160(POOL))), bytes32(id), p.tickLower, p.tickUpper)) continue;
            owner = IERC721(NPM).ownerOf(id);
            vm.prank(owner);
            IERC721(NPM).approve(address(vault), id);
            return (owner, bytes32(id));
        }
        revert("no live position found");
    }
}

/// @notice Uniswap v4 native ETH/USDC 0.05% (no hook), the PoolManager and PositionManager live on mainnet. The LPVault
/// reads native ETH as WETH and pays WETH out.
contract UniswapV4RealPoolForkTest is RealPoolForkBase {
    using SafeERC20 for IERC20;

    address internal constant POSM = 0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    uint256 private constant Q96 = 1 << 96;

    IUniswapV4PoolManager internal pm;
    UniswapV4PoolKey internal poolKey;
    bytes32 internal poolId;
    UniswapV4PoolActor internal actor;

    function setUp() public virtual {
        _forkMainnet();
        _deployAaveWithMainnetFeeds();
        am = new AccessManager(address(this));
        UniswapV4Integration v4 = new UniswapV4Integration(address(am), POSM);
        pm = IUniswapV4PoolManager(v4.POOL_MANAGER());
        poolKey = UniswapV4PoolKey(address(0), USDC, 500, 10, address(0));
        poolId = v4.registerPool(poolKey);
        assertGt(UniswapV4State.liquidity(pm, poolId), 0, "the live pool has liquidity");
        _deployStack(address(v4));
        _listPool(poolId, 10);
        actor = new UniswapV4PoolActor(address(pm));
        vm.deal(address(actor), 10_000_000 ether);
        deal(USDC, address(actor), 1e17);
    }

    function _poolTokens() internal pure override returns (address, address) {
        return (WETH, USDC);
    }

    function _nftOf(
        bytes32 key
    ) internal pure override returns (IERC721, uint256) {
        return (IERC721(POSM), uint256(key));
    }

    function _mint(
        address who,
        int24 lower,
        int24 upper,
        uint256 usd
    ) internal override returns (bytes32 key, uint256 used0, uint256 used1) {
        uint256 a0 = _amountFor(WETH, usd / 2);
        uint256 a1 = _amountFor(USDC, usd / 2);
        uint128 liquidity = _liquidityFor(lower, upper, a0, a1);
        vm.deal(who, a0);
        deal(USDC, who, a1);
        uint256 id = IForkV4Manager(POSM).nextTokenId();
        bytes memory call = _mintCall(who, lower, upper, liquidity, a0, a1);
        vm.startPrank(who);
        IERC20(USDC).forceApprove(PERMIT2, a1);
        IForkPermit2Allowance(PERMIT2).approve(USDC, POSM, uint160(a1), uint48(block.timestamp));
        // MINT_POSITION, SETTLE_PAIR, SWEEP of the unspent ETH.
        IForkV4Manager(POSM).modifyLiquidities{value: a0}(call, block.timestamp);
        IERC721(POSM).setApprovalForAll(address(vault), true);
        vm.stopPrank();
        (used0, used1) = (a0 - who.balance, a1 - IERC20(USDC).balanceOf(who));
        vm.deal(who, 0);
        deal(USDC, who, 0);
        key = bytes32(id);
    }

    function _mintCall(
        address who,
        int24 lower,
        int24 upper,
        uint128 liquidity,
        uint256 a0,
        uint256 a1
    ) private view returns (bytes memory) {
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(poolKey, lower, upper, uint256(liquidity), uint128(a0), uint128(a1), who, bytes(""));
        params[1] = abi.encode(address(0), USDC);
        params[2] = abi.encode(address(0), who);
        return abi.encode(hex"020d14", params);
    }

    function _removeAll(
        address owner,
        bytes32 key
    ) internal override returns (uint256 amount0, uint256 amount1) {
        (,,, uint128 liquidity) = vault.positionInfo(key);
        (uint256 eth, uint256 usdc) = (owner.balance, IERC20(USDC).balanceOf(owner));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(uint256(key), uint256(liquidity), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(address(0), USDC, owner);
        vm.prank(owner);
        // DECREASE_LIQUIDITY, TAKE_PAIR.
        IForkV4Manager(POSM).modifyLiquidities(abi.encode(hex"0111", params), block.timestamp);
        (amount0, amount1) = (owner.balance - eth, IERC20(USDC).balanceOf(owner) - usdc);
    }

    function _poolSqrt() internal view override returns (uint160 s) {
        (s,) = UniswapV4State.slot0(pm, poolId);
    }

    function _swapTo(
        uint160 target
    ) internal override {
        uint160 current = _poolSqrt();
        if (target == current) return;
        actor.swap(poolKey, target < current, -int256(1e30), target);
    }

    /// @dev v4 lets only the owner or an approved address touch a position: the stranger's top-up is refused, and tokens
    /// left at the PositionManager, the PoolManager and the LPVault credit nobody.
    function _donate(
        bytes32 key
    ) internal override {
        uint256 a1 = _amountFor(USDC, 10_000);
        deal(USDC, stranger, 3 * a1);
        vm.deal(stranger, 30 ether);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(uint256(key), uint256(1e12), uint128(10 ether), uint128(a1), bytes(""));
        params[1] = abi.encode(address(0), USDC);
        vm.startPrank(stranger);
        IERC20(USDC).forceApprove(PERMIT2, a1);
        IForkPermit2Allowance(PERMIT2).approve(USDC, POSM, uint160(a1), uint48(block.timestamp));
        // INCREASE_LIQUIDITY, SETTLE_PAIR.
        vm.expectRevert();
        IForkV4Manager(POSM).modifyLiquidities{value: 10 ether}(abi.encode(hex"000d", params), block.timestamp);
        IERC20(USDC).safeTransfer(POSM, a1);
        IERC20(USDC).safeTransfer(address(pm), a1);
        IERC20(USDC).safeTransfer(address(vault), a1);
        (bool sent,) = POSM.call{value: 1 ether}("");
        sent;
        vm.stopPrank();
    }

    /// @dev The newest NFT of this pool with liquidity that a market takes, among the last 3,000 minted.
    function _existingPosition() internal override returns (address owner, bytes32 key) {
        uint256 next = IForkV4Manager(POSM).nextTokenId();
        for (uint256 id = next - 1; id > next - 3000; --id) {
            (UniswapV4PoolKey memory k,) = IForkV4Manager(POSM).getPoolAndPositionInfo(id);
            if (keccak256(abi.encode(k)) != poolId) continue;
            (, int24 lower, int24 upper, uint128 liquidity) = vault.positionInfo(bytes32(id));
            if (liquidity == 0 || !_worthPledging(poolId, bytes32(id), lower, upper)) continue;
            owner = IERC721(POSM).ownerOf(id);
            vm.prank(owner);
            IERC721(POSM).approve(address(vault), id);
            return (owner, bytes32(id));
        }
        revert("no live position found");
    }

    /// @dev Uniswap's `getLiquidityForAmounts` at the pool's price, rounded down.
    function _liquidityFor(
        int24 lower,
        int24 upper,
        uint256 a0,
        uint256 a1
    ) private view returns (uint128) {
        uint256 s = _poolSqrt();
        uint256 sa = ClTickMath.getSqrtPriceAtTick(lower);
        uint256 sb = ClTickMath.getSqrtPriceAtTick(upper);
        if (s <= sa) return uint128(Math.mulDiv(a0, Math.mulDiv(sa, sb, Q96), sb - sa));
        if (s >= sb) return uint128(Math.mulDiv(a1, Q96, sb - sa));
        uint256 l0 = Math.mulDiv(a0, Math.mulDiv(s, sb, Q96), sb - s);
        uint256 l1 = Math.mulDiv(a1, Q96, s - sa);
        return uint128(l0 < l1 ? l0 : l1);
    }
}

/// @notice Uniswap v2 USDC/WETH, the pair and factory live on mainnet, wrapped by Avana's `UniswapV2Positions`.
contract UniswapV2RealPoolForkTest is RealPoolForkBase {
    using SafeERC20 for IERC20;

    address internal constant V2_FACTORY = 0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f;
    address internal constant V2_ROUTER = 0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D;
    address internal constant PAIR = 0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc;

    UniswapV2Positions internal positions;

    function setUp() public {
        _forkMainnet();
        _deployAaveWithMainnetFeeds();
        am = new AccessManager(address(this));
        positions = new UniswapV2Positions(V2_FACTORY);
        _deployStack(address(new UniswapV2Integration(address(am), address(positions), V2_FACTORY)));
        _listPool(bytes32(uint256(uint160(PAIR))), 1);
    }

    function _hasRanges() internal pure override returns (bool) {
        return false;
    }

    function _poolTokens() internal pure override returns (address, address) {
        return (USDC, WETH);
    }

    function _nftOf(
        bytes32 key
    ) internal view override returns (IERC721, uint256) {
        return (IERC721(address(positions)), uint256(key));
    }

    function _mint(
        address who,
        int24,
        int24,
        uint256 usd
    ) internal override returns (bytes32 key, uint256 used0, uint256 used1) {
        (uint112 r0, uint112 r1,) = IForkV2Pair(PAIR).getReserves();
        used0 = _amountFor(USDC, usd / 2);
        used1 = used0 * r1 / r0;
        deal(USDC, who, used0);
        deal(WETH, who, used1);
        vm.startPrank(who);
        IERC20(USDC).safeTransfer(PAIR, used0);
        IERC20(WETH).safeTransfer(PAIR, used1);
        uint256 lp = IForkV2Pair(PAIR).mint(who);
        key = _wrap(who, lp);
        vm.stopPrank();
    }

    /// @dev Inside the wallet's prank: wraps `lp` and approves the LPVault.
    function _wrap(
        address who,
        uint256 lp
    ) private returns (bytes32 key) {
        IERC20(PAIR).forceApprove(address(positions), lp);
        key = bytes32(positions.wrap(PAIR, lp, who));
        positions.setApprovalForAll(address(vault), true);
    }

    function _removeAll(
        address owner,
        bytes32 key
    ) internal override returns (uint256 amount0, uint256 amount1) {
        (, uint256 lp) = positions.positions(uint256(key));
        vm.startPrank(owner);
        positions.unwrap(uint256(key), lp, PAIR);
        (amount0, amount1) = IForkV2Pair(PAIR).burn(owner);
        vm.stopPrank();
    }

    function _poolSqrt() internal view override returns (uint160) {
        (uint112 r0, uint112 r1,) = IForkV2Pair(PAIR).getReserves();
        return uint160(Math.sqrt(Math.mulDiv(r1, 1 << 192, r0)));
    }

    /// @dev One swap sized from the constant product so the reserves land on `target`.
    function _swapTo(
        uint160 target
    ) internal override {
        (uint112 r0, uint112 r1,) = IForkV2Pair(PAIR).getReserves();
        uint256 rootK = Math.sqrt(uint256(r0) * r1);
        uint256 want0 = Math.mulDiv(rootK, 1 << 96, target);
        if (want0 > r0) {
            uint256 amountIn = (want0 - r0) * 1000 / 997;
            if (amountIn == 0) return;
            uint256 out = amountIn * 997 * r1 / (uint256(r0) * 1000 + amountIn * 997);
            deal(USDC, address(this), amountIn);
            IERC20(USDC).safeTransfer(PAIR, amountIn);
            IForkV2Pair(PAIR).swap(0, out, address(this), "");
        } else {
            uint256 want1 = Math.mulDiv(rootK, target, 1 << 96);
            if (want1 <= r1) return;
            uint256 amountIn = (want1 - r1) * 1000 / 997;
            if (amountIn == 0) return;
            uint256 out = amountIn * 997 * r0 / (uint256(r1) * 1000 + amountIn * 997);
            deal(WETH, address(this), amountIn);
            IERC20(WETH).safeTransfer(PAIR, amountIn);
            IForkV2Pair(PAIR).swap(out, 0, address(this), "");
        }
    }

    /// @dev A stranger gives tokens to the pair and syncs them into the reserves, adds LP to the pledged NFT through the
    /// wrapper's open `increase`, and sends LP and tokens to the LPVault.
    function _donate(
        bytes32 key
    ) internal override {
        uint256 a0 = _amountFor(USDC, 10_000);
        uint256 a1 = _amountFor(WETH, 10_000);
        deal(USDC, stranger, 3 * a0);
        deal(WETH, stranger, 3 * a1);
        vm.startPrank(stranger);
        IERC20(USDC).safeTransfer(PAIR, a0);
        IERC20(WETH).safeTransfer(PAIR, a1);
        IForkV2Pair(PAIR).sync();
        IERC20(USDC).safeTransfer(PAIR, a0);
        IERC20(WETH).safeTransfer(PAIR, a1);
        uint256 lp = IForkV2Pair(PAIR).mint(stranger);
        IERC20(PAIR).forceApprove(address(positions), lp / 2);
        positions.increase(uint256(key), lp / 2);
        IERC20(PAIR).safeTransfer(address(vault), lp / 2);
        IERC20(USDC).safeTransfer(address(vault), a0);
        vm.stopPrank();
    }

    /// @dev A wallet that adds liquidity through Uniswap's own Router02 with ETH, as mainnet LPs do, then wraps the LP.
    function _existingPosition() internal override returns (address owner, bytes32 key) {
        owner = makeAddr("routerLp");
        uint256 usdc = _amountFor(USDC, SIZE_USD / 2);
        deal(USDC, owner, usdc);
        vm.deal(owner, 100 ether);
        vm.startPrank(owner);
        IERC20(USDC).forceApprove(V2_ROUTER, usdc);
        (,, uint256 lp) =
            IForkV2Router(V2_ROUTER).addLiquidityETH{value: 100 ether}(USDC, usdc, 0, 0, owner, block.timestamp);
        key = _wrap(owner, lp);
        vm.stopPrank();
        deal(USDC, owner, 0);
    }
}
