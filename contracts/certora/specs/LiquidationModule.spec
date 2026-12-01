/*
 * LiquidationModule (src/LiquidationModule.sol, arithmetic in
 * src/libraries/LiquidationMath.sol, design design/liquidation.md), through LiquidationModuleHarness
 * (test/utils/harness/LiquidationModuleHarness.sol), which is the module plus external LiquidationMath wrappers and the
 * borrowed-reserve list.
 *
 *   liquidateGoesThroughAaveLiquidationCall  a liquidation is one Aave liquidationCall on the market's reserve for the
 *                                            account, without receive-shares, that seized units; Aave's own check
 *                                            refuses it at health factor >= 1, so the module liquidates only below 1
 *   unwindCreditAtMostSeizedUnits            a partial unwind removes at most the units seized from a position, and at
 *                                            most its credit: the borrower loses no more credit than Aave took from
 *                                            the supply, so the liquidation's health gain is Aave's (repaid debt
 *                                            against seized collateral) and the unwind never undoes it
 *   feeIsShareOfBonus                        feeUnits = floor(floor(seized * (bonus - 1) / bonus) * share), and none
 *                                            without a bonus; at share 20% it is at most 20% of the bonus units
 *   liquidationFeeIsTwentyPercentOfBonus     in a liquidation with the RiskModule's share at 2,000 bps and a fee
 *                                            recipient, the fee units are that formula at Aave's bonus, or none when
 *                                            no fee token was paid
 *   feePartAtMostAmount                      the fee recipient's part of each unwound token is at most the amount
 *   remainderOnlyWhenEmptiedWithDeficit      the rest of the account's positions is unwound exactly when Aave emptied
 *                                            the account and left debt (another borrowed reserve, or debt not repaid)
 *   remainderGoesToFeeRecipientUnlessRefused the remainder of each token goes to the fee recipient, or to the receiver
 *                                            when there is no fee recipient or the token refused that transfer
 *   payoutIsEverythingUnwound                the payout split is the plan's unwound tokens; every unwound token, plan
 *                                            and remainder, goes to the receiver or the fee recipient; every seized
 *                                            unit is burned
 *   everyBorrowedReserveIsSettled            on the deficit path, each borrowed reserve with a settler and a Hub
 *                                            deficit gets a settlement call
 *   settlesOnlyOnDeficit                     no settlement call outside the deficit path
 *   noValueLeaks                             the module ends a liquidation holding exactly what it started with, for
 *                                            every token
 *
 * Summaries: tokens by Erc20Model (vault-token burn and supply included), except that any `transfer` may refuse (return
 * false and move nothing), as a token that refuses a recipient does; the Spoke's `liquidationCall` takes at most
 * `debtToCover` of the debt reserve's underlying from the module and credits it some seized vault-token units, and
 * records its arguments, and is refused (the path dropped) when the account's health factor is 1 or more, as Aave's
 * HealthFactorNotBelowThreshold does; `getUserAccountData` reports a ghost health factor and borrow count per account;
 * `getUserTotalDebt` (read before the call) and `getUserSuppliedAssets` (read after it) are ghosts per account;
 * `getReserveCount` and `getUserReserveStatus` are ghosts; `getLiquidationBonus` is a ghost; `getReserve` a ghost
 * underlying per reserve; the Hub's `getSpokeDeficitRay` a ghost per Hub, asset and Spoke; a settler's `settle` records
 * its call. The LPVault's position records are ghosts (market and credit per key): `positionsOf` returns any keys and
 * counts its calls, `getPosition` reads the record, and `unwind` reverts for zero credit or an empty record, removes at
 * most the record's credit and all of it when asked for at least that much (LPVault.unwind takes the whole liquidity
 * then), lowers the record, and pays some amounts of the market's two tokens to its recipient. The unwinds made after
 * the second `positionsOf` call are the remainder's, the others the plan's. Oracle reads, `positionInfo` and
 * `accountCredit` are NONDET. The RiskModule reads (`getMarket`, fee settings, debt reserves, settlers) and the LPVault
 * `getMarket` read are the storage mocks of the conf. OpenZeppelin `Math.mulDiv` is floor(x * y / den) (an assumption,
 * as in Aave's V4 library verification, checked by test/differential/MathSummaries.differential.t.sol): without it the
 * Prover's model of the 512-bit code returned wrong quotients, the false counterexamples of the 19-Nov run.
 *
 * `_plan` and `_candidates` build their arrays at the final length (no assembly length rewrite), so the Prover's
 * pointer analysis can resolve the calls in `liquidate` and the summaries above apply there.
 */

