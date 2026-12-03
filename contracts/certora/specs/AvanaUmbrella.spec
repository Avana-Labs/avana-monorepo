/*
 * AvanaUmbrella (src/umbrella/AvanaUmbrella.sol, interface IAvanaUmbrella.sol, design design/umbrella.md): the escrowed
 * Avana Deficits Offset, the notice before stakers' exposure grows, and who may change what.
 *
 *   escrowMovesOnlyThroughItsPaths      the escrow's Hub shares change only by funding, coverage from the escrow,
 *                                       `settle` and an executed withdrawal; no other call (stake management,
 *                                       configuration, wallet-paid coverage, slashing, stranded funds) touches them
 *   offsetFallsOnlyByCoverageOrNotice   a Spoke's offset falls only when a coverage pays it down or a scheduled
 *                                       reduction is executed; setting it, reconfiguring coverage or replacing the
 *                                       stake token never lowers it (the draft resets it on reconfiguration)
 *   stakeTokenCreationKeepsOffsetAndEscrow
 *                                       `createStakeTokens` changes no offset and no escrow shares
 *   offsetIncreaseFitsTheEscrow         a successful increase leaves the Spoke's offset within the escrow's value
 *   onlyOffsetManagerSetsOffsets        setDeficitOffset succeeds only for an OFFSET_MANAGER_ROLE holder
 *   reductionIsScheduledWithNotice      a reduction changes no offset at once and schedules it COVERAGE_NOTICE later
 *   reductionWaitsForTheNotice          a scheduled reduction applies only once COVERAGE_NOTICE has passed
 *   withdrawalIsScheduledWithNotice     a withdrawal request schedules it COVERAGE_NOTICE later
 *   withdrawalWaitsForTheNotice         an escrow withdrawal executes only for an OFFSET_MANAGER_ROLE holder once
 *                                       COVERAGE_NOTICE has passed
 *
 * The deficit a liquidation's cover paid the fee recipient for (security review S-02, design/liquidation.md):
 *
 *   reservationIsBookedIntoThePendingDeficit
 *                                       `reserveDeficit` succeeds only for a DEFICIT_RESERVER_ROLE holder, adds what it
 *                                       reserves to the reservation and to the pending deficit alike, at most what it
 *                                       was asked, and sets the expiry one reservation window ahead
 *   reservationFallsOnlyByCoverageOrExpiry
 *                                       a reservation's amount falls only when `coverPendingDeficit` covers it, or once
 *                                       its expiry has passed; its expiry changes only through `reserveDeficit`
 *   unexpiredReservationStaysPending    an unexpired reservation booked into the pending deficit stays within it after
 *                                       every call but the settlement of slashed funds (below)
 *   slashableDeficitLeavesOutOffsetAndReservation
 *                                       the deficit `isSpokeSlashable` reports, the amount `_slash` slashes stakers for
 *                                       right after releasing lapsed reservations, leaves out the offset (the escrow's
 *                                       share) and every unexpired reservation
 *   reservationWindowStaysBounded       the window governance sets stays within one hour and seven days
 *
 * Together: stakers are slashed only for deficit beyond the escrow's offset and the reserved leftover. The escrow and
 * offset rules above quantify over every non-view method, so they cover `reserveDeficit` and `setReservationWindow`,
 * which move neither (no change to `escrowPath` or `offsetPayDown`).
 *
 * The settlement of slashed funds (`settle`, `slash`) burns the Hub shares bought with them against the
 * pending deficit (`AvanaUmbrellaLogic.eliminateMinted`, NONDET here). Their value is what eliminating the slashed
 * amount needs, rounded up, so the burn can exceed the slashed amount by rounding and eat that dust out of a
 * reservation; it lowers the Hub's deficit by the same amount, so the slashable deficit is unchanged. Those two
 * methods are left out of `unexpiredReservationStaysPending` for that reason.
 *
 * The Hub's Spoke deficit is the ghost function `spokeDeficitRay` (deterministic in the Hub, asset and Spoke), so the
 * slashable deficit is read against one value. The new parametric rules include `createStakeTokens`: its
 * `_createStakeToken` summary (below) drops only a write under the UmbrellaStkManager root, and the reservations and
 * pending deficits live under the AvanaUmbrella and UmbrellaConfigurationV4 roots.
 *
 * Summaries: the Hub's `previewRemoveByShares` is a deterministic ghost function of the shares, so the escrow's value
 * read inside a call and after it agree; every other external call (Hub, Spokes, oracles, stake tokens, ERC-20s, the
 * TokenizationSpoke, the proxy factory and the delegatecalled AvanaUmbrellaLogic) is NONDET: it changes none of the
 * Umbrella's storage and returns any value. That over-approximates their effects on the rules' quantities, which live
 * only in the Umbrella's own storage.
 *
 * `_getTotalDeficitOffset` (the sum over the covered Spokes) is NONDET, an over-approximation. Its `_getCoveredSpokes`
 * loop defeats the Prover's pointer analysis, which then cannot resolve the sighash of the escrow read that follows in
 * `setDeficitOffset`, so that read fell to the NONDET default instead of `sharesValue`. Every rule here holds for any
 * total: `setDeficitOffset` still requires total - current + new <= escrow, so new <= escrow.
 *
 * Split of the two parametric rules: both exclude `createStakeTokens`, which `stakeTokenCreationKeepsOffsetAndEscrow`
 * covers with equality, so together they state exactly the original two rules over every non-view method. Every other
 * method instance proves in seconds; the `createStakeTokens` instances ran past 60 minutes (about 71% and 75% proved).
 * Its `_createStakeToken` builds the name, symbol and creation data as strings in memory (the Prover's memory
 * partitioning and pointer analysis fail there) before the proxy factory calls.
 *
 * `_createStakeToken` is NONDET. Its external calls (underlying name and symbol, proxy factory) are already NONDET
 * (above), dropping its revert on a zero underlying only adds executions, and its one storage write is
 * `stakeTokens.add(token)`: the set's length and element slots and its position mapping, all rooted at the
 * UmbrellaStkManager ERC-7201 slot (0xd011...4200). The offsets live under the UmbrellaConfigurationV4 root
 * (0x79ae...b900) and the escrow shares under the AvanaUmbrella root (0xd35d...8b00), each behind keccak mapping keys,
 * so that write cannot reach them (the same keccak non-collision every mapping rule here relies on). The summary drops
 * only that write, so it is sound for offsets and escrow shares; `createStakeTokens` is its only caller, so it acts
 * only in `stakeTokenCreationKeepsOffsetAndEscrow`.
 *
 * Timestamps: `readyAt` is a uint40 (`uint40(block.timestamp + COVERAGE_NOTICE)`), so the scheduling rules assume
 * block.timestamp + COVERAGE_NOTICE fits in a uint40 (until about the year 36800).
 */

