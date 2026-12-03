/*
 * LiquidationModule (src/LiquidationModule.sol, arithmetic in src/libraries/LiquidationMath.sol, design
 * design/liquidation.md): the `liquidate` path, through LiquidationModuleHarness
 * (test/utils/harness/LiquidationModuleHarness.sol), which is the module plus an external `feeUnits` wrapper and the
 * borrowed-reserve list. The arithmetic rules (unwind bound, fee formula, fee part and their lemmas) are in
 * LiquidationMath.spec, on a harness with no module code.
 *
 *   liquidateGoesThroughAaveLiquidationCall  a liquidation is one Aave liquidationCall on the market's reserve for the
 *                                            account, without receive-shares, that seized units; Aave's own check
 *                                            refuses it at health factor >= 1, so the module liquidates only below 1
 *   liquidationFeeIsTwentyPercentOfBonus     in a liquidation with the RiskModule's share at 2,000 bps and a fee
 *                                            recipient, the fee units are that formula at Aave's bonus, or none when
 *                                            no fee token was paid
 *   remainderOnlyWhenEmptiedWithDeficit      the deficit's cover (liquidity worth the deficit Aave reported, or all
 *                                            the account's remaining liquidity when that is worth less; the rest stays
 *                                            with the borrower) is planned and unwound exactly when Aave emptied the
 *                                            account, left debt (another borrowed reserve, or debt not repaid) and
 *                                            there is a fee recipient
 *   remainderOnlyToFeeRecipient              the deficit's cover goes to the fee recipient only: the receiver gets
 *                                            exactly the seizure's payout, never the cover (security review S-02)
 *   everyBorrowedReserveIsSettled            on the deficit path, each borrowed reserve with a settler and a Hub
 *                                            deficit gets a settlement call
 *   settlesOnlyOnDeficit                     no settlement call outside the deficit path
 *   reservesOnlyForACover                    a deficit reservation is asked for only on the deficit path with a fee
 *                                            recipient (the cover's only path), and never more than one per settlement
 *   payoutIsEverythingUnwound                the payout split is the plan's unwound tokens; every unwound token, plan
 *                                            and deficit cover, goes to the receiver or the fee recipient; every
 *                                            seized unit is burned
 *   noValueLeaks                             the module ends a liquidation holding exactly what it started with, for
 *                                            every token
 *   creditUnwoundWithinSeizedUnlessEmptied   an account Aave did not empty loses no more credit than the units
 *                                            seized, with no rounding allowance (security review S-01: a partial
 *                                            liquidation that removed more broke the market's backing)
 *
 * Confs, each with a `rule` list, so each scene gets through the Prover's preprocessing on its own:
 *   LiquidationAaveCall.conf    liquidateGoesThroughAaveLiquidationCall, liquidationFeeIsTwentyPercentOfBonus;
 *                               loop_iter 1: neither claim depends on the number of positions or borrowed reserves,
 *                               so they are proved on the paths where every loop runs at most once (one position
 *                               walked, one borrowed reserve listed or settled)
 *   LiquidationRemainder.conf   remainderOnlyWhenEmptiedWithDeficit, remainderOnlyToFeeRecipient;
 *                               loop_iter 2 (a split unwind, and a deficit through a second borrowed reserve)
 *   LiquidationSettlement.conf  everyBorrowedReserveIsSettled, settlesOnlyOnDeficit, reservesOnlyForACover;
 *                               loop_iter 2 (a deficit in two reserves)
 *   LiquidationValue.conf       payoutIsEverythingUnwound, noValueLeaks, creditUnwoundWithinSeizedUnlessEmptied;
 *                               loop_iter 2 (a partial and a split unwind)
 * The four confs run without the Prover's storage analysis and storage splitting (`-enableStorageAnalysis false`,
 * `-enableStorageSplitting false`). That analysis runs on every method of the verified contract before any rule or
 * summary applies, and on this harness it did not finish in 80 minutes (the 1-Dec runs; a timing log showed every
 * per-method transform done and the contract-level storage analysis still running). It only annotates storage access
 * paths for hooks, splitting and direct storage reads; without it each contract's storage is one map over its slots,
 * with the same semantics. No rule here hooks storage or reads storage directly.
 * No assertion here multiplies symbolic integers: each mulDiv result is compared only with a mulDiv of the same terms
 * or carried as a value, so the confs run without nonlinear solving.
 *
 * Summaries: tokens by Erc20Model (vault-token burn and supply included), except that any `transfer` may refuse (return
 * false and move nothing), as a token that refuses a recipient does; the Spoke's `liquidationCall` takes at most
 * `debtToCover` of the debt reserve's underlying from the module and credits it some seized vault-token units, and
 * records its arguments, and is refused (the path dropped) when the account's health factor is 1 or more, as Aave's
 * HealthFactorNotBelowThreshold does; `getUserAccountData` reports a ghost health factor and borrow count per account;
 * `getUserTotalDebt` (read before the call, once per borrowed reserve) and `getUserSuppliedAssets` (read after it) are
 * ghosts per account;
 * `getReserveCount` and `getUserReserveStatus` are ghosts; `getLiquidationBonus` is a ghost; `getReserve` a ghost
 * underlying per reserve; the Hub's `getSpokeDeficitRay` a ghost per Hub, asset and Spoke; a settler's `settle` and
 * `reserveDeficit` record their calls (`reserveDeficit` reserves any amount). The LPVault's position records are ghosts (market and credit per key): `positionsOf` returns any keys and
 * counts its calls, `getPosition` reads the record, and `unwind` reverts for zero credit or an empty record, removes at
 * most the credit asked and all of the record's credit when asked for at least that much (LPVault.unwind rounds the
 * liquidity down and keeps the floor credit of what is left at or above the rest, so it never removes more than asked;
 * test/invariant/LPVault.Credit.invariant.t.sol invariant_unwindRemovesAtMostTheCreditAsked and
 * test/halmos/LPVaultUnwind.halmos.t.sol), removes nothing and pays nothing when the request is worth less than one
 * liquidity unit, lowers the record, and pays some amounts of the market's two tokens to its recipient. `capacity` is at
 * least the position's credit (LiquidationMath.capacity floors it there), and `creditFor` at most the units and the
 * credit when the credit is at most the capacity (LiquidationMath.spec unwindCreditAtMostSeizedUnits). The unwinds made after
 * the second `positionsOf` call (the deficit cover's own plan) are the cover's, the others the seizure plan's. Oracle
 * reads (the LPOracle, and the Spoke's `ORACLE` and its `getReservePrice` that value a deficit), `positionInfo` and
 * `accountCredit` are NONDET. The RiskModule reads (`getMarket`, fee settings, debt reserves, settlers) and the LPVault
 * `getMarket` read are the storage mocks of the confs. The rules read the mocks through their own getters, never their
 * storage: the mocks have no setters, so a getter called by a rule returns what the module reads in the liquidation.
 * The market's vault token and pool tokens are read once, at the start of a liquidation, into ghosts the token models
 * use. OpenZeppelin `Math.mulDiv` is floor(x * y / den) (an assumption,
 * as in Aave's V4 library verification, checked by test/differential/MathSummaries.differential.t.sol): without it the
 * Prover's model of the 512-bit code returned wrong quotients, the false counterexamples of the 19-Nov run.
 *
 * `_plan` and `_candidates` build their arrays at the final length (no assembly length rewrite), so the Prover's
 * pointer analysis can resolve the calls in `liquidate` and the summaries above apply there.
 *
 * Plan valuation summaries. The plan's position values and order feed only the credit each plan step asks for; every
 * rule here reads the unwinds through the `unwind` model above, which bounds the credit removed by the record whatever
 * is asked, so the rules hold for any plan. The valuation code (Uniswap's tick table and 512-bit amount math, the value
 * sums, the insertion sort's nested loop over memory structs) kept the 1-Dec run in the Prover's initial
 * transformations for 32 minutes with no rule started, so it is summarized:
 *   - `ClTickMath.getSqrtPriceAtTick`, `LPPriceMath.amounts`, `LiquidationMath.value`, `LiquidationMath.capacity` and
 *     `LiquidationMath.excessRatio` are NONDET. Each is pure, so the summary returns any value and never reverts:
 *     every real result is among the summarized ones, and dropping a revert only adds executions. The ticks they read
 *     come from the NONDET `positionInfo` already. Without `capacity`'s floor at the credit a cap may be below the
 *     credit or zero; the plan step then asks for any credit, which the `unwind` model still bounds by the record.
 *   - The deficit's size and the cover plan's rounding, `LiquidationMath.debtValue`, `LiquidationMath.unitsFor` and
 *     `LiquidationMath.creditForUp`, are NONDET for the same reason: each is pure, and its result feeds only the units
 *     the cover plan is asked for or the credit a cover step asks for, which the `unwind` model bounds by the record.
 *     So the rules here hold for any deficit size; that the cover is worth at least the deficit and no more than it
 *     plus rounding is checked by the forge tests (test/unit/LiquidationModule.Regression.unit.t.sol), not here.
 *   - `LiquidationModule._sort` is NONDET: a no-op, so the plan takes the candidates in the LPVault's order. Sorting
 *     only permutes the candidates, and each candidate's data is a function of its key (the record ghosts) and of
 *     NONDET reads (`positionInfo` and the valuation above). The `positionsOf` model returns any keys in any order, so
 *     for every real execution it can return the keys already in the sorted order, and the unsorted plan is then the
 *     sorted one. No rule reads the order itself.
 */