import "setup/Erc20Model.spec";

using LiquidationRiskModuleMock as riskMock;
using LiquidationLPVaultMock as lpMock;

methods {
    function liquidate(ILiquidationModule.LiquidationParams) external returns (ILiquidationModule.LiquidationResult);

    // Tokens
    function _.balanceOf(address a) external => erc20BalanceOf(calledContract, a) expect uint256;
    function _.totalSupply() external => erc20TotalSupply(calledContract) expect uint256;
    function _.transfer(address to, uint256 a) external with (env e) => refusableTransfer(calledContract, e.msg.sender, to, a) expect bool;
    function _.transferFrom(address from, address to, uint256 a) external with (env e) => erc20TransferFrom(calledContract, e.msg.sender, from, to, a) expect bool;
    function _.approve(address s, uint256 a) external with (env e) => erc20Approve(calledContract, e.msg.sender, s, a) expect bool;
    function _.burn(address from, uint256 a) external => vaultTokenBurn(calledContract, from, a) expect void;
    function _.decimals() external => NONDET;
    // Spoke
    function _.liquidationCall(uint256 c, uint256 d, address user, uint256 debtToCover, bool rs) external with (env e) => aaveLiquidation(calledContract, e.msg.sender, c, d, user, debtToCover, rs) expect void;
    function _.getLiquidationBonus(uint256, address, uint256) external => liquidationBonus expect uint256;
    function _.getReserve(uint256 id) external => spokeReserve(id) expect (IAaveV4Spoke.Reserve);
    function _.getUserAccountData(address user) external => accountData(user) expect (IAaveV4Spoke.UserAccountData);
    function _.getUserTotalDebt(uint256, address user) external => totalDebt(user) expect uint256;
    function _.getUserSuppliedAssets(uint256, address user) external => suppliedAssets(user) expect uint256;
    function _.getReserveCount() external => spokeReserveCount expect uint256;
    function _.getUserReserveStatus(uint256 id, address user) external => reserveStatus(id, user) expect (bool, bool);
    // Hub and deficit settler
    function _.getSpokeDeficitRay(uint256 assetId, address spoke) external => deficitRay(calledContract, assetId, spoke) expect uint256;
    function _.settle(address hub, uint256 assetId, address spoke) external => settleModel(hub, assetId, spoke) expect void;
    // LPVault
    function _.unwind(bytes32 key, uint128 credit, uint256, uint256, address recipient) external => vaultUnwind(key, credit, recipient) expect (uint128, uint128, uint256, uint256);
    function _.positionsOf(address) external => positionKeys() expect (bytes32[]);
    function _.getPosition(bytes32 key) external => positionRecord(key) expect (ILPVault.Position);
    function _.positionInfo(bytes32) external => NONDET;
    function _.accountCredit(address, uint256) external => NONDET;
    // LPOracle
    function _.getPrices() external => NONDET;
    function _.tokens() external => NONDET;
    function _.getUnitAmounts() external => NONDET;
    function _.unitDecimals() external => NONDET;

    // Proven against the library bytecode in LPOracleSummaries.spec (ozMulDivIsFloor).
    function Math.mulDiv(uint256 x, uint256 y, uint256 den) internal returns (uint256) => mulDivFloor(x, y, den);
}

definition BPS() returns mathint = 10000;

// floor(x * y / den); the library reverts when den is 0 or the quotient is not a word, so those paths are dropped.
function mulDivFloor(uint256 x, uint256 y, uint256 den) returns uint256 {
    require den > 0;
    mathint q = (x * y) / den;
    require q <= max_uint256;
    return require_uint256(q);
}

// ---------------------------------------------------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------------------------------------------------