import "setup/TransientModel.spec";

methods {
    function setDeficitOffset(address, uint256, address, uint256) external;
    function executeDeficitOffsetReduction(address, uint256, address) external returns (uint256);
    function requestOffsetWithdrawal(address, uint256, uint256, address) external;
    function executeOffsetWithdrawal(address, uint256) external returns (uint256);
    function getDeficitOffset(address, uint256, address) external returns (uint256) envfree;
    function getEscrowShares(address, uint256) external returns (uint256) envfree;
    function getEscrowAssets(address, uint256) external returns (uint256) envfree;
    function getOffsetReduction(address, uint256, address) external returns (IAvanaUmbrella.OffsetReduction) envfree;
    function getOffsetWithdrawal(address, uint256) external returns (IAvanaUmbrella.OffsetWithdrawal) envfree;
    function hasRole(bytes32, address) external returns (bool) envfree;
    function reserveDeficit(address, uint256, address, uint256) external returns (uint256);
    function coverPendingDeficit(address, uint256, address, uint256) external returns (uint256);
    function isSpokeSlashable(address, uint256, address) external returns (bool, uint256);
    function getPendingDeficit(address, uint256, address) external returns (uint256) envfree;
    function getDeficitReservation(address, uint256, address) external returns (IAvanaUmbrella.DeficitReservation) envfree;
    function getReservationWindow() external returns (uint256) envfree;

    function _.previewRemoveByShares(uint256, uint256 shares) external => sharesValue(shares) expect uint256;
    function _.getSpokeDeficitRay(uint256 assetId, address spoke) external
        => spokeDeficitRay(calledContract, assetId, spoke) expect uint256;
    // See the header: keeps the escrow read in setDeficitOffset resolved.
    function UmbrellaConfigurationV4._getTotalDeficitOffset(address, uint256) internal returns (uint256) => NONDET;
    // See the header: stake-token creation through the proxy factory; drops only the stake-token set write.
    function UmbrellaStkManager._createStakeToken(IUmbrellaStkManager.StakeTokenSetup calldata) internal returns (address) => NONDET;
    // Every other external call: see the header. Allowed by check-methods.py UNRESOLVED_NONDET.
    unresolved external in _._ => DISPATCH [] default NONDET;
}

