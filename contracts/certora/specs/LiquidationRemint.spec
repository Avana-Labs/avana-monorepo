/*
 * The re-mint entitlement of the LiquidationModule (src/LiquidationModule.sol: `remintEntitlement`,
 * `consumeRemintEntitlement`, `settleWithdrawal`, design/liquidation.md), through LiquidationModuleHarness. A
 * liquidation burns the units Aave seized and unwinds at most that much credit; the difference is credit the account
 * still holds without vault-token supply, which `AaveAdapter.syncSupply` may mint again. These rules cover the two
 * entry points the adapter calls outside a liquidation:
 *
 *   consumeSpendsExactly              a consumption lowers the account's entitlement in the market by exactly the
 *                                     amount, only for the account's own adapter and market, and touches no other
 *                                     account or market
 *   consumeRevertsAboveEntitlement    a consumption above the entitlement reverts (no supply sync mints more than
 *                                     the entitlement)
 *   withdrawalNeverCreatesEntitlement a withdrawal's settlement never raises an entitlement (only a liquidation
 *                                     creates one), spends it first when credit left without a matching burn, leaves
 *                                     it within the credit the account still has, only for the account's own adapter
 *                                     and market, and touches no other account or market
 *
 * Not covered here: the entitlement a liquidation creates (`_settleRemintEntitlement` with `liquidation` true), and the
 * market-wide check that the entitlements fit in the credit without supply (`UnbackedRemintEntitlements`), whose sum
 * `_reservedRemints` is private. Both are checked by test/invariant/LiquidationModule.invariant.t.sol
 * (invariant_entitlementsWithinUnsuppliedCredit, invariant_noBackingReverts) and
 * test/unit/LiquidationModule.Entitlements.unit.t.sol.
 *
 * Summaries: an account is an AccountProxy, whose adapter and market are ghosts per account; the LPVault's
 * `accountCredit` is a ghost per account and market; a vault token's `totalSupply` is a ghost per token. The RiskModule
 * and LPVault `getMarket` reads are the storage mocks of the conf.
 */

using LiquidationRiskModuleMock as riskMock;
using LiquidationLPVaultMock as lpMock;

methods {
    function remintEntitlement(address, uint256) external returns (uint256) envfree;
    function consumeRemintEntitlement(address, uint256, uint256) external;
    function settleWithdrawal(address, uint256, uint256, uint256) external;

    // AccountProxy
    function _.ADAPTER() external => adapterOfAccount(calledContract) expect address;
    function _.MARKET_ID() external => marketOfAccount(calledContract) expect uint256;
    // LPVault
    function _.accountCredit(address account, uint256 marketId) external => creditOfAccount(account, marketId) expect uint256;
    // Vault token
    function _.totalSupply() external => supplyOfToken(calledContract) expect uint256;
}

persistent ghost mapping(address => address) accountAdapter;
persistent ghost mapping(address => uint256) accountMarket;
persistent ghost mapping(address => mapping(uint256 => uint256)) accountCreditGhost;
persistent ghost mapping(address => uint256) tokenSupply;

function adapterOfAccount(address account) returns address {
    return accountAdapter[account];
}

function marketOfAccount(address account) returns uint256 {
    return accountMarket[account];
}

function creditOfAccount(address account, uint256 marketId) returns uint256 {
    return accountCreditGhost[account][marketId];
}

function supplyOfToken(address token) returns uint256 {
    return tokenSupply[token];
}

rule consumeSpendsExactly(address account, uint256 marketId, uint256 amount, address other, uint256 otherMarket) {
    env e;
    mathint before = remintEntitlement(account, marketId);
    mathint otherBefore = remintEntitlement(other, otherMarket);

    consumeRemintEntitlement(e, account, marketId, amount);

    assert e.msg.sender == accountAdapter[account] && accountMarket[account] == marketId,
        "an entitlement was consumed by another caller than the account's adapter, or for another market";
    assert to_mathint(remintEntitlement(account, marketId)) == before - amount,
        "a consumption moved the entitlement by another amount";
    assert (other != account || otherMarket != marketId) => to_mathint(remintEntitlement(other, otherMarket)) == otherBefore,
        "a consumption moved another entitlement";
}

rule consumeRevertsAboveEntitlement(address account, uint256 marketId, uint256 amount) {
    env e;
    mathint before = remintEntitlement(account, marketId);

    consumeRemintEntitlement@withrevert(e, account, marketId, amount);

    assert to_mathint(amount) > before => lastReverted, "more than the entitlement was consumed";
}

rule withdrawalNeverCreatesEntitlement(
    address account,
    uint256 marketId,
    uint256 creditRemoved,
    uint256 burned,
    address other,
    uint256 otherMarket
) {
    env e;
    mathint before = remintEntitlement(account, marketId);
    mathint otherBefore = remintEntitlement(other, otherMarket);

    settleWithdrawal(e, account, marketId, creditRemoved, burned);

    mathint afterCall = remintEntitlement(account, marketId);
    mathint shortfall = creditRemoved - burned;
    assert e.msg.sender == accountAdapter[account] && accountMarket[account] == marketId,
        "a withdrawal was settled by another caller than the account's adapter, or for another market";
    assert afterCall <= before, "a withdrawal created an entitlement";
    assert shortfall > 0 => afterCall <= (before > shortfall ? before - shortfall : 0),
        "credit left without a burn and the entitlement was not spent first";
    assert afterCall != 0 => afterCall <= to_mathint(accountCreditGhost[account][marketId]),
        "an entitlement above the credit the account still has";
    assert (other != account || otherMarket != marketId) => to_mathint(remintEntitlement(other, otherMarket)) == otherBefore,
        "a withdrawal moved another entitlement";
}