persistent ghost uint256 liquidationBonus;
persistent ghost mapping(uint256 => address) reserveUnderlying;
// The market of the liquidation under check; the unwind and seizure models pay that market's tokens.
persistent ghost uint256 liqMarket;
// Each account's health factor and borrow count on the Spoke, as getUserAccountData reports them.
persistent ghost mapping(address => uint256) healthFactorOf;
persistent ghost mapping(address => uint256) borrowCountOf;
// The account's total debt in the debt reserve before the call, and its supplied assets in the market's reserve after.
persistent ghost mapping(address => uint256) totalDebtOf;
persistent ghost mapping(address => uint256) suppliedOf;
// The Spoke's reserve count and each account's borrowing flag per reserve.
persistent ghost uint256 spokeReserveCount;
persistent ghost mapping(uint256 => mapping(address => bool)) borrowingOf;
// Each Hub's deficit per asset and Spoke, and the settlement calls per Hub and asset.
persistent ghost mapping(address => mapping(uint256 => mapping(address => uint256))) deficitRayOf;
persistent ghost mapping(address => mapping(uint256 => mathint)) settleCount;
persistent ghost mathint settleCalls;
// The LPVault's position records: market and credit per key.
persistent ghost mapping(bytes32 => uint96) recordMarket;
persistent ghost mapping(bytes32 => uint128) recordCredit;
persistent ghost mathint positionsOfCalls;
// Whether a transfer of token t to `to` was attempted in the liquidation, and whether the first one was refused.
persistent ghost mapping(address => mapping(address => bool)) transferAttempted;
persistent ghost mapping(address => mapping(address => bool)) firstTransferRefused;

persistent ghost mathint liqCalls;
persistent ghost address liqUser;
persistent ghost uint256 liqCollateralReserve;
persistent ghost bool liqReceiveShares;
// Token amounts unwound by the plan and by the remainder.
persistent ghost mathint plan0;
persistent ghost mathint plan1;
persistent ghost mathint rem0;
persistent ghost mathint rem1;

function spokeReserve(uint256 id) returns IAaveV4Spoke.Reserve {
    IAaveV4Spoke.Reserve r;
    require r.underlying == reserveUnderlying[id];
    return r;
}

function accountData(address user) returns IAaveV4Spoke.UserAccountData {
    IAaveV4Spoke.UserAccountData a;
    require a.healthFactor == healthFactorOf[user] && a.borrowCount == borrowCountOf[user];
    return a;
}

function totalDebt(address user) returns uint256 {
    return totalDebtOf[user];
}

function suppliedAssets(address user) returns uint256 {
    return suppliedOf[user];
}

function reserveStatus(uint256 id, address user) returns (bool, bool) {
    bool supplying;
    return (supplying, borrowingOf[id][user]);
}

function deficitRay(address hub, uint256 assetId, address spoke) returns uint256 {
    return deficitRayOf[hub][assetId][spoke];
}

function settleModel(address hub, uint256 assetId, address spoke) {
    settleCount[hub][assetId] = settleCount[hub][assetId] + 1;
    settleCalls = settleCalls + 1;
}

// Any transfer may be refused: it returns false and moves nothing. A safeTransfer then reverts, a `_trySend` reports it.
function refusableTransfer(address t, address from, address to, uint256 a) returns bool {
    bool refuse;
    if (!transferAttempted[t][to]) {
        transferAttempted[t][to] = true;
        firstTransferRefused[t][to] = refuse;
    }
    if (refuse) {
        return false;
    }
    return erc20Transfer(t, from, to, a);
}

function aaveLiquidation(address spoke, address caller, uint256 c, uint256 d, address user, uint256 debtToCover, bool rs) {
    // Aave's liquidationCall reverts with HealthFactorNotBelowThreshold for an account at or above a health factor of 1.
    require healthFactorOf[user] < 10^18;
    liqCalls = liqCalls + 1;
    liqUser = user;
    liqCollateralReserve = c;
    liqReceiveShares = rs;
    uint256 repaid;
    require repaid <= debtToCover;
    erc20Move(reserveUnderlying[d], caller, spoke, repaid);
    uint256 seized;
    erc20Credit(riskMock._markets[liqMarket].vaultToken, caller, seized);
}

function positionKeys() returns bytes32[] {
    bytes32[] keys;
    positionsOfCalls = positionsOfCalls + 1;
    return keys;
}

function positionRecord(bytes32 key) returns ILPVault.Position {
    ILPVault.Position pos;
    require pos.marketId == recordMarket[key] && pos.credit == recordCredit[key];
    return pos;
}