/// keccak256("OFFSET_MANAGER_ROLE")
definition OFFSET_MANAGER() returns bytes32 = to_bytes32(0x6169ebc636d614429130898997df13edde19c1411e0f08ee95ab282a76efa3a8);
/// keccak256("DEFICIT_RESERVER_ROLE")
definition DEFICIT_RESERVER() returns bytes32 = to_bytes32(0xa92b0ad09c53b387c0bbd6f7bb2c4c4c641f5c332cc8bdf43c7162ab6e95cb3d);
definition RAY() returns mathint = 10^27;
/// The reservation window's bounds: one hour and seven days.
definition MIN_WINDOW() returns mathint = 3600;
definition MAX_WINDOW() returns mathint = 604800;
/// 22 days
definition NOTICE() returns mathint = 1900800;
/// `readyAt` is a uint40; see the header.
definition MAX_UINT40() returns mathint = 2^40 - 1;

ghost sharesValue(uint256) returns uint256;
ghost spokeDeficitRay(address, uint256, address) returns uint256;

// The methods that run `_expireReservation`: `reserveDeficit` and both entry points to `_slash`.
definition reservationExpires(method f) returns bool =
    f.selector == sig:reserveDeficit(address, uint256, address, uint256).selector
    || f.selector == sig:settle(address, uint256, address).selector
    || f.selector == sig:slash(address, uint256, address).selector;

// The entry points to `_slash`, which settles slashed funds against the pending deficit (`_settleSlashed`).
definition slashedFundsSettlement(method f) returns bool =
    f.selector == sig:settle(address, uint256, address).selector
    || f.selector == sig:slash(address, uint256, address).selector;

definition escrowPath(method f) returns bool =
    f.selector == sig:fundDeficitOffset(address, uint256, uint256).selector
    || f.selector == sig:coverDeficitOffsetFromEscrow(address, uint256, address, uint256).selector
    || f.selector == sig:settle(address, uint256, address).selector
    || f.selector == sig:executeOffsetWithdrawal(address, uint256).selector;

definition offsetPayDown(method f) returns bool =
    f.selector == sig:coverDeficitOffset(address, uint256, address, uint256).selector
    || f.selector == sig:coverDeficitOffsetFromEscrow(address, uint256, address, uint256).selector
    || f.selector == sig:settle(address, uint256, address).selector
    || f.selector == sig:executeDeficitOffsetReduction(address, uint256, address).selector;

definition stakeTokenCreation(method f) returns bool =
    f.selector == sig:createStakeTokens(IUmbrellaStkManager.StakeTokenSetup[]).selector;

rule escrowMovesOnlyThroughItsPaths(method f, address hub, uint256 assetId)
    filtered { f -> !f.isView && !stakeTokenCreation(f) }
{
    env e;
    calldataarg args;
    transientStorageEmpty();
    uint256 before = getEscrowShares(hub, assetId);
    f(e, args);
    assert getEscrowShares(hub, assetId) != before => escrowPath(f);
}

