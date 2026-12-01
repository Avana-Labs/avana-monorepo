import { parseAbi } from "viem"

/**
 * The Loop entry points of the AaveAdapter, the LoopHook's fee reads and the LoopExecutor's events, from
 * `contracts/src/interfaces/IAaveAdapter.sol`, `ILoopHook.sol` and `ILoopExecutor.sol`. Hand-written like the
 * borrow executor's adapter ABI until `@avana/protocol/abis` is regenerated from a build that carries them; the
 * structs mirror the Solidity field for field.
 */
const LOOP_STRUCTS = [
  "struct Step { uint128 borrowAmount; uint128 swapAmount; uint128 minSwapOut; uint160 sqrtPriceLimitX96; uint128 minLiquidityAdded; }",
  "struct Limits { uint256 maxFinalDebt; uint256 minHealthFactor; uint128 minTotalLiquidityAdded; uint48 deadline; }",
  "struct Totals { uint256 borrowed; uint256 swappedIn; uint256 swappedOut; uint256 repaid; uint256 refundedDebt; uint256 refundedOther; uint128 liquidityAdded; uint256 finalDebt; uint256 healthFactor; }",
  "struct Unwind { uint256 repayAmount; uint128 liquidity; uint128 amount0Min; uint128 amount1Min; uint128 minSwapOut; uint160 sqrtPriceLimitX96; uint256 maxFinalDebt; uint256 minHealthFactor; uint48 deadline; }",
  "struct UnwindTotals { uint256 flashed; uint256 premium; uint256 repaid; uint128 liquidityRemoved; uint256 swappedIn; uint256 swappedOut; uint256 refundedDebt; uint256 refundedOther; uint256 finalDebt; uint256 healthFactor; bool closed; }",
] as const

export const LOOP_ADAPTER_ABI = parseAbi([
  ...LOOP_STRUCTS,
  "function loop(bytes32 positionKey, address expectedHook, uint256 expectedMarket, uint256 reserveId, Step[] steps, Limits limits) returns (Totals totals)",
  "function deleverage(bytes32 positionKey, address expectedHook, uint256 expectedMarket, uint256 reserveId, Unwind params) returns (UnwindTotals totals)",
  "function close(bytes32 positionKey, address expectedHook, uint256 expectedMarket, uint256 reserveId, Unwind params) returns (UnwindTotals totals)",
  "error NotApprovedLoopHook(bytes32 pool, address hook)",
  "error NoLoopAuthorization(address caller)",
  "error UnexpectedLoopMarket(uint256 expectedMarket, uint256 actualMarket)",
])

/**
 * The LoopHook: the pool's fee, Uniswap Labs' StablePair (pegged pairs) or VolatilePair (other pairs) per `feeMode`.
 * Every swap in a block is priced from the price cached at the block's first swap, so `quoteFee` holds for the block.
 */
export const LOOP_HOOK_ABI = parseAbi([
  "function quoteFee(bytes32 pool, bool zeroForOne) view returns (uint24 fee)",
  "function feeMode(bytes32 pool) view returns (uint8 mode)",
  "function EXECUTOR() view returns (address executor)",
  "error IneligibleRange(bytes32 pool, uint256 marketId, int24 tickLower, int24 tickUpper)",
  "error InvalidFeePolicy(bytes32 pool)",
])

/** `ILoopHook.FeeMode`. */
export const LOOP_FEE_MODE = { None: 0, Stable: 1, Volatile: 2 } as const

/** The LoopExecutor: it runs loops, deleverages and closes and emits their totals. */
export const LOOP_EXECUTOR_ABI = parseAbi([
  ...LOOP_STRUCTS,
  "function MAX_STEPS() view returns (uint256 maxSteps)",
  "function HOOK() view returns (address hook)",
  "function FLASH_POOL() view returns (address pool)",
  "event LoopExecuted(address indexed wallet, bytes32 indexed positionKey, uint256 indexed marketId, uint256 reserveId, Totals totals)",
  "event UnwindExecuted(address indexed wallet, bytes32 indexed positionKey, uint256 indexed marketId, uint256 reserveId, UnwindTotals totals)",
  "error InvalidLimits()",
  "error InvalidStep()",
  "error InvalidUnwind()",
  "error SwapOutsideLimits()",
  "error TopUpMismatch(uint128 expectedMinimum, uint128 added, uint128 observed)",
  "error InsufficientProceeds(uint256 balance, uint256 owed)",
  "error FinalLimits(uint256 liquidityAdded, uint256 debt, uint256 healthFactor)",
  "error WrongPool(bytes32 pool)",
  "error UnsupportedDebtAsset(uint256 reserveId, address asset)",
  "error NothingToRepay(address account, uint256 reserveId)",
  "error OnlyAdapter()",
  "error InvalidFlashCallback()",
])

/** Aave V3 Pool: the unwind's flash-loan premium. */
export const AAVE_V3_POOL_PREMIUM_ABI = parseAbi(["function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)"])

/** v4 PoolManager `extsload`, for the pool's slot0 (StateLibrary layout). */
export const POOL_MANAGER_EXTSLOAD_ABI = parseAbi(["function extsload(bytes32 slot) view returns (bytes32 value)"])