import "setup/Erc20Model.spec";

using LiquidationRiskModuleMock as riskMock;
using LiquidationLPVaultMock as lpMock;

methods {
    function liquidate(ILiquidationModule.LiquidationParams) external returns (ILiquidationModule.LiquidationResult);

    // The storage mocks' getters, read by the rules (the module's own calls run the mocks' code).
    function riskMock.getMarket(uint256) external returns (IRiskModule.Market) envfree;
    function riskMock.feeShareBps() external returns (uint256) envfree;
    function riskMock.liquidationFeeRecipient(address, uint256) external returns (address) envfree;
    function riskMock.getDebtReserve(address, uint256) external returns (IRiskModule.DebtReserve) envfree;
    function riskMock.deficitSettler(address, uint256) external returns (address) envfree;
    function lpMock.getMarket(uint256) external returns (ILPVault.Market) envfree;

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
    // The Spoke's AaveOracle, read only to value a deficit
    function _.ORACLE() external => NONDET;
    function _.getReservePrice(uint256) external => NONDET;
    // Hub and deficit settler
    function _.getSpokeDeficitRay(uint256 assetId, address spoke) external => deficitRay(calledContract, assetId, spoke) expect uint256;
    function _.settle(address hub, uint256 assetId, address spoke) external => settleModel(hub, assetId, spoke) expect void;
    function _.reserveDeficit(address hub, uint256 assetId, address spoke, uint256 amount) external
        => reserveModel(hub, assetId, spoke, amount) expect uint256;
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

    // Plan valuation, see the header: over-approximations of pure functions, and the sort as a no-op.
    function ClTickMath.getSqrtPriceAtTick(int24) internal returns (uint160) => NONDET;
    function LPPriceMath.amounts(uint160, uint160, uint160, uint128) internal returns (uint256, uint256) => NONDET;
    function LiquidationMath.value(uint256, uint256, uint256, uint256, uint8, uint8) internal returns (uint256) => NONDET;
    function LiquidationMath.capacity(uint256, uint256, uint256, uint256 credit) internal returns (uint256) => capacityModel(credit);
    function LiquidationMath.creditFor(uint256 units, uint256 credit, uint256 cap) internal returns (uint256) => creditForModel(units, credit, cap);
    function LiquidationMath.excessRatio(uint256, uint256) internal returns (uint256) => NONDET;
    function LiquidationMath.debtValue(uint256, uint256, uint8, uint8) internal returns (uint256) => NONDET;
    function LiquidationMath.unitsFor(uint256, uint256, uint256) internal returns (uint256) => NONDET;
    function LiquidationMath.creditForUp(uint256, uint256, uint256) internal returns (uint256) => NONDET;
    function LiquidationModule._sort(LiquidationModule.Candidate[] memory) internal => NONDET;
}

