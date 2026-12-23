// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @title CollateralRiskMap
/// @notice The Aave V4 `collateralRisk` (bps of the drawn rate: a borrower pays drawn rate x (1 + risk)) of a
/// vault-token reserve, by its CDP Spoke's label and its pool's two token symbols (either order). On Aave's own scale
/// (Josue, 22 Dec 2026: Aave V4 configs use 10-80% of the rate), the same table as the Sandbox's premiums
/// (webapp app/lib/rates/collateral-risk.ts):
/// - stable pairs 1000 (USDC, USDT, DAI, USDS), 1200 with GHO or USDe; on a Loop Spoke 1200, 1500 with GHO or USDe;
/// - liquid staked ETH / WETH: wstETH, cbETH 1500, rETH 1800; BTC pairs: cbBTC-WBTC 1500, tBTC-WBTC 2000;
/// - blue chip: WETH-USDC, WETH-USDT 2500, WBTC-USDC, WBTC-WETH 3000 (Uniswap v2 Spokes: 3500, 3000, 3500, 3000);
/// - governance and DeFi: LINK 4000, UNI 4500, AAVE 5000;
/// - the local rehearsal's other pairs (GHO-WETH, wstETH-USDC/USDT, cbBTC, AERO, PEPE, THIN, AAVE-UNI).
/// @dev A pair with no entry reverts with its name, so no reserve gets a risk of zero by omission. Used by
/// `10_AaveListingPayload` (new listings) and `14_AaveCollateralRisk` (reserves listed before).
library CollateralRiskMap {
    /// @notice The collateral risk in bps of the pool `a`/`b` on the CDP Spoke `spokeLabel`.
    function riskBps(
        string memory spokeLabel,
        string memory a,
        string memory b
    ) internal pure returns (uint24 bps) {
        bps = _riskBps(_contains(spokeLabel, "Loop"), _startsWith(spokeLabel, "uniV2"), a, b);
        require(
            bps != 0,
            string.concat(
                "CollateralRiskMap: no collateral risk for ",
                a,
                "/",
                b,
                " on ",
                spokeLabel,
                ": add the pair to script/deploy/lib/CollateralRiskMap.sol"
            )
        );
    }

    function _riskBps(
        bool loop,
        bool v2,
        string memory a,
        string memory b
    ) private pure returns (uint24) {
        // Stable pairs.
        if (_stable(a) && _stable(b)) {
            bool newer = _is(a, "GHO") || _is(b, "GHO") || _is(a, "USDe") || _is(b, "USDe");
            if (loop) return newer ? 1500 : 1200;
            return newer ? 1200 : 1000;
        }
        // Liquid staked ETH and BTC.
        if (_pair(a, b, "wstETH", "WETH") || _pair(a, b, "cbETH", "WETH")) return 1500;
        if (_pair(a, b, "rETH", "WETH")) return 1800;
        if (_pair(a, b, "cbBTC", "WBTC")) return 1500;
        if (_pair(a, b, "tBTC", "WBTC")) return 2000;
        // Blue chip; a Uniswap v2 Spoke (full range only) as the Sandbox's uni-v2 pools.
        if (_pair(a, b, "WETH", "USDC")) return v2 ? 3500 : 2500;
        if (_pair(a, b, "WETH", "USDT")) return v2 ? 3000 : 2500;
        if (_pair(a, b, "WBTC", "USDC")) return v2 ? 3500 : 3000;
        if (_pair(a, b, "WBTC", "WETH")) return 3000;
        if (_pair(a, b, "cbBTC", "USDC") || _pair(a, b, "cbBTC", "WETH")) return 3000;
        if (_pair(a, b, "wstETH", "USDC") || _pair(a, b, "wstETH", "USDT") || _pair(a, b, "GHO", "WETH")) return 2500;
        // Governance and DeFi.
        if (_pair(a, b, "LINK", "WETH")) return 4000;
        if (_pair(a, b, "LINK", "USDC") || _pair(a, b, "LINK", "USDT")) return 4000;
        if (_pair(a, b, "UNI", "WETH")) return 4500;
        if (_pair(a, b, "AAVE", "WETH") || _pair(a, b, "AAVE", "UNI")) return 5000;
        if (_pair(a, b, "AERO", "USDC")) return 5000;
        // Meme and thin pools (local rehearsal).
        if (_pair(a, b, "PEPE", "USDC") || _pair(a, b, "WBTC", "PEPE") || _pair(a, b, "THIN", "USDC")) return 5000;
        return 0;
    }

    function _stable(
        string memory s
    ) private pure returns (bool) {
        return _is(s, "USDC") || _is(s, "USDT") || _is(s, "DAI") || _is(s, "USDS") || _is(s, "GHO") || _is(s, "USDe");
    }

    function _pair(
        string memory a,
        string memory b,
        string memory x,
        string memory y
    ) private pure returns (bool) {
        return (_is(a, x) && _is(b, y)) || (_is(a, y) && _is(b, x));
    }

    function _is(
        string memory a,
        string memory b
    ) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _startsWith(
        string memory s,
        string memory p
    ) private pure returns (bool) {
        bytes memory a = bytes(s);
        bytes memory b = bytes(p);
        if (b.length > a.length) return false;
        for (uint256 i = 0; i < b.length; ++i) {
            if (a[i] != b[i]) return false;
        }
        return true;
    }

    function _contains(
        string memory s,
        string memory p
    ) private pure returns (bool) {
        bytes memory a = bytes(s);
        bytes memory b = bytes(p);
        if (b.length > a.length) return false;
        for (uint256 i = 0; i + b.length <= a.length; ++i) {
            bool hit = true;
            for (uint256 j = 0; j < b.length; ++j) {
                if (a[i + j] != b[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) return true;
        }
        return false;
    }
}
