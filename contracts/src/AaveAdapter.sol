// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AccountProxy} from "./AccountProxy.sol";
import {IAaveV4Spoke} from "./dependencies/aave/IAaveV4Spoke.sol";
import {IAaveAdapter} from "./interfaces/IAaveAdapter.sol";
import {ILPVault} from "./interfaces/ILPVault.sol";
import {ILiquidationModule} from "./interfaces/ILiquidationModule.sol";
import {ILoopExecutor} from "./interfaces/ILoopExecutor.sol";
import {ILoopHook} from "./interfaces/ILoopHook.sol";
import {IRiskModule} from "./interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "./interfaces/IUniswapV4Integration.sol";
import {IVaultToken} from "./interfaces/IVaultToken.sol";
import {IWithdrawReceiver} from "./interfaces/IWithdrawReceiver.sol";
import {AaveAdapterStorage} from "./libraries/AaveAdapterStorage.sol";
import {AaveConfigLogic} from "./libraries/AaveConfigLogic.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {TransientSlot} from "@openzeppelin/contracts/utils/TransientSlot.sol";

/// @title AaveAdapter
/// @notice The only door for users: pledge with automatic routing, add liquidity, withdraw whole or part, borrow,
/// repay and collect fees. Each wallet holds one `AccountProxy` per market, and this adapter is its Aave position
/// manager.
/// @dev Not upgradeable, no admin. Needs the AccessManager roles for the LPVault's user calls and the vault tokens'
/// `mint`, `burn` and `addValidProxy`, and the Spokes must have it active as a position manager. It is the vault
/// tokens' only valid proxy: tokens are minted to it and supplied for the account in the same call, and Aave sends
/// withdrawn tokens back to it to burn. `multicall` batches calls with the caller kept as `msg.sender`.
contract AaveAdapter is IAaveAdapter, AaveAdapterStorage, ReentrancyGuardTransient, Multicall {
    using SafeERC20 for IERC20;
    using TransientSlot for *;

    /// @dev Transient slots of the open withdrawal allowance (`keccak256("avana.aaveadapter.allowance")` + 0..3).
    bytes32 private constant ALLOWED_WALLET = 0xf3dbd24781f46a4764feeafda1afd01f4a5f4fe82e10ae966915a6953f732b9e;
    bytes32 private constant ALLOWED_OPERATOR = 0xf3dbd24781f46a4764feeafda1afd01f4a5f4fe82e10ae966915a6953f732b9f;
    bytes32 private constant ALLOWED_POSITION = 0xf3dbd24781f46a4764feeafda1afd01f4a5f4fe82e10ae966915a6953f732ba0;
    bytes32 private constant ALLOWED_LIQUIDITY = 0xf3dbd24781f46a4764feeafda1afd01f4a5f4fe82e10ae966915a6953f732ba1;
    /// @dev Transient slot of the open loop authorization (`keccak256("avana.aaveadapter.loop")`): the hash of the
    /// executor, the wallet, the position, the debt reserve and the kind of call.
    bytes32 private constant LOOP_AUTHORIZATION = keccak256("avana.aaveadapter.loop");
    /// @dev Kinds of loop authorization: a loop borrows and adds; a deleverage removes part of the NFT; a close removes
    /// part of it and releases it; all three repay.
    uint8 private constant LOOP_CALL = 1;
    uint8 private constant DELEVERAGE_CALL = 2;
    uint8 private constant CLOSE_CALL = 3;

    /// @inheritdoc IAaveAdapter
    address public immutable override RISK_MODULE;
    /// @inheritdoc IAaveAdapter
    address public immutable override LP_VAULT;

    /// @dev Reads the LPVault from the RiskModule. Reverts `InvalidAddress` for a zero RiskModule.
    constructor(
        address riskModule
    ) {
        if (riskModule == address(0)) revert InvalidAddress(riskModule);
        RISK_MODULE = riskModule;
        LP_VAULT = IRiskModule(riskModule).LP_VAULT();
        if (LP_VAULT == address(0)) revert InvalidAddress(LP_VAULT);
    }

    // ─── Collateral ───

    /// @inheritdoc IAaveAdapter
    function pledge(
        bytes32 positionKey
    ) external override nonReentrant returns (uint256 marketId, uint128 credit) {
        // Only the pool and ticks route the position; its liquidity is read by the LPVault at pledge.
        // forge-lint: disable-next-line(unused-return)
        (bytes32 pool, int24 tickLower, int24 tickUpper,) = ILPVault(LP_VAULT).positionInfo(positionKey);
        marketId = IRiskModule(RISK_MODULE).routeOf(pool, tickLower, tickUpper);
        if (marketId == 0) revert NoMarketFits(pool, tickLower, tickUpper);
        IRiskModule.Market memory m = IRiskModule(RISK_MODULE).getMarket(marketId);
        if (!m.active) revert MarketNotActive(marketId);
        (address account, bool created) = _accountFor(msg.sender, marketId, m.spoke);
        credit = ILPVault(LP_VAULT).pledge(msg.sender, account, marketId, positionKey);
        _supply(m, account, credit);
        if (created) IAaveV4Spoke(m.spoke).setUsingAsCollateral(m.reserveId, true, account);
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Pledged(msg.sender, marketId, positionKey, credit);
    }

    /// @inheritdoc IAaveAdapter
    function addLiquidity(
        bytes32 positionKey,
        uint256 amount0Desired,
        uint256 amount1Desired,
        uint256 amount0Min,
        uint256 amount1Min
    ) external override nonReentrant returns (uint128 liquidity, uint128 credit, uint256 amount0, uint256 amount1) {
        uint256[4] memory amounts = [amount0Desired, amount1Desired, amount0Min, amount1Min];
        return _addLiquidity(msg.sender, msg.sender, positionKey, amounts);
    }

    function _addLiquidity(
        address wallet,
        address payer,
        bytes32 positionKey,
        uint256[4] memory amounts
    ) private returns (uint128 liquidity, uint128 credit, uint256 amount0, uint256 amount1) {
        (address account, uint256 marketId) = _ownedPositionFor(wallet, positionKey);
        (liquidity, credit, amount0, amount1) =
            ILPVault(LP_VAULT).addLiquidity(positionKey, payer, amounts[0], amounts[1], amounts[2], amounts[3]);
        _supply(IRiskModule(RISK_MODULE).getMarket(marketId), account, credit);
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit LiquidityAdded(wallet, positionKey, liquidity, credit);
    }

    /// @inheritdoc IAaveAdapter
    function withdraw(
        bytes32 positionKey,
        uint128 liquidity,
        uint256 amount0Min,
        uint256 amount1Min,
        address recipient
    ) external override nonReentrant returns (uint256 burned) {
        if (recipient == address(0) || recipient == address(this)) revert InvalidAddress(recipient);
        (address wallet, address account, uint256 marketId) = _withdrawer(positionKey, liquidity);
        if (liquidity >= ILPVault(LP_VAULT).getPosition(positionKey).liquidity) liquidity = 0;
        return
            _withdraw(wallet, account, marketId, positionKey, [uint256(liquidity), amount0Min, amount1Min], recipient);
    }

    /// @dev Releases the whole NFT (`args[0]` zero) or removes `args[0]` liquidity with minimums `args[1]`, `args[2]`,
    /// then trims the account's supply to its remaining credit.
    function _withdraw(
        address wallet,
        address account,
        uint256 marketId,
        bytes32 positionKey,
        uint256[3] memory args,
        address recipient
    ) private returns (uint256 burned) {
        uint256 removed;
        // `args[0]` came in as a uint128 liquidity.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 liquidity = uint128(args[0]);
        if (liquidity == 0) {
            removed = ILPVault(LP_VAULT).release(positionKey, recipient);
        } else {
            // The LPVault pays the removed tokens to the recipient; the burn follows the remaining credit.
            // forge-lint: disable-next-line(unused-return)
            (removed,,) = ILPVault(LP_VAULT).removeLiquidity(positionKey, liquidity, args[1], args[2], recipient);
        }
        IRiskModule.Market memory m = IRiskModule(RISK_MODULE).getMarket(marketId);
        burned = _trimSupply(m, account, marketId);
        AaveConfigLogic.checkBacking(LP_VAULT, marketId, m.vaultToken);
        _liquidations(m.vaultToken).settleWithdrawal(account, marketId, removed, burned);
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Withdrawn(wallet, positionKey, recipient, liquidity, burned);
    }

    /// @inheritdoc IAaveAdapter
    function allowWithdraw(
        address operator,
        bytes32 positionKey,
        uint128 maxLiquidity,
        bytes calldata data
    ) external override {
        if (operator == address(0) || operator == address(this)) revert InvalidAddress(operator);
        if (maxLiquidity == 0) revert InvalidAmount();
        if (ALLOWED_OPERATOR.asAddress().tload() != address(0)) revert AllowanceOpen();
        (address account, uint256 marketId) = _ownedPosition(positionKey);
        IAaveV4Spoke spoke = IAaveV4Spoke(IRiskModule(RISK_MODULE).getMarket(marketId).spoke);
        uint256 before = spoke.getUserAccountData(account).healthFactor;
        _setAllowance(msg.sender, operator, positionKey, maxLiquidity);
        emit WithdrawAllowed(msg.sender, positionKey, operator, maxLiquidity);
        IWithdrawReceiver(operator).onWithdrawAllowed(msg.sender, positionKey, maxLiquidity, data);
        _setAllowance(address(0), address(0), bytes32(0), 0);
        uint256 afterCall = spoke.getUserAccountData(account).healthFactor;
        if (afterCall < before) revert HealthFactorDecreased(before, afterCall);
    }

    /// @inheritdoc IAaveAdapter
    function collectFees(
        uint256 marketId,
        bytes32[] calldata positionKeys
    ) external override nonReentrant returns (uint256[] memory amounts0, uint256[] memory amounts1) {
        return ILPVault(LP_VAULT).collectFees(_existing(msg.sender, marketId), positionKeys, msg.sender);
    }

    // ─── Debt ───

    /// @inheritdoc IAaveAdapter
    function borrow(
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        address recipient
    ) external override nonReentrant {
        _borrow(msg.sender, marketId, reserveId, amount, recipient);
    }

    /// @inheritdoc IAaveAdapter
    function loop(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        ILoopExecutor.Step[] calldata steps,
        ILoopExecutor.Limits calldata limits
    ) external override nonReentrant returns (ILoopExecutor.Totals memory totals) {
        address executor = _authorizeLoop(positionKey, expectedHook, expectedMarket, reserveId, LOOP_CALL);
        totals = ILoopExecutor(executor).loop(msg.sender, positionKey, expectedMarket, reserveId, steps, limits);
        LOOP_AUTHORIZATION.asBytes32().tstore(bytes32(0));
    }

    /// @inheritdoc IAaveAdapter
    function deleverage(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata params
    ) external override nonReentrant returns (ILoopExecutor.UnwindTotals memory totals) {
        return _unwind(positionKey, expectedHook, expectedMarket, reserveId, params, false);
    }

    /// @inheritdoc IAaveAdapter
    function close(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata params
    ) external override nonReentrant returns (ILoopExecutor.UnwindTotals memory totals) {
        return _unwind(positionKey, expectedHook, expectedMarket, reserveId, params, true);
    }

    function _unwind(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata params,
        bool closing
    ) private returns (ILoopExecutor.UnwindTotals memory totals) {
        address executor = _authorizeLoop(
            positionKey, expectedHook, expectedMarket, reserveId, closing ? CLOSE_CALL : DELEVERAGE_CALL
        );
        totals = ILoopExecutor(executor).unwind(msg.sender, positionKey, expectedMarket, reserveId, params, closing);
        LOOP_AUTHORIZATION.asBytes32().tstore(bytes32(0));
    }

    /// @dev Opens the transient authorization of a loop (`LOOP_CALL`, active market only), a deleverage or a close for the
    /// executor the pool's approved hook names, the caller, the position and the reserve; returns that executor.
    function _authorizeLoop(
        bytes32 positionKey,
        address expectedHook,
        uint256 expectedMarket,
        uint256 reserveId,
        uint8 kind
    ) private returns (address executor) {
        (, uint256 marketId) = _ownedPosition(positionKey);
        if (marketId != expectedMarket) revert UnexpectedLoopMarket(expectedMarket, marketId);
        IRiskModule.Market memory market = IRiskModule(RISK_MODULE).getMarket(marketId);
        if (kind == LOOP_CALL && !market.active) revert MarketNotActive(marketId);
        address hook = IUniswapV4Integration(LP_VAULT).poolKey(market.pool).hooks;
        if (hook == address(0) || hook != expectedHook || !IUniswapV4Integration(LP_VAULT).isApprovedHook(hook)) {
            revert NotApprovedLoopHook(market.pool, expectedHook);
        }
        executor = ILoopHook(hook).EXECUTOR();
        // The executor must be the one built for this adapter and this hook.
        if (ILoopExecutor(executor).ADAPTER() != address(this) || ILoopExecutor(executor).HOOK() != hook) {
            revert NotApprovedLoopHook(market.pool, expectedHook);
        }
        LOOP_AUTHORIZATION.asBytes32().tstore(_loopAuthorization(executor, msg.sender, positionKey, reserveId, kind));
    }

    /// @inheritdoc IAaveAdapter
    function borrowForLoop(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        uint256 amount
    ) external override returns (uint256 drawn) {
        if (_openKind(wallet, positionKey, reserveId) != LOOP_CALL) revert NoLoopAuthorization(msg.sender);
        (, uint256 marketId) = _ownedPositionFor(wallet, positionKey);
        return _borrow(wallet, marketId, reserveId, amount, msg.sender);
    }

    /// @inheritdoc IAaveAdapter
    function addForLoop(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        uint256 amount0,
        uint256 amount1
    ) external override returns (uint128 liquidity) {
        if (_openKind(wallet, positionKey, reserveId) != LOOP_CALL) revert NoLoopAuthorization(msg.sender);
        uint256[4] memory amounts = [amount0, amount1, uint256(0), uint256(0)];
        // The liquidity is what the hook checks; the credit is supplied here and the amounts are measured by the hook.
        // forge-lint: disable-next-line(unused-return)
        (liquidity,,,) = _addLiquidity(wallet, msg.sender, positionKey, amounts);
    }

    /// @inheritdoc IAaveAdapter
    function repayForLoop(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        uint256 amount
    ) external override returns (uint256 repaid) {
        if (_openKind(wallet, positionKey, reserveId) == 0) revert NoLoopAuthorization(msg.sender);
        (, uint256 marketId) = _ownedPositionFor(wallet, positionKey);
        return _repay(marketId, reserveId, amount, wallet);
    }

    /// @inheritdoc IAaveAdapter
    function withdrawForLoop(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        uint128 liquidity,
        uint256 amount0Min,
        uint256 amount1Min
    ) external override returns (uint256 burned) {
        uint8 kind = _openKind(wallet, positionKey, reserveId);
        // Only a close releases the NFT; a deleverage or a close removes part of it.
        if (liquidity == 0 ? kind != CLOSE_CALL : kind != DELEVERAGE_CALL && kind != CLOSE_CALL) {
            revert NoLoopAuthorization(msg.sender);
        }
        (address account, uint256 marketId) = _ownedPositionFor(wallet, positionKey);
        address recipient = liquidity == 0 ? wallet : msg.sender;
        return
            _withdraw(wallet, account, marketId, positionKey, [uint256(liquidity), amount0Min, amount1Min], recipient);
    }

    function _borrow(
        address wallet,
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        address recipient
    ) private returns (uint256 drawn) {
        if (amount == 0) revert InvalidAmount();
        if (recipient == address(0) || recipient == address(this)) revert InvalidAddress(recipient);
        address account = _existing(wallet, marketId);
        address spoke = IRiskModule(RISK_MODULE).getMarket(marketId).spoke;
        IRiskModule(RISK_MODULE).checkBorrow(spoke, reserveId);
        IRiskModule(RISK_MODULE).checkCollateralConfig(marketId);
        // The drawn amount is what is forwarded; the drawn shares are Aave's own accounting.
        // forge-lint: disable-next-line(unused-return)
        (, drawn) = IAaveV4Spoke(spoke).borrow(reserveId, amount, account);
        IERC20(IAaveV4Spoke(spoke).getReserve(reserveId).underlying).safeTransfer(recipient, drawn);
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Borrowed(wallet, marketId, reserveId, drawn, recipient);
    }

    /// @inheritdoc IAaveAdapter
    function repay(
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        address wallet
    ) external override nonReentrant returns (uint256 repaid) {
        return _repay(marketId, reserveId, amount, wallet);
    }

    function _repay(
        uint256 marketId,
        uint256 reserveId,
        uint256 amount,
        address wallet
    ) private returns (uint256 repaid) {
        if (amount == 0) revert InvalidAmount();
        address account = _existing(wallet, marketId);
        IAaveV4Spoke spoke = IAaveV4Spoke(IRiskModule(RISK_MODULE).getMarket(marketId).spoke);
        uint256 debt = spoke.getUserTotalDebt(reserveId, account);
        if (debt == 0) revert NoDebt(account, reserveId);
        if (amount > debt) amount = debt;
        IERC20 asset = IERC20(spoke.getReserve(reserveId).underlying);
        asset.safeTransferFrom(msg.sender, address(this), amount);
        asset.forceApprove(address(spoke), amount);
        // The repaid amount settles the refund; the repaid shares are Aave's own accounting.
        // forge-lint: disable-next-line(unused-return)
        (, repaid) = spoke.repay(reserveId, amount, account);
        asset.forceApprove(address(spoke), 0);
        if (repaid < amount) asset.safeTransfer(msg.sender, amount - repaid);
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Repaid(wallet, marketId, reserveId, repaid, msg.sender);
    }

    /// @inheritdoc IAaveAdapter
    function syncSupply(
        address wallet,
        uint256 marketId
    ) external override nonReentrant returns (uint256 minted) {
        address account = _existing(wallet, marketId);
        IRiskModule.Market memory m = IRiskModule(RISK_MODULE).getMarket(marketId);
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        if (spoke.getReserveConfig(m.reserveId).receiveSharesEnabled) revert ReceiveSharesEnabled(marketId);
        ILiquidationModule liquidations = _liquidations(m.vaultToken);
        uint256 entitlement = liquidations.remintEntitlement(account, marketId);
        if (entitlement == 0) return 0;
        uint256 credit = ILPVault(LP_VAULT).accountCredit(account, marketId);
        uint256 supplied = spoke.getUserSuppliedAssets(m.reserveId, account);
        if (credit <= supplied) return 0;
        uint256 total = IERC20(m.vaultToken).totalSupply();
        uint256 backed = ILPVault(LP_VAULT).getMarket(marketId).totalCredit;
        uint256 room = backed > total ? backed - total : 0;
        minted = credit - supplied;
        if (minted > entitlement) minted = entitlement;
        if (minted > room) minted = room;
        if (minted == 0) return 0;
        liquidations.consumeRemintEntitlement(account, marketId, minted);
        _supply(m, account, minted);
        // forge-lint: disable-next-line(reentrancy-events)
        emit SupplySynced(wallet, marketId, minted);
    }

    // ─── Views ───

    /// @inheritdoc IAaveAdapter
    function accountOf(
        address wallet,
        uint256 marketId
    ) external view override returns (address) {
        return _accounts[wallet][marketId];
    }

    /// @inheritdoc IAaveAdapter
    function predictAccount(
        address wallet,
        uint256 marketId
    ) external view override returns (address) {
        address deployed = _accounts[wallet][marketId];
        if (deployed != address(0)) return deployed;
        bytes32 codeHash =
            keccak256(_creationCode(IRiskModule(RISK_MODULE).getMarket(marketId).spoke, wallet, marketId));
        bytes32 h = keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(wallet, marketId), codeHash));
        return address(uint160(uint256(h)));
    }

    // ─── Internals ───

    /// @dev The wallet's account in the market, deployed on first use.
    function _accountFor(
        address wallet,
        uint256 marketId,
        address spoke
    ) internal returns (address account, bool created) {
        account = _accounts[wallet][marketId];
        if (account != address(0)) return (account, false);
        account = address(new AccountProxy{salt: _salt(wallet, marketId)}(spoke, wallet, marketId));
        _accounts[wallet][marketId] = account;
        // nonReentrant holds the lock across the calls before this event, so no reentrant call can reorder or forge it.
        // forge-lint: disable-next-line(reentrancy-events)
        emit AccountCreated(wallet, marketId, account);
        return (account, true);
    }

    /// @dev The wallet's deployed account; reverts `NoAccount` when none.
    function _existing(
        address wallet,
        uint256 marketId
    ) internal view returns (address account) {
        account = _accounts[wallet][marketId];
        if (account == address(0)) revert NoAccount(wallet, marketId);
    }

    /// @dev The caller's account and market of a pledged position; reverts `NotPositionOwner` otherwise.
    function _ownedPosition(
        bytes32 positionKey
    ) internal view returns (address account, uint256 marketId) {
        return _ownedPositionFor(msg.sender, positionKey);
    }

    function _ownedPositionFor(
        address wallet,
        bytes32 positionKey
    ) private view returns (address account, uint256 marketId) {
        ILPVault.Position memory p = ILPVault(LP_VAULT).getPosition(positionKey);
        account = p.account;
        marketId = p.marketId;
        if (account == address(0) || _accounts[wallet][marketId] != account) {
            revert NotPositionOwner(positionKey, wallet);
        }
    }

    /// @dev The kind of the wallet's open call for this position and reserve whose executor is the caller; 0 when none.
    function _openKind(
        address wallet,
        bytes32 positionKey,
        uint256 reserveId
    ) private view returns (uint8) {
        bytes32 open = LOOP_AUTHORIZATION.asBytes32().tload();
        for (uint8 kind = LOOP_CALL; kind <= CLOSE_CALL; ++kind) {
            if (open == _loopAuthorization(msg.sender, wallet, positionKey, reserveId, kind)) return kind;
        }
        return 0;
    }

    function _loopAuthorization(
        address executor,
        address wallet,
        bytes32 positionKey,
        uint256 reserveId,
        uint8 kind
    ) private pure returns (bytes32) {
        return keccak256(abi.encode(executor, wallet, positionKey, reserveId, kind));
    }

    /// @dev Who may withdraw `liquidity` of the position: its wallet, or the operator of the open allowance for a part
    /// within what is left of it (the rest is lowered). Returns the wallet, its account and the market.
    function _withdrawer(
        bytes32 positionKey,
        uint128 liquidity
    ) internal returns (address wallet, address account, uint256 marketId) {
        if (msg.sender != ALLOWED_OPERATOR.asAddress().tload()) {
            (account, marketId) = _ownedPosition(positionKey);
            return (msg.sender, account, marketId);
        }
        ILPVault.Position memory p = ILPVault(LP_VAULT).getPosition(positionKey);
        uint256 left = ALLOWED_LIQUIDITY.asUint256().tload();
        if (
            positionKey != ALLOWED_POSITION.asBytes32().tload() || liquidity == 0 || liquidity > left
                || liquidity >= p.liquidity
        ) revert WithdrawNotAllowed(positionKey, liquidity);
        ALLOWED_LIQUIDITY.asUint256().tstore(left - liquidity);
        return (ALLOWED_WALLET.asAddress().tload(), p.account, p.marketId);
    }

    /// @dev Opens (or, with zeros, closes) the withdrawal allowance.
    function _setAllowance(
        address wallet,
        address operator,
        bytes32 positionKey,
        uint256 maxLiquidity
    ) internal {
        ALLOWED_WALLET.asAddress().tstore(wallet);
        ALLOWED_OPERATOR.asAddress().tstore(operator);
        ALLOWED_POSITION.asBytes32().tstore(positionKey);
        ALLOWED_LIQUIDITY.asUint256().tstore(maxLiquidity);
    }

    /// @dev Mints `credit` vault tokens to this adapter and supplies them to Aave for `account`.
    function _supply(
        IRiskModule.Market memory m,
        address account,
        uint256 credit
    ) internal {
        if (credit == 0) return;
        IVaultToken token = IVaultToken(m.vaultToken);
        if (!token.isValidProxy(address(this))) token.addValidProxy(address(this));
        token.mint(address(this), credit);
        IERC20(address(token)).forceApprove(m.spoke, credit);
        // The whole credit is supplied; the returned shares and amount equal it for a vault token.
        // forge-lint: disable-next-line(unused-return)
        IAaveV4Spoke(m.spoke).supply(m.reserveId, credit, account);
    }

    /// @dev Withdraws the account's supply above its remaining credit in the market and burns it, so supply never
    /// exceeds credit. Aave checks the health factor on the withdraw. A supply already at or below the remaining
    /// credit is left alone: the remaining NFTs still back every supplied token.
    function _trimSupply(
        IRiskModule.Market memory m,
        address account,
        uint256 marketId
    ) internal returns (uint256 burned) {
        uint256 remaining = ILPVault(LP_VAULT).accountCredit(account, marketId);
        uint256 supplied = IAaveV4Spoke(m.spoke).getUserSuppliedAssets(m.reserveId, account);
        if (supplied <= remaining) return 0;
        // The withdrawn amount is what is burned; the withdrawn shares are Aave's own accounting.
        // forge-lint: disable-next-line(unused-return)
        (, burned) = IAaveV4Spoke(m.spoke).withdraw(m.reserveId, supplied - remaining, account);
        IVaultToken(m.vaultToken).burn(address(this), burned);
    }

    function _liquidations(
        address vaultToken
    ) internal view returns (ILiquidationModule) {
        return ILiquidationModule(IVaultToken(vaultToken).liquidationModule());
    }

    /// @dev The CREATE2 salt of a wallet's account in a market.
    function _salt(
        address wallet,
        uint256 marketId
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(wallet, marketId));
    }

    /// @dev The account's creation code with its constructor arguments.
    function _creationCode(
        address spoke,
        address wallet,
        uint256 marketId
    ) internal pure returns (bytes memory) {
        return bytes.concat(type(AccountProxy).creationCode, abi.encode(spoke, wallet, marketId));
    }
}