function vaultUnwind(bytes32 key, uint128 credit, address recipient) returns (uint128, uint128, uint256, uint256) {
    // LPVault.unwind reverts InvalidAmount for zero credit or an emptied record.
    require credit > 0 && recordCredit[key] > 0;
    uint128 liquidity;
    uint128 removed;
    uint256 a0;
    uint256 a1;
    // At most the record's credit; all of it when asked for at least that much (the whole liquidity is removed).
    require removed <= recordCredit[key];
    require credit >= recordCredit[key] => removed == recordCredit[key];
    recordCredit[key] = require_uint128(recordCredit[key] - removed);
    erc20Credit(lpMock._markets[liqMarket].token0, recipient, a0);
    erc20Credit(lpMock._markets[liqMarket].token1, recipient, a1);
    if (positionsOfCalls > 1) {
        rem0 = rem0 + a0;
        rem1 = rem1 + a1;
    } else {
        plan0 = plan0 + a0;
        plan1 = plan1 + a1;
    }
    return (liquidity, removed, a0, a1);
}

function startLiquidation(env e, ILiquidationModule.LiquidationParams p) {
    liqMarket = p.marketId;
    liqCalls = 0;
    positionsOfCalls = 0;
    settleCalls = 0;
    plan0 = 0;
    plan1 = 0;
    rem0 = 0;
    rem1 = 0;
    require e.msg.sender != currentContract;
}

// The four tokens a liquidation moves are distinct, and no party is the module itself.
function requireDistinctParties(env e, ILiquidationModule.LiquidationParams p) {
    address vt = riskMock._markets[p.marketId].vaultToken;
    address debt = reserveUnderlying[p.debtReserveId];
    address t0 = lpMock._markets[p.marketId].token0;
    address t1 = lpMock._markets[p.marketId].token1;
    require vt != debt && vt != t0 && vt != t1 && debt != t0 && debt != t1 && t0 != t1;
    require riskMock.feeRecipient != currentContract;
}