// LiquidationMath.capacity: the position's worth in units, floored at its credit.
function capacityModel(uint256 credit) returns uint256 {
    uint256 cap;
    require cap >= credit;
    return cap;
}

// LiquidationMath.creditFor, floor(units · credit / cap): at most the units and the credit when credit <= cap and
// units <= cap (LiquidationMath.spec unwindCreditAtMostSeizedUnits proves both on the library).
function creditForModel(uint256 units, uint256 credit, uint256 cap) returns uint256 {
    require cap > 0;
    uint256 c;
    require (credit <= cap && units <= cap) => (c <= units && c <= credit);
    return c;
}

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
// The vault token and pool tokens of the liquidation's market; the seizure and unwind models pay these tokens.
persistent ghost address liqVaultToken;
persistent ghost address liqToken0;
persistent ghost address liqToken1;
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
persistent ghost mathint reserveCalls;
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
// Token amounts unwound by the seizure plan and by the deficit cover.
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

function reserveModel(address hub, uint256 assetId, address spoke, uint256 amount) returns uint256 {
    reserveCalls = reserveCalls + 1;
    uint256 reserved;
    return reserved;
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
    erc20Credit(liqVaultToken, caller, seized);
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
    // At most the record's credit and at most the credit asked; all of the record's when asked for at least that much
    // (the whole liquidity is removed). A request worth less than one liquidity unit removes and pays nothing.
    require removed <= recordCredit[key];
    require credit >= recordCredit[key] => removed == recordCredit[key];
    require credit < recordCredit[key] => removed <= credit;
    require removed == 0 => (a0 == 0 && a1 == 0);
    recordCredit[key] = require_uint128(recordCredit[key] - removed);
    erc20Credit(liqToken0, recipient, a0);
    erc20Credit(liqToken1, recipient, a1);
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
    IRiskModule.Market m = riskMock.getMarket(p.marketId);
    ILPVault.Market pool = lpMock.getMarket(p.marketId);
    liqVaultToken = m.vaultToken;
    liqToken0 = pool.token0;
    liqToken1 = pool.token1;
    liqCalls = 0;
    positionsOfCalls = 0;
    settleCalls = 0;
    reserveCalls = 0;
    plan0 = 0;
    plan1 = 0;
    rem0 = 0;
    rem1 = 0;
    require e.msg.sender != currentContract;
}