rule offsetFallsOnlyByCoverageOrNotice(method f, address hub, uint256 assetId, address spoke)
    filtered { f -> !f.isView && !stakeTokenCreation(f) }
{
    env e;
    calldataarg args;
    transientStorageEmpty();
    uint256 before = getDeficitOffset(hub, assetId, spoke);
    f(e, args);
    assert getDeficitOffset(hub, assetId, spoke) < before => offsetPayDown(f);
}

/// The `createStakeTokens` instance of the two rules above, with equality; see the header for the summary.
rule stakeTokenCreationKeepsOffsetAndEscrow(address hub, uint256 assetId, address spoke) {
    env e;
    calldataarg args;
    transientStorageEmpty();
    uint256 offsetBefore = getDeficitOffset(hub, assetId, spoke);
    uint256 escrowBefore = getEscrowShares(hub, assetId);
    createStakeTokens(e, args);
    assert getDeficitOffset(hub, assetId, spoke) == offsetBefore;
    assert getEscrowShares(hub, assetId) == escrowBefore;
}

rule offsetIncreaseFitsTheEscrow(address hub, uint256 assetId, address spoke, uint256 newOffset) {
    env e;
    transientStorageEmpty();
    uint256 before = getDeficitOffset(hub, assetId, spoke);
    require newOffset > before;
    setDeficitOffset(e, hub, assetId, spoke, newOffset);
    assert getDeficitOffset(hub, assetId, spoke) == newOffset;
    assert newOffset <= getEscrowAssets(hub, assetId);
}

rule onlyOffsetManagerSetsOffsets(address hub, uint256 assetId, address spoke, uint256 newOffset) {
    env e;
    transientStorageEmpty();
    setDeficitOffset(e, hub, assetId, spoke, newOffset);
    assert hasRole(OFFSET_MANAGER(), e.msg.sender);
}

rule reductionIsScheduledWithNotice(address hub, uint256 assetId, address spoke, uint256 newOffset) {
    env e;
    transientStorageEmpty();
    uint256 before = getDeficitOffset(hub, assetId, spoke);
    require newOffset < before;
    require e.block.timestamp + NOTICE() <= MAX_UINT40();
    setDeficitOffset(e, hub, assetId, spoke, newOffset);
    IAvanaUmbrella.OffsetReduction r = getOffsetReduction(hub, assetId, spoke);
    assert getDeficitOffset(hub, assetId, spoke) == before;
    assert r.newDeficitOffset == newOffset;
    assert r.readyAt == e.block.timestamp + NOTICE();
}

rule reductionWaitsForTheNotice(address hub, uint256 assetId, address spoke) {
    env e;
    transientStorageEmpty();
    IAvanaUmbrella.OffsetReduction r = getOffsetReduction(hub, assetId, spoke);
    executeDeficitOffsetReduction(e, hub, assetId, spoke);
    assert r.readyAt != 0 && e.block.timestamp >= r.readyAt;
}

rule withdrawalIsScheduledWithNotice(address hub, uint256 assetId, uint256 amount, address to) {
    env e;
    transientStorageEmpty();
    require e.block.timestamp + NOTICE() <= MAX_UINT40();
    requestOffsetWithdrawal(e, hub, assetId, amount, to);
    IAvanaUmbrella.OffsetWithdrawal w = getOffsetWithdrawal(hub, assetId);
    assert w.amount == amount && w.to == to && w.readyAt == e.block.timestamp + NOTICE();
}

rule withdrawalWaitsForTheNotice(address hub, uint256 assetId) {
    env e;
    transientStorageEmpty();
    IAvanaUmbrella.OffsetWithdrawal w = getOffsetWithdrawal(hub, assetId);
    executeOffsetWithdrawal(e, hub, assetId);
    assert hasRole(OFFSET_MANAGER(), e.msg.sender);
    assert w.readyAt != 0 && e.block.timestamp >= w.readyAt;
}

