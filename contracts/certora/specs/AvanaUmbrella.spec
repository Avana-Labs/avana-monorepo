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
 *   offsetIncreaseFitsTheEscrow         a successful increase leaves the Spoke's offset within the escrow's value
 *   onlyOffsetManagerSetsOffsets        setDeficitOffset succeeds only for an OFFSET_MANAGER_ROLE holder
 *   reductionIsScheduledWithNotice      a reduction changes no offset at once and schedules it COVERAGE_NOTICE later
 *   reductionWaitsForTheNotice          a scheduled reduction applies only once COVERAGE_NOTICE has passed
 *   withdrawalIsScheduledWithNotice     a withdrawal request schedules it COVERAGE_NOTICE later
 *   withdrawalWaitsForTheNotice         an escrow withdrawal executes only for an OFFSET_MANAGER_ROLE holder once
 *                                       COVERAGE_NOTICE has passed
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

    function _.previewRemoveByShares(uint256, uint256 shares) external => sharesValue(shares) expect uint256;
    // See the header: keeps the escrow read in setDeficitOffset resolved.
    function UmbrellaConfigurationV4._getTotalDeficitOffset(address, uint256) internal returns (uint256) => NONDET;
    // Every other external call: see the header. Allowed by check-methods.py UNRESOLVED_NONDET.
    unresolved external in _._ => DISPATCH [] default NONDET;
}

/// keccak256("OFFSET_MANAGER_ROLE")
definition OFFSET_MANAGER() returns bytes32 = to_bytes32(0x6169ebc636d614429130898997df13edde19c1411e0f08ee95ab282a76efa3a8);
/// 22 days
definition NOTICE() returns mathint = 1900800;
/// `readyAt` is a uint40; see the header.
definition MAX_UINT40() returns mathint = 2^40 - 1;

ghost sharesValue(uint256) returns uint256;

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

rule escrowMovesOnlyThroughItsPaths(method f, address hub, uint256 assetId) filtered { f -> !f.isView } {
    env e;
    calldataarg args;
    transientStorageEmpty();
    uint256 before = getEscrowShares(hub, assetId);
    f(e, args);
    assert getEscrowShares(hub, assetId) != before => escrowPath(f);
}

rule offsetFallsOnlyByCoverageOrNotice(method f, address hub, uint256 assetId, address spoke) filtered { f -> !f.isView } {
    env e;
    calldataarg args;
    transientStorageEmpty();
    uint256 before = getDeficitOffset(hub, assetId, spoke);
    f(e, args);
    assert getDeficitOffset(hub, assetId, spoke) < before => offsetPayDown(f);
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