// The fee recipient the module asks the RiskModule for: the market's Spoke and the debt reserve.
function feeRecipientOf(ILiquidationModule.LiquidationParams p) returns address {
    IRiskModule.Market m = riskMock.getMarket(p.marketId);
    return riskMock.liquidationFeeRecipient(m.spoke, p.debtReserveId);
}

// The four tokens a liquidation moves are distinct, and no party is the module itself. After startLiquidation.
function requireDistinctParties(env e, ILiquidationModule.LiquidationParams p) {
    address vt = liqVaultToken;
    address debt = reserveUnderlying[p.debtReserveId];
    address t0 = liqToken0;
    address t1 = liqToken1;
    require vt != debt && vt != t0 && vt != t1 && debt != t0 && debt != t1 && t0 != t1;
    require feeRecipientOf(p) != currentContract;
}

// The path `liquidate` takes when Aave emptied the account and left debt: `deficit` in `liquidate`, whose `debts[0]` is
// the one debt read when a single reserve is borrowed.
function deficitPath(address account, uint256 debtRepaid) returns bool {
    return suppliedOf[account] == 0 && (borrowCountOf[account] > 1 || debtRepaid < totalDebtOf[account]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Only below health 1: through Aave
// ---------------------------------------------------------------------------------------------------------------------

rule liquidateGoesThroughAaveLiquidationCall(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    IRiskModule.Market m = riskMock.getMarket(p.marketId);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert liqCalls == 1 && liqUser == p.account, "the liquidation did not go through one Aave liquidationCall";
    assert liqCollateralReserve == m.reserveId && !liqReceiveShares,
        "the liquidationCall named another collateral reserve or received shares";
    assert r.seized > 0, "a liquidation completed without a seizure";
}

// ---------------------------------------------------------------------------------------------------------------------
// The fee
// ---------------------------------------------------------------------------------------------------------------------

// `_payout` drops the fee units when neither fee token was paid (both parts zero or refused). The harness `feeUnits` is
// the formula LiquidationMath.spec proves (feeIsShareOfBonus).
rule liquidationFeeIsTwentyPercentOfBonus(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    require riskMock.feeShareBps() == 2000 && feeRecipientOf(p) != 0;
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert r.feeUnits == feeUnits(e, r.seized, liquidationBonus, 2000) || (r.feeUnits == 0 && r.fee0 == 0 && r.fee1 == 0),
        "the fee is not 20% of Aave's bonus";
}

// ---------------------------------------------------------------------------------------------------------------------
// The deficit's cover from an emptied account: liquidity worth the deficit, the borrower keeping the rest
// ---------------------------------------------------------------------------------------------------------------------

// The seizure's `_plan` reads positionsOf once; `_payRemainder` plans the cover with `_plan` too and reads it a second
// time. The cover's size is the deficit in units (`_deficitUnits`), so this rule covers the path on which the cover
// runs, whatever its size. With no fee recipient there is no cover: the liquidity stays with the borrower.
rule remainderOnlyWhenEmptiedWithDeficit(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    address fee = feeRecipientOf(p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    bool cover = deficitPath(p.account, r.debtRepaid) && fee != 0;
    assert (positionsOfCalls == 2) == cover, "the deficit cover ran off its path, or not on it";
    assert !cover => rem0 == 0 && rem1 == 0, "a deficit cover was unwound off its path";
}

// Security review S-02: the deficit's cover is unwound straight to the fee recipient (LPVault.unwind's recipient), so
// the receiver's gain is exactly the seizure's payout and the fee recipient's is its fee plus the cover. A recipient
// that refuses the tokens makes that unwind revert, which the module catches and which leaves the liquidity pledged;
// the LPVault summary does not revert, so that path is the unit tests' (test_deficitLiquidation_refusedRemainder_*).
rule remainderOnlyToFeeRecipient(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    requireDistinctParties(e, p);
    address fee = feeRecipientOf(p);
    address recv = p.receiver;
    address t0 = liqToken0;
    address t1 = liqToken1;
    require fee != recv;
    mathint fee0Before = erc20Bal[t0][fee];
    mathint fee1Before = erc20Bal[t1][fee];
    mathint recv0Before = erc20Bal[t0][recv];
    mathint recv1Before = erc20Bal[t1][recv];

    ILiquidationModule.LiquidationResult r = liquidate(e, p);

    assert erc20Bal[t0][recv] - recv0Before == to_mathint(r.amount0), "the receiver got more than the seizure's token0";
    assert erc20Bal[t1][recv] - recv1Before == to_mathint(r.amount1), "the receiver got more than the seizure's token1";
    assert fee != 0 => erc20Bal[t0][fee] - fee0Before == r.fee0 + rem0, "token0's cover did not go to the fee recipient";
    assert fee != 0 => erc20Bal[t1][fee] - fee1Before == r.fee1 + rem1, "token1's cover did not go to the fee recipient";
}

// ---------------------------------------------------------------------------------------------------------------------
// Deficit settlement
// ---------------------------------------------------------------------------------------------------------------------

// The list is read through the harness before the liquidation, from the same ghosts `_liquidationCall` reads.
rule everyBorrowedReserveIsSettled(ILiquidationModule.LiquidationParams p, uint256 i) {
    env e;
    startLiquidation(e, p);
    IRiskModule.Market m = riskMock.getMarket(p.marketId);
    address spoke = m.spoke;
    uint256[] ids = borrowedReserves(e, spoke, p.account, p.debtReserveId, borrowCountOf[p.account]);
    require i < ids.length;
    uint256 rid = ids[i];
    IRiskModule.DebtReserve d = riskMock.getDebtReserve(spoke, rid);
    address hub = d.hub;
    uint256 assetId = d.assetId;
    address settler = riskMock.deficitSettler(spoke, rid);
    mathint before = settleCount[hub][assetId];

    ILiquidationModule.LiquidationResult r = liquidate(e, p);

    bool owed = settler != 0 && deficitRayOf[hub][assetId][spoke] != 0;
    assert deficitPath(p.account, r.debtRepaid) && owed => settleCount[hub][assetId] > before,
        "a borrowed reserve's deficit was not settled";
}

rule settlesOnlyOnDeficit(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert settleCalls > 0 => deficitPath(p.account, r.debtRepaid), "a deficit was settled off the deficit path";
}

// Security review S-02: the Umbrella reserves the deficit a paid cover is worth, so its stakers are not slashed for it.
// A reservation off the cover's path would shield stakers from a deficit nobody paid for.
rule reservesOnlyForACover(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    address fee = feeRecipientOf(p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    assert reserveCalls > 0 => deficitPath(p.account, r.debtRepaid) && fee != 0,
        "a deficit was reserved off the cover's path";
    assert reserveCalls <= settleCalls, "a reservation without its settlement";
}

// ---------------------------------------------------------------------------------------------------------------------
// No value leaks
// ---------------------------------------------------------------------------------------------------------------------

rule payoutIsEverythingUnwound(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    requireDistinctParties(e, p);
    address vt = liqVaultToken;
    address fee = feeRecipientOf(p);
    address recv = p.receiver;
    address t0 = liqToken0;
    address t1 = liqToken1;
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

// ---------------------------------------------------------------------------------------------------------------------
// Backing (security review S-01)
// ---------------------------------------------------------------------------------------------------------------------

// Off the deficit path no cover runs, and an account Aave did not empty is planned without the dust sweep: each step
// asks floor(take · credit / cap) <= take of a position (or its whole credit when take is its whole capacity, which is
// at least its credit), the takes add up to at most the seized units, and the LPVault removes at most the credit asked.
// So the credit unwound is at most the units seized, which keeps the market's vault-token supply backed by its credit.
rule creditUnwoundWithinSeizedUnlessEmptied(ILiquidationModule.LiquidationParams p) {
    env e;
    startLiquidation(e, p);
    ILiquidationModule.LiquidationResult r = liquidate(e, p);
    require suppliedOf[p.account] != 0;
    assert r.creditUnwound <= r.seized, "a partial liquidation removed more credit than it seized";
}
