// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaRoles} from "../../../src/AvanaRoles.sol";
import {IAvanaRouter} from "../../../src/interfaces/IAvanaRouter.sol";
import {ILPVault} from "../../../src/interfaces/ILPVault.sol";
import {ILoopHook} from "../../../src/interfaces/ILoopHook.sol";
import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../../../src/interfaces/IUniswapV4Integration.sol";
import {IVaultToken} from "../../../src/interfaces/IVaultToken.sol";

/// @title AvanaAccess
/// @notice Avana's AccessManager roles, their labels, the execution delay of each role and the map of every restricted
/// core function to its role.
/// @dev Shared by the deploy scripts and the tests. The tighten role carries 12 hours and the governance role 4 to 5
/// days. The DAO (the Aave governance executor), the manager's admin, is the guardian of every role and can cancel any
/// scheduled operation.
/// Contract-to-contract calls take core roles of their own, one set per integration (`coreRole`), so the adapter of
/// one LPVault cannot call another LPVault: `100 · integrationId + kind`, each held by one contract with no delay.
library AvanaAccess {
    /// @notice Core role kinds (`coreRole`): the RiskModule on `LPVault.listMarket`.
    uint64 internal constant CORE_RISK_MODULE = 1;
    /// @notice The AaveAdapter on the LPVault's user flows and on each vault token's `mint` and `addValidProxy`.
    uint64 internal constant CORE_ADAPTER = 2;
    /// @notice The LiquidationModule on `LPVault.unwind`.
    uint64 internal constant CORE_LIQUIDATION = 3;
    /// @notice `VaultToken.burn`, held by both the AaveAdapter (withdrawals) and the LiquidationModule (seized units).
    uint64 internal constant CORE_BURN = 4;

    /// @notice Highest integration id a core role can carry.
    uint32 internal constant MAX_INTEGRATION_ID = 99;

    /// @notice Execution delay of the tighten role for the governance Safe: 12 hours.
    uint32 internal constant TIGHTEN_DELAY = 12 hours;

    /// @notice Lowest governance delay: 4 days.
    uint32 internal constant GOVERNANCE_DELAY_MIN = 4 days;

    /// @notice Highest governance delay: 5 days.
    uint32 internal constant GOVERNANCE_DELAY_MAX = 5 days;

    /// @notice Ethereum Sepolia's chain id: its governance delay is the configured one as it is.
    uint256 internal constant SEPOLIA_CHAIN_ID = 11_155_111;

    /// @notice The local chain's id: its governance delay is the configured one as it is.
    uint256 internal constant LOCAL_CHAIN_ID = 31_337;

    /// @notice The governance delay on this chain: `governanceDelay(normalDelay, block.chainid)`.
    function governanceDelay(
        uint256 normalDelay
    ) internal view returns (uint32) {
        return governanceDelay(normalDelay, block.chainid);
    }

    /// @notice The governance delay on `chainId`. On Ethereum Sepolia and the local chain: `normalDelay` (the config's
    /// `timelockNormalDelay`) as it is, up to 5 days, so a test network's governance steps take seconds. On every other
    /// chain, Ethereum and Base mainnet among them: `normalDelay` when it lies between 4 and 5 days, else 4 days. Above
    /// 5 days it is 4 days on every chain.
    function governanceDelay(
        uint256 normalDelay,
        uint256 chainId
    ) internal pure returns (uint32) {
        bool asConfigured = chainId == SEPOLIA_CHAIN_ID || chainId == LOCAL_CHAIN_ID;
        if (normalDelay > GOVERNANCE_DELAY_MAX || (!asConfigured && normalDelay < GOVERNANCE_DELAY_MIN)) {
            return GOVERNANCE_DELAY_MIN;
        }
        // Bounded by `GOVERNANCE_DELAY_MAX`.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(normalDelay);
    }

    /// @notice The execution delay a role carries for the governance Safe on this chain.
    function roleDelay(
        uint64 role,
        uint256 normalDelay
    ) internal view returns (uint32) {
        if (role == AvanaRoles.TIGHTEN_ROLE) return TIGHTEN_DELAY;
        if (role == AvanaRoles.GOVERNANCE_ROLE) return governanceDelay(normalDelay);
        revert("AvanaAccess: unknown role");
    }

    /// @notice The label of a role.
    function roleLabel(
        uint64 role
    ) internal pure returns (string memory) {
        if (role == AvanaRoles.TIGHTEN_ROLE) return AvanaRoles.TIGHTEN_LABEL;
        if (role == AvanaRoles.GOVERNANCE_ROLE) return AvanaRoles.GOVERNANCE_LABEL;
        revert("AvanaAccess: unknown role");
    }

    /// @notice The core role of `kind` for integration `integrationId`: `100 · integrationId + kind`.
    function coreRole(
        uint32 integrationId,
        uint64 kind
    ) internal pure returns (uint64) {
        require(integrationId != 0 && integrationId <= MAX_INTEGRATION_ID, "AvanaAccess: integration id 1-99");
        require(kind >= CORE_RISK_MODULE && kind <= CORE_BURN, "AvanaAccess: unknown core role");
        return 100 * uint64(integrationId) + kind;
    }

    /// @notice The label of a core role, for example `AVANA_I1_ADAPTER_ROLE`.
    function coreRoleLabel(
        uint32 integrationId,
        uint64 kind
    ) internal pure returns (string memory) {
        string memory k = kind == CORE_RISK_MODULE
            ? "RISK_MODULE"
            : kind == CORE_ADAPTER ? "ADAPTER" : kind == CORE_LIQUIDATION ? "LIQUIDATION" : "BURN";
        return string.concat("AVANA_I", _uintToString(integrationId), "_", k, "_ROLE");
    }

    /// @notice `LPVault.listMarket`: the RiskModule.
    function lpVaultRiskSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = ILPVault.listMarket.selector;
    }

    /// @notice The LPVault's user flows: the AaveAdapter.
    function lpVaultAdapterSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](5);
        s[0] = ILPVault.pledge.selector;
        s[1] = ILPVault.addLiquidity.selector;
        s[2] = ILPVault.removeLiquidity.selector;
        s[3] = ILPVault.release.selector;
        s[4] = ILPVault.collectFees.selector;
    }

    /// @notice `LPVault.unwind`: the LiquidationModule.
    function lpVaultLiquidationSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = ILPVault.unwind.selector;
    }

    /// @notice A vault token's `mint` and `addValidProxy`: the AaveAdapter.
    function vaultTokenAdapterSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](2);
        s[0] = IVaultToken.mint.selector;
        s[1] = IVaultToken.addValidProxy.selector;
    }

    /// @notice A vault token's `burn`: the burn role.
    function vaultTokenBurnSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = IVaultToken.burn.selector;
    }

    /// @notice RiskModule setters that only make the protocol safer: removals. The tighten role (12 hours).
    function riskModuleTightenSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](2);
        s[0] = IRiskModule.removeDebtReserve.selector;
        s[1] = IRiskModule.removeKeeper.selector;
    }

    /// @notice Every other RiskModule setter, listing and registration. The governance role (4 to 5 days).
    function riskModuleGovernanceSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](9);
        s[0] = IRiskModule.registerSpoke.selector;
        s[1] = IRiskModule.setSpokeWidth.selector;
        s[2] = IRiskModule.listPool.selector;
        s[3] = IRiskModule.activateMarket.selector;
        s[4] = IRiskModule.setDebtReserve.selector;
        s[5] = IRiskModule.setFee.selector;
        s[6] = IRiskModule.addKeeper.selector;
        s[7] = IRiskModule.setLiquidationFeeRecipient.selector;
        s[8] = IRiskModule.setDeficitSettler.selector;
    }

    /// @notice The Uniswap v4 LPVault's approved-hook list and hooked-pool registration. The governance role (4 to 5
    /// days).
    function uniswapV4GovernanceSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](2);
        s[0] = IUniswapV4Integration.setHookApproval.selector;
        s[1] = IUniswapV4Integration.registerHookedPool.selector;
    }

    /// @notice The Uniswap v4 LPVault's revoke-only hook removal: the tighten role (12 hours for the Safe, at once for the
    /// risk steward).
    function uniswapV4TightenSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = IUniswapV4Integration.revokeHook.selector;
    }

    /// @notice The LoopHook's fee setters (StablePair and VolatilePair) and its routed-debt-asset approval. The
    /// governance role (4 to 5 days).
    function loopHookGovernanceSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](3);
        s[0] = ILoopHook.setStableFeeConfig.selector;
        s[1] = ILoopHook.setVolatileFeeConfig.selector;
        s[2] = ILoopHook.setRoutedDebtAssetApproval.selector;
    }

    /// @notice The LoopHook's revoke-only `revokeRoutedDebtAsset`: the tighten role (12 hours for the Safe, at once for
    /// the risk steward).
    function loopHookTightenSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = ILoopHook.revokeRoutedDebtAsset.selector;
    }

    /// @notice A router's `setTarget` (both routers). The governance role (4 to 5 days).
    function routerGovernanceSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = IAvanaRouter.setTarget.selector;
    }

    /// @notice A router's revoke-only `removeTarget` (both routers): the tighten role (12 hours for the Safe, at once for
    /// the risk steward).
    function routerTightenSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](1);
        s[0] = IAvanaRouter.removeTarget.selector;
    }

    function _uintToString(
        uint256 v
    ) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 x = v; x != 0; x /= 10) {
            ++len;
        }
        bytes memory b = new bytes(len);
        for (; v != 0; v /= 10) {
            // A decimal digit.
            // forge-lint: disable-next-line(unsafe-typecast)
            b[--len] = bytes1(uint8(48 + v % 10));
        }
        return string(b);
    }

    /// @notice The roles Avana adds to the manager, in id order.
    function roles() internal pure returns (uint64[] memory ids) {
        ids = new uint64[](2);
        ids[0] = AvanaRoles.TIGHTEN_ROLE;
        ids[1] = AvanaRoles.GOVERNANCE_ROLE;
    }
}