// ─── The deficit a liquidation's cover paid for (security review S-02) ───

rule reservationIsBookedIntoThePendingDeficit(address hub, uint256 assetId, address spoke, uint256 amount) {
    env e;
    transientStorageEmpty();
    IAvanaUmbrella.DeficitReservation r0 = getDeficitReservation(hub, assetId, spoke);
    uint256 pending0 = getPendingDeficit(hub, assetId, spoke);
    uint256 window = getReservationWindow();
    // A lapsed reservation is released first; `reservationFallsOnlyByCoverageOrExpiry` covers that release.
    require r0.amount == 0 || e.block.timestamp < r0.expiresAt;
    require e.block.timestamp + window <= MAX_UINT40();
    uint256 reserved = reserveDeficit(e, hub, assetId, spoke, amount);
    IAvanaUmbrella.DeficitReservation r1 = getDeficitReservation(hub, assetId, spoke);
    assert hasRole(DEFICIT_RESERVER(), e.msg.sender);
    assert reserved <= amount;
    assert r1.amount == r0.amount + reserved;
    assert getPendingDeficit(hub, assetId, spoke) == pending0 + reserved;
    assert reserved != 0 => r1.expiresAt == e.block.timestamp + window;
    assert reserved == 0 => r1.expiresAt == r0.expiresAt;
}

rule reservationFallsOnlyByCoverageOrExpiry(method f, address hub, uint256 assetId, address spoke)
    filtered { f -> !f.isView }
{
    env e;
    calldataarg args;
    transientStorageEmpty();
    IAvanaUmbrella.DeficitReservation r0 = getDeficitReservation(hub, assetId, spoke);
    f(e, args);
    IAvanaUmbrella.DeficitReservation r1 = getDeficitReservation(hub, assetId, spoke);
    bool expired = reservationExpires(f) && e.block.timestamp >= r0.expiresAt;
    assert r1.amount < r0.amount
        => f.selector == sig:coverPendingDeficit(address, uint256, address, uint256).selector || expired;
    assert r1.expiresAt != r0.expiresAt
        => f.selector == sig:reserveDeficit(address, uint256, address, uint256).selector
            || (expired && r1.amount == 0 && r1.expiresAt == 0);
}

rule unexpiredReservationStaysPending(method f, address hub, uint256 assetId, address spoke)
    filtered { f -> !f.isView && !slashedFundsSettlement(f) }
{
    env e;
    calldataarg args;
    transientStorageEmpty();
    IAvanaUmbrella.DeficitReservation r0 = getDeficitReservation(hub, assetId, spoke);
    require r0.amount <= getPendingDeficit(hub, assetId, spoke);
    require e.block.timestamp < r0.expiresAt;
    f(e, args);
    assert getDeficitReservation(hub, assetId, spoke).amount <= getPendingDeficit(hub, assetId, spoke);
}

rule slashableDeficitLeavesOutOffsetAndReservation(address hub, uint256 assetId, address spoke) {
    env e;
    IAvanaUmbrella.DeficitReservation r = getDeficitReservation(hub, assetId, spoke);
    require r.amount <= getPendingDeficit(hub, assetId, spoke);
    mathint deficit = (spokeDeficitRay(hub, assetId, spoke) + RAY() - 1) / RAY();
    bool slashable;
    uint256 newDeficit;
    slashable, newDeficit = isSpokeSlashable(e, hub, assetId, spoke);
    assert newDeficit == 0 || newDeficit + getDeficitOffset(hub, assetId, spoke) + r.amount <= deficit;
}

rule reservationWindowStaysBounded(method f) filtered { f -> !f.isView } {
    env e;
    calldataarg args;
    transientStorageEmpty();
    require getReservationWindow() >= MIN_WINDOW() && getReservationWindow() <= MAX_WINDOW();
    f(e, args);
    assert getReservationWindow() >= MIN_WINDOW() && getReservationWindow() <= MAX_WINDOW();
}
