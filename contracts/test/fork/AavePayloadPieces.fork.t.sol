// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AaveDeploymentPayload} from "../../script/deploy/06_AaveDeploymentPayload.s.sol";
import {AActions, AReserveListing, ASpokeToAssetsAddition} from "../../script/deploy/lib/AavePayloads.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {ForkConstants} from "../utils/fixtures/ForkConstants.sol";
import {AaveDeploymentPayloadBefore} from "./utils/AaveDeploymentPayloadBefore.sol";
import {Test} from "forge-std/Test.sol";

interface IPayloadStep {
    function run() external;
}

/// @title AavePayloadPiecesForkTest
/// @notice `06-aave-deployment-aip` in pieces, as for a mainnet deployment that adds Avana onto Aave's existing Core
/// Hub: on Ethereum at the pinned block the step only writes the AIP's actions, so each piece is run alone and its
/// actions decoded. Bugs hunted: a piece that proposes more than it names (another Spoke, the Hub assets, the
/// Guardian role), one that proposes a reserve on an asset the Hub does not list, a misspelt label that silently
/// leaves a piece out, and a rerun on what is already on chain that proposes anything.
/// @dev Needs `RPC_MAINNET` (skipped otherwise); `FOUNDRY_PROFILE=fork`. The step reads its pieces from the process
/// environment, so CI runs this file in a forge invocation of its own (contracts.yml, fork job).
contract AavePayloadPiecesForkTest is Test {
    string internal constant NETWORK = "payload-pieces";
    string internal constant DIR = "deployments-local/payload-pieces";

    address internal constant AAVE_AUTHORITY = 0x08aE3BE30958cDd1847ec58fFfd4C451a87fDF01;
    address internal constant AAVE_EXECUTOR = 0x5300A1a15135EA4dc7aD5a167152C01EFc9b192A;
    address internal constant CORE_HUB = 0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9;
    address internal constant MAIN_SPOKE = 0x94e7A5dCbE816e498b89aB752661904E2F56c485;
    address internal constant HUB_CONFIGURATOR = 0x1F0753480bB03EaA00863224602267B7E0525C3d;
    address internal constant SPOKE_CONFIGURATOR = 0x9BFFf48BFb5A7AE70c348d4d4cb97E8DEFa5389a;
    address internal constant TREASURY_SPOKE = 0xB9B0b8616f6Bf6841972a52058132BE08d723155;
    address internal constant CORE_IR_STRATEGY = 0xAD88791B0F81D1FA242f637eB05bee0cbc53fe2f;
    address internal constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address internal constant USDC_FEED = 0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6;
    address internal constant AAVE_V3_ACL_MANAGER = 0xc2aaCf6553D20d1e9d78E365AAba8032af9c85b0;

    address internal cdpA = makeAddr("avanaCdpA");
    address internal cdpB = makeAddr("avanaCdpB");
    /// @dev A debt asset the Core Hub does not list.
    address internal newAsset = makeAddr("newDebtAsset");
    address internal protocolGuardian = makeAddr("aaveProtocolGuardian");

    bool internal _withNewAsset;
    /// @dev The Lend Spoke is a new one instead of Aave's Main Spoke.
    bool internal _newLend;
    address internal lendNew = makeAddr("avanaLend");
    uint256 internal _runs;

    function setUp() public {
        string memory rpc = vm.envOr("RPC_MAINNET", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc, ForkConstants.mainnetForkBlock());
        vm.setEnv("AVANA_NETWORK", NETWORK);
        vm.setEnv("AVANA_CONFIG", string.concat(DIR, "/config.json"));
        _fresh();
    }

    /// @notice Every piece in turn, in one test: the step reads its pieces from the process environment, which tests
    /// running in parallel would share.
    function test_piecesOneAtATime() public {
        _oneCdpSpoke_proposesThatSpokeOnly();
        _cdpSide_bothSpokes_orEachInItsOwnFile();
        _lendSpokeAlreadyOnChain_proposesNothing();
        _unknownLabels_stop();
        _spokePieceWithoutTheHubAsset_stops();
        _hubAssetsPiece_listsOnlyWhatTheHubLacks();
        _noPieces_writesEverythingAsBefore();
        _sameFilesAsBeforeTheRewrite();
        _piecesTogetherEqualTheSingleRun();
    }

    /// @notice With no piece variable the step writes byte for byte the files step 06 wrote at d9ae27cd (before it
    /// parsed its config once), on three configs: the Lend Spoke already on USDC, a new Lend Spoke, and a debt asset the
    /// Hub lacks with a new Lend Spoke.
    function _sameFilesAsBeforeTheRewrite() private {
        string[2] memory files = ["aip-AvanaDeployment", "aip-AvanaFlashBorrowers"];
        for (uint256 k; k < 3; ++k) {
            _withNewAsset = k == 2;
            _newLend = k != 0;
            _fresh();
            _avanaRecord();
            _setPieces("", "", "", "");
            _before().run();
            string[2] memory was;
            for (uint256 i; i < 2; ++i) {
                was[i] = vm.readFile(_out(files[i]));
                vm.removeFile(_out(files[i]));
            }
            _script().run();
            for (uint256 i; i < 2; ++i) {
                assertEq(
                    vm.readFile(_out(files[i])), was[i], string.concat(files[i], " differs, config ", vm.toString(k))
                );
            }
        }
    }

    /// @notice On a new Lend Spoke and a Hub asset to add, the pieces run one by one (Hub assets, Lend Spoke, CDP
    /// Spokes, Guardian) write together exactly the actions of the single run, in the same order.
    function _piecesTogetherEqualTheSingleRun() private {
        _withNewAsset = true;
        _newLend = true;
        _fresh();
        _avanaRecord();
        AActions memory all = _piece("", "", "", "all");
        // The asset the Hub lacks goes first; the Spoke pieces after it then find it in the same AIP.
        AActions memory assets = _piece("hub-assets", "", "", "p1");
        AActions memory lend = _piece("hub-assets,lend-spokes", "", "", "p2");
        AActions memory cdp = _piece("hub-assets,cdp-spokes", "", "", "p3");
        AActions memory guardian = _piece("guardian", "", "", "p4");
        assertEq(abi.encode(assets.assetListings), abi.encode(all.assetListings), "Hub assets");
        assertEq(abi.encode(lend.assetListings), abi.encode(all.assetListings), "same asset with the Lend piece");
        assertEq(
            abi.encode(_concat(lend.spokeToAssetsAdditions, cdp.spokeToAssetsAdditions)),
            abi.encode(all.spokeToAssetsAdditions),
            "Spokes on assets"
        );
        assertEq(
            abi.encode(_concat(lend.reserveListings, cdp.reserveListings)), abi.encode(all.reserveListings), "reserves"
        );
        assertEq(abi.encode(cdp.liquidationConfigUpdates), abi.encode(all.liquidationConfigUpdates), "liquidation");
        assertEq(abi.encode(guardian.roleUpdates), abi.encode(all.roleUpdates), "role label");
        assertEq(abi.encode(guardian.roleMemberships), abi.encode(all.roleMemberships), "role holders");
        assertEq(
            abi.encode(guardian.targetFunctionRoleUpdates), abi.encode(all.targetFunctionRoleUpdates), "role targets"
        );
        assertEq(all.spokeConfigUpdates.length + all.reserveConfigUpdates.length + all.postCalls.length, 0);
        assertEq(all.assetConfigUpdates.length, 0, "nothing the pieces leave out");
        _runStep("flash-borrowers", "", "", "p5");
        assertFalse(vm.exists(_out("aip-AvanaDeployment-p5")), "the flash piece proposes nothing else");
        AActions memory flash =
            abi.decode(vm.parseJsonBytes(vm.readFile(_out("aip-AvanaFlashBorrowers-p5")), ".actions"), (AActions));
        AActions memory allFlash =
            abi.decode(vm.parseJsonBytes(vm.readFile(_out("aip-AvanaFlashBorrowers-all")), ".actions"), (AActions));
        assertEq(abi.encode(flash), abi.encode(allFlash), "flash borrowers");
    }

    function _avanaRecord() private {
        vm.writeFile(_out("avana"), string.concat('{"flashBorrowers":[', _q(makeAddr("flashLiquidator")), "]}"));
    }

    function _before() private returns (IPayloadStep s) {
        s = IPayloadStep(makeAddr(string.concat("payloadBefore#", vm.toString(_runs++))));
        vm.etch(
            address(s),
            vm.getDeployedCode(
                string.concat("AaveDeploymentPayloadBefore.sol:", type(AaveDeploymentPayloadBefore).name)
            )
        );
        vm.allowCheatcodes(address(s));
    }

    function _concat(
        ASpokeToAssetsAddition[] memory a,
        ASpokeToAssetsAddition[] memory b
    ) private pure returns (ASpokeToAssetsAddition[] memory c) {
        c = new ASpokeToAssetsAddition[](a.length + b.length);
        for (uint256 i; i < a.length; ++i) {
            c[i] = a[i];
        }
        for (uint256 i; i < b.length; ++i) {
            c[a.length + i] = b[i];
        }
    }

    function _concat(
        AReserveListing[] memory a,
        AReserveListing[] memory b
    ) private pure returns (AReserveListing[] memory c) {
        c = new AReserveListing[](a.length + b.length);
        for (uint256 i; i < a.length; ++i) {
            c[i] = a[i];
        }
        for (uint256 i; i < b.length; ++i) {
            c[a.length + i] = b[i];
        }
    }

    /// @notice With no piece variable the step writes the whole deployment, as the Sepolia path runs it: both CDP
    /// Spokes, the Guardian role, and an AvanaFlashBorrowers AIP only when a FlashLiquidator lacks the role.
    function _noPieces_writesEverythingAsBefore() private {
        _withNewAsset = false;
        _newLend = false;
        _fresh();
        vm.writeFile(_out("avana"), string.concat('{"flashBorrowers":[', _q(makeAddr("flashLiquidator")), "]}"));
        _runStep("", "", "", "");
        string memory json = vm.readFile(_out("aip-AvanaDeployment"));
        AActions memory a = abi.decode(vm.parseJsonBytes(json, ".actions"), (AActions));
        assertEq(a.assetListings.length, 0);
        assertEq(a.spokeToAssetsAdditions.length, 2, "both CDP Spokes; the Lend Spoke is on USDC already");
        assertEq(a.liquidationConfigUpdates.length, 2);
        assertGt(a.roleMemberships.length + a.roleUpdates.length + a.targetFunctionRoleUpdates.length, 0, "Guardian");
        AActions memory f =
            abi.decode(vm.parseJsonBytes(vm.readFile(_out("aip-AvanaFlashBorrowers")), ".actions"), (AActions));
        assertEq(f.postCalls.length, 1, "FLASH_BORROWER for the operator FlashLiquidator");
    }

    /// @notice One CDP Spoke, collateral side only: its USDC reserve (not borrowable), its draw cap on the Hub and the
    /// Main Spoke's liquidation configuration; nothing for the other CDP Spoke, the Lend Spoke, the Hub assets or the
    /// Guardian role.
    function _oneCdpSpoke_proposesThatSpokeOnly() private {
        AActions memory a = _piece("cdp-spokes", "", "avanaCdpA", "cdpA");
        assertEq(a.assetListings.length, 0, "no Hub asset");
        assertEq(a.roleUpdates.length + a.roleMemberships.length + a.targetFunctionRoleUpdates.length, 0, "no role");
        assertEq(a.spokeToAssetsAdditions.length, 1, "one Spoke");
        assertEq(a.spokeToAssetsAdditions[0].hub, CORE_HUB);
        assertEq(a.spokeToAssetsAdditions[0].spoke, cdpA);
        assertEq(a.spokeToAssetsAdditions[0].assets.length, 1);
        assertEq(a.spokeToAssetsAdditions[0].assets[0].underlying, USDC);
        assertEq(a.spokeToAssetsAdditions[0].assets[0].config.addCap, 0, "draw only");
        assertEq(a.spokeToAssetsAdditions[0].assets[0].config.drawCap, 1_000_000);
        assertEq(a.reserveListings.length, 1);
        assertEq(a.reserveListings[0].spoke, cdpA);
        assertEq(a.reserveListings[0].priceSource, USDC_FEED);
        assertFalse(a.reserveListings[0].config.borrowable, "a CDP debt reserve waits for enableDebtReserve");
        assertEq(a.liquidationConfigUpdates.length, 1);
        IAaveV4Spoke.LiquidationConfig memory main = IAaveV4Spoke(MAIN_SPOKE).getLiquidationConfig();
        assertEq(a.liquidationConfigUpdates[0].spoke, cdpA);
        assertEq(a.liquidationConfigUpdates[0].targetHealthFactor, main.targetHealthFactor, "Aave's own settings");
        assertEq(a.liquidationConfigUpdates[0].healthFactorForMaxBonus, main.healthFactorForMaxBonus);
        assertEq(a.liquidationConfigUpdates[0].liquidationBonusFactor, main.liquidationBonusFactor);
    }

    /// @notice Both CDP Spokes when none is named; each one alone writes its own file.
    function _cdpSide_bothSpokes_orEachInItsOwnFile() private {
        AActions memory both = _piece("cdp-spokes", "", "", "cdp");
        assertEq(both.spokeToAssetsAdditions.length, 2);
        assertEq(both.liquidationConfigUpdates.length, 2);
        AActions memory b = _piece("cdp-spokes", "core", "avanaCdpB", "cdpB");
        assertEq(b.spokeToAssetsAdditions.length, 1);
        assertEq(b.spokeToAssetsAdditions[0].spoke, cdpB);
        assertTrue(vm.exists(_out("aip-AvanaDeployment-cdp")), "the earlier piece's file is kept");
    }

    /// @notice The Lend Spoke already on USDC (Aave's Main Spoke): the piece has nothing to propose and writes no file.
    function _lendSpokeAlreadyOnChain_proposesNothing() private {
        _runStep("lend-spokes", "", "", "lend");
        assertFalse(vm.exists(_out("aip-AvanaDeployment-lend")), "nothing new, no AIP");
    }

    /// @notice A Spoke piece on a debt asset the Hub does not list stops, instead of writing a reserve Aave would reject.
    function _spokePieceWithoutTheHubAsset_stops() private {
        _withNewAsset = true;
        _fresh();
        _setPieces("cdp-spokes", "", "avanaCdpA", "x");
        IPayloadStep s = _script();
        vm.expectRevert();
        s.run();
    }

    /// @notice The Hub-assets piece lists only the asset the Hub lacks, with its rate curve and the treasury as fee
    /// receiver, and no Spoke; the Spoke piece then runs when the asset is in the same AIP.
    function _hubAssetsPiece_listsOnlyWhatTheHubLacks() private {
        _withNewAsset = true;
        _fresh();
        AActions memory a = _piece("hub-assets", "", "", "assets");
        assertEq(a.assetListings.length, 1, "USDC is on the Core Hub already");
        assertEq(a.assetListings[0].underlying, newAsset);
        assertEq(a.assetListings[0].hub, CORE_HUB);
        assertEq(a.assetListings[0].feeReceiver, TREASURY_SPOKE);
        assertEq(a.assetListings[0].irStrategy, CORE_IR_STRATEGY);
        assertEq(a.assetListings[0].irData.baseDrawnRate, 522);
        assertEq(a.spokeToAssetsAdditions.length + a.reserveListings.length, 0, "no Spoke");

        AActions memory both = _piece("hub-assets,cdp-spokes", "", "avanaCdpA", "assets-and-cdp");
        assertEq(both.assetListings.length, 1);
        assertEq(both.spokeToAssetsAdditions[0].assets.length, 2, "USDC and the new asset");
    }

    /// @notice A misspelt part, Hub or Spoke stops the run rather than leave a piece out.
    function _unknownLabels_stop() private {
        string[3][3] memory bad = [["cdp-spoke", "", ""], ["cdp-spokes", "coer", ""], ["cdp-spokes", "", "avanaCdpC"]];
        for (uint256 i; i < bad.length; ++i) {
            _setPieces(bad[i][0], bad[i][1], bad[i][2], "bad");
            IPayloadStep s = _script();
            vm.expectRevert();
            s.run();
        }
    }

    // ─── Helpers ───

    function _piece(
        string memory parts,
        string memory hubs,
        string memory spokes,
        string memory piece
    ) internal returns (AActions memory) {
        _runStep(parts, hubs, spokes, piece);
        string memory json = vm.readFile(_out(string.concat("aip-AvanaDeployment-", piece)));
        assertEq(vm.parseJsonAddress(json, ".executor"), AAVE_EXECUTOR);
        return abi.decode(vm.parseJsonBytes(json, ".actions"), (AActions));
    }

    function _runStep(
        string memory parts,
        string memory hubs,
        string memory spokes,
        string memory piece
    ) internal {
        _setPieces(parts, hubs, spokes, piece);
        _script().run();
    }

    function _setPieces(
        string memory parts,
        string memory hubs,
        string memory spokes,
        string memory piece
    ) internal {
        vm.setEnv("AVANA_PAYLOAD_PARTS", parts);
        vm.setEnv("AVANA_PAYLOAD_HUBS", hubs);
        vm.setEnv("AVANA_PAYLOAD_SPOKES", spokes);
        vm.setEnv("AVANA_PAYLOAD_PIECE", piece);
    }

    /// @dev The step at a new address each run (a script starts with empty storage); script contracts exceed EIP-170.
    /// A filtered `forge test` builds only src/ and what the matched tests import, so both payload contracts are
    /// imported above: without that their artifacts are never built and `vm.getDeployedCode` finds none.
    function _script() internal returns (IPayloadStep s) {
        s = IPayloadStep(makeAddr(string.concat("payloadStep#", vm.toString(_runs++))));
        vm.etch(
            address(s),
            vm.getDeployedCode(string.concat("06_AaveDeploymentPayload.s.sol:", type(AaveDeploymentPayload).name))
        );
        vm.allowCheatcodes(address(s));
    }

    function _fresh() internal {
        string memory root = string.concat(vm.projectRoot(), "/", DIR);
        if (vm.exists(root)) vm.removeDir(root, true);
        vm.createDir(root, true);
        vm.writeFile(string.concat(root, "/config.json"), _config());
    }

    function _out(
        string memory file
    ) internal view returns (string memory) {
        return string.concat(vm.projectRoot(), "/", DIR, "/", file, ".json");
    }

    function _q(
        address a
    ) internal pure returns (string memory) {
        return string.concat('"', vm.toString(a), '"');
    }

    function _config() internal view returns (string memory) {
        string memory aave = string.concat(
            string.concat('{"accessManager":', _q(AAVE_AUTHORITY), ',"governanceExecutor":', _q(AAVE_EXECUTOR)),
            string.concat(',"configEngine":', _q(address(0xC0FFEE)), ',"hubConfigurator":', _q(HUB_CONFIGURATOR)),
            string.concat(',"spokeConfigurator":', _q(SPOKE_CONFIGURATOR), ',"treasurySpoke":', _q(TREASURY_SPOKE)),
            string.concat(',"hubs":[{"label":"core","tier":3,"hub":', _q(CORE_HUB), '}],"irStrategies":{"core":'),
            string.concat(_q(CORE_IR_STRATEGY), '},"spokes":{"main":', _q(MAIN_SPOKE), ',"avanaCdpA":', _q(cdpA)),
            string.concat(',"avanaCdpB":', _q(cdpB), ',"avanaLend":', _q(lendNew), "}}")
        );
        string memory usdc = string.concat(
            '{"symbol":"USDC","token":',
            _q(USDC),
            ',"priceSource":',
            _q(USDC_FEED),
            ',"drawCap":1000000,"rateModel":{"optimalUsageBps":9000,"baseDrawnRateBps":522,',
            '"rateGrowthBeforeOptimalBps":400,"rateGrowthAfterOptimalBps":6000}}'
        );
        string memory extra = _withNewAsset
            ? string.concat(
                ',{"symbol":"NEW","token":',
                _q(newAsset),
                ',"priceSource":',
                _q(USDC_FEED),
                ',"drawCap":500000,"rateModel":{"optimalUsageBps":9000,"baseDrawnRateBps":522,',
                '"rateGrowthBeforeOptimalBps":400,"rateGrowthAfterOptimalBps":6000}}'
            )
            : "";
        string memory payload = string.concat(
            '{"guardianRole":502,"flashAcl":"',
            vm.toString(AAVE_V3_ACL_MANAGER),
            '","hubs":[{"label":"core","lendSpoke":"',
            _newLend ? "avanaLend" : "main",
            '","cdpSpokes":["avanaCdpA","avanaCdpB"]}],',
            '"debtAssets":[',
            usdc,
            extra,
            "]}"
        );
        string memory listing = string.concat(
            '{"spokes":[{"label":"avanaCdpA","referenceSpoke":',
            _q(MAIN_SPOKE),
            '},{"label":"avanaCdpB","referenceSpoke":',
            _q(MAIN_SPOKE),
            "}]}"
        );
        return string.concat(
            '{"network":"',
            NETWORK,
            '","chainId":1,"governance":{"aaveProtocolGuardian":',
            _q(protocolGuardian),
            '},"aave":',
            aave,
            ',"aavePayload":',
            payload,
            ',"listing":',
            listing,
            "}"
        );
    }
}