// The path `liquidate` takes when Aave emptied the account and left debt: `deficit` in `liquidate`.
function deficitPath(address account, uint256 debtRepaid) returns bool {
    return suppliedOf[account] == 0 && (borrowCountOf[account] > 1 || debtRepaid < totalDebtOf[account]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Only below health 1: through Aave
// ---------------------------------------------------------------------------------------------------------------------

rule liquidateGoesThroughAaveLiquidationCall(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert liqCalls == 1 && liqUser == p.account, "the liquidation did not go through one Aave liquidationCall";
    assert liqCollateralReserve == riskMock._markets[p.marketId].reserveId && !liqReceiveShares,
        "the liquidationCall named another collateral reserve or received shares";
    assert r.seized > 0, "a liquidation completed without a seizure";
}

// ---------------------------------------------------------------------------------------------------------------------
// The partial unwind
// ---------------------------------------------------------------------------------------------------------------------

// With the Math.mulDiv summary, creditFor is q = floor(units * credit / cap).
rule unwindCreditAtMostSeizedUnits(uint256 units, uint256 credit, uint256 cap) {
    env e;
    require 0 < cap && units <= cap && credit <= cap;
    uint256 c = creditFor(e, units, credit, cap);
    mathint n = units * credit;
    mathint q = n / cap;

    // floorDivAtMost(n, cap)
    require (n >= 0 && cap > 0) => q * cap <= n;
    // productMonotone(a = credit, b = cap, k = units) and productMonotone(a = units, b = cap, k = credit)
    require (credit <= cap && units >= 0) => credit * units <= cap * units;
    require (units <= cap && credit >= 0) => units * credit <= cap * credit;
    // cancelPositiveFactor(p = q, q = units, k = cap) and cancelPositiveFactor(p = q, q = credit, k = cap)
    require (cap > 0 && q * cap <= units * cap) => q <= units;
    require (cap > 0 && q * cap <= credit * cap) => q <= credit;

    assert c <= units, "the unwind removes more credit than the units seized";
    assert c <= credit, "the unwind removes more than the position's credit";
}

// ---------------------------------------------------------------------------------------------------------------------
// The fee
// ---------------------------------------------------------------------------------------------------------------------

rule feeIsShareOfBonus(uint256 seized, uint256 bonusBps, uint256 shareBps) {
    env e;
    require to_mathint(shareBps) <= BPS();
    mathint fee = feeUnits(e, seized, bonusBps, shareBps);
    mathint bonusUnits = bonusBps > BPS() ? (seized * (bonusBps - BPS())) / bonusBps : 0;
    assert fee == (bonusUnits * shareBps) / BPS(), "the fee is not the share of the bonus units";
    assert to_mathint(bonusBps) <= BPS() => fee == 0, "a fee was taken without a bonus";
    assert shareBps == 2000 => fee * 5 <= bonusUnits, "at 20% the fee exceeds a fifth of the bonus";
}

// `_payout` drops the fee units when neither fee token was paid (both parts zero or refused).
rule liquidationFeeIsTwentyPercentOfBonus(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    require riskMock.feeShareBps == 2000 && riskMock.feeRecipient != 0;
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert r.feeUnits == feeUnits(e, r.seized, liquidationBonus, 2000) || (r.feeUnits == 0 && r.fee0 == 0 && r.fee1 == 0),
        "the fee is not 20% of Aave's bonus";
}

// With the Math.mulDiv summary, feePart is q = floor(amount * fee / seized).
rule feePartAtMostAmount(uint256 amount, uint256 fee, uint256 seized) {
    env e;
    require 0 < seized && fee <= seized;
    uint256 part = feePart(e, amount, fee, seized);
    mathint n = amount * fee;
    mathint q = n / seized;

    // floorDivAtMost(n, seized)
    require (n >= 0 && seized > 0) => q * seized <= n;
    // productMonotone(a = fee, b = seized, k = amount)
    require (fee <= seized && amount >= 0) => fee * amount <= seized * amount;
    // cancelPositiveFactor(p = q, q = amount, k = seized)
    require (seized > 0 && q * seized <= amount * seized) => q <= amount;

    assert part <= amount, "the fee part exceeds the unwound amount";
}

// ---------------------------------------------------------------------------------------------------------------------
// Lemmas: one nonlinear step each, over fresh integers. The rules above require them at their own terms.
// ---------------------------------------------------------------------------------------------------------------------

rule floorDivAtMost(mathint n, mathint q) {
    require n >= 0 && q > 0;
    assert (n / q) * q <= n, "floor(n / q) * q exceeds n";
}

rule productMonotone(mathint a, mathint b, mathint k) {
    require a <= b && k >= 0;
    assert a * k <= b * k, "multiplying by a non-negative reversed an order";
}

rule cancelPositiveFactor(mathint p, mathint q, mathint k) {
    require k > 0 && p * k <= q * k;
    assert p <= q, "a positive factor did not cancel";
}

// ---------------------------------------------------------------------------------------------------------------------
// The remainder of an emptied account with a deficit
// ---------------------------------------------------------------------------------------------------------------------

// `_plan` reads positionsOf once; `_payRemainder` reads it a second time.
rule remainderOnlyWhenEmptiedWithDeficit(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    bool deficit = deficitPath(p.account, r.debtRepaid);
    assert (positionsOfCalls == 2) == deficit, "the remainder ran off the deficit path, or not on it";
    assert !deficit => rem0 == 0 && rem1 == 0, "a remainder was unwound off the deficit path";
}

// When the remainder pays a token, its transfer to the fee recipient is the first of that token to it: the payout's
// fee transfer comes later.
rule remainderGoesToFeeRecipientUnlessRefused(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    requireDistinctParties(e, p);
    address fee = riskMock.feeRecipient;
    address recv = p.receiver;
    address t0 = lpMock._markets[p.marketId].token0;
    address t1 = lpMock._markets[p.marketId].token1;
    require fee != recv;
    require !transferAttempted[t0][fee] && !transferAttempted[t1][fee];
    mathint fee0Before = erc20Bal[t0][fee];
    mathint fee1Before = erc20Bal[t1][fee];
    mathint recv0Before = erc20Bal[t0][recv];
    mathint recv1Before = erc20Bal[t1][recv];

    ILiquidationModule.LiquidationResult r = liquidate(e, p);

    bool refused0 = fee == 0 || firstTransferRefused[t0][fee];
    bool refused1 = fee == 0 || firstTransferRefused[t1][fee];
    mathint feeGain0 = erc20Bal[t0][fee] - fee0Before;
    mathint feeGain1 = erc20Bal[t1][fee] - fee1Before;
    mathint recvGain0 = erc20Bal[t0][recv] - recv0Before;
    mathint recvGain1 = erc20Bal[t1][recv] - recv1Before;
    assert !refused0 => feeGain0 == r.fee0 + rem0 && recvGain0 == to_mathint(r.amount0),
        "token0's remainder did not go to the fee recipient";
    assert refused0 => feeGain0 == to_mathint(r.fee0) && recvGain0 == r.amount0 + rem0,
        "token0's remainder did not fall back to the receiver";
    assert !refused1 => feeGain1 == r.fee1 + rem1 && recvGain1 == to_mathint(r.amount1),
        "token1's remainder did not go to the fee recipient";
    assert refused1 => feeGain1 == to_mathint(r.fee1) && recvGain1 == r.amount1 + rem1,
        "token1's remainder did not fall back to the receiver";
}

// ---------------------------------------------------------------------------------------------------------------------
// Deficit settlement
// ---------------------------------------------------------------------------------------------------------------------

// The list is read through the harness before the liquidation, from the same ghosts `_liquidationCall` reads.
rule everyBorrowedReserveIsSettled(ILiquidationModule.LiquidationParams p, uint256 i) {
    env e;
    startLiquidation(e, p);
    address spoke = riskMock._markets[p.marketId].spoke;
    uint256[] ids = borrowedReserves(e, spoke, p.account, p.debtReserveId, borrowCountOf[p.account]);
    require i < ids.length;
    uint256 rid = ids[i];
    address hub = riskMock._debtReserves[spoke][rid].hub;
    uint256 assetId = riskMock._debtReserves[spoke][rid].assetId;
    mathint before = settleCount[hub][assetId];

    ILiquidationModule.LiquidationResult r = liquidate(e, p);

    bool owed = riskMock._settlers[spoke][rid] != 0 && deficitRayOf[hub][assetId][spoke] != 0;
    assert deficitPath(p.account, r.debtRepaid) && owed => settleCount[hub][assetId] > before,
        "a borrowed reserve's deficit was not settled";
}

rule settlesOnlyOnDeficit(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert settleCalls > 0 => deficitPath(p.account, r.debtRepaid), "a deficit was settled off the deficit path";
}

// ---------------------------------------------------------------------------------------------------------------------
// No value leaks
// ---------------------------------------------------------------------------------------------------------------------

rule payoutIsEverythingUnwound(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    requireDistinctParties(e, p);
    address vt = riskMock._markets[p.marketId].vaultToken;
    address fee = riskMock.feeRecipient;
    address recv = p.receiver;
    address t0 = lpMock._markets[p.marketId].token0;
    address t1 = lpMock._markets[p.marketId].token1;
    mathint burnedBefore = vtBurnedFrom[vt][currentContract];
    mathint fee0Before = erc20Bal[t0][fee];
    mathint fee1Before = erc20Bal[t1][fee];
    mathint recv0Before = erc20Bal[t0][recv];
    mathint recv1Before = erc20Bal[t1][recv];

    ILiquidationModule.LiquidationResult r = liquidate(e, p);

    mathint paid0 = (fee == recv ? 0 : erc20Bal[t0][fee] - fee0Before) + erc20Bal[t0][recv] - recv0Before;
    mathint paid1 = (fee == recv ? 0 : erc20Bal[t1][fee] - fee1Before) + erc20Bal[t1][recv] - recv1Before;
    assert r.amount0 + r.fee0 == plan0 && r.amount1 + r.fee1 == plan1,
        "the payout split is not the plan's unwound tokens";
    assert paid0 == plan0 + rem0 && paid1 == plan1 + rem1,
        "unwound tokens did not all go to the receiver and the fee recipient";
    assert vtBurnedFrom[vt][currentContract] - burnedBefore == to_mathint(r.seized), "seized units were not all burned";
}

rule noValueLeaks(ILiquidationModule.LiquidationParams p, address t) {
    env e;
    startLiquidation(e, p);
    requireDistinctParties(e, p);
    mathint before = erc20Bal[t][currentContract];
    liquidate(e, p);
    assert erc20Bal[t][currentContract] == before, "the module kept or lost tokens in a liquidation";
}
