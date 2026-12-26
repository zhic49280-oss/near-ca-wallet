import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · 多链 Earn 持仓查询与退出执行（Aave V3 / ERC-4626 / Ethena sUSDe / Jupiter DAO / LST 极速退出）。
// 不依赖 Domain / UI；Domain 规划与错误文案表经 ports 注入。
import { say } from './errors.ts';

/** 通用对象形状（注入端口返回的链上/规划结果）。 */
type EarnRecord = Record<string, unknown>;

/** 钱包记录（只读取签名凭据/地址字段）。 */
interface EarnWallet {
  evmPrivateKey?: unknown;
  evmAddress?: unknown;
  mpcEvmAddress?: unknown;
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nearPublicKey?: unknown;
  nearPrivateKey?: unknown;
  solAddress?: unknown;
  solPrivateSeedHex?: unknown;
  [field: string]: unknown;
}

/** Earn 错误描述端口。 */
interface EarnErrorsPort {
  describeEarnError?: (err: unknown, translate: unknown, ctx: EarnRecord) => unknown;
  [field: string]: unknown;
}

/** ethers 动态库面（浏览器全局注入）。 */
interface EarnEthersInterface {
  encodeFunctionData: (methodName: string, args: unknown[]) => string;
}

interface EarnEthersLib {
  MaxUint256: unknown;
  Interface: new (abi: string[]) => EarnEthersInterface;
}

/** Earn 兑换规划端口。 */
interface EarnRedeemPort {
  planAaveWithdraw: (params: EarnRecord) => EarnRecord;
  assertEarnEvmGas: (params: EarnRecord) => void;
  planErc4626Redeem: (params: EarnRecord) => EarnRecord;
  [field: string]: unknown;
}

/** Earn 退出规划端口（Jupiter DAO / LST / Rhea）。 */
interface EarnExitPort {
  JUPITER_DAO_VOTER_PROGRAM_ID: unknown;
  JUPITER_DAO_LOCKER_ADDRESS: unknown;
  JUPITER_JUP_MINT: unknown;
  planJupiterDaoExit: (params: EarnRecord) => EarnRecord;
  planLiquidStakeExit: (params: EarnRecord) => EarnRecord;
  [field: string]: unknown;
}

/** 多链持仓整形端口。 */
interface EarnPositionsPort {
  shapeEvmStakingPositions: (params: EarnRecord) => unknown;
  [field: string]: unknown;
}

function localizeEarnError(earnErrors: EarnErrorsPort | null | undefined, err: unknown, t: unknown, ctx: EarnRecord = {}): unknown {
  if (!err || !(err as { code?: unknown }).code) return err;
  const mapped = earnErrors && typeof earnErrors.describeEarnError === 'function'
    ? earnErrors.describeEarnError(err, t, ctx)
    : null;
  return mapped ? new Error(mapped as string) : err;
}

function hasEvmSigningCreds(wallet: EarnWallet): boolean {
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  return Boolean(wallet.evmPrivateKey || hasNearMpc);
}

/** Aave V3 借贷池提取本息。 */
export async function executeWithdrawFromAaveV3({
  wallet,
  poolId,
  amount = 'max',
  findPool,
  earnRedeem,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  gasBuffers,
  getEthersLib,
  resolveEvmSender,
  sendEvmContractCall,
  translate
}: {
  wallet?: EarnWallet | null;
  poolId?: unknown;
  amount?: unknown;
  findPool?: (poolId: unknown) => EarnRecord | null;
  earnRedeem?: EarnRedeemPort | null;
  earnErrors?: EarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: unknown) => number) | null;
  gasBuffers?: Record<string, number>;
  getEthersLib?: (() => EarnEthersLib | null) | null;
  resolveEvmSender?: ((wallet: unknown, ethersLib: unknown) => string) | null;
  sendEvmContractCall?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  translate?: unknown;
} = {}): Promise<EarnRecord> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const pool = findPool!(poolId);
  if (!pool || !pool.isAaveV3) throw new Error(say(translate, '未找到对应的 Aave V3 借贷池', 'Aave V3 pool not found'));
  await ensureSigningKeys!(wallet);
  if (!hasEvmSigningCreds(wallet)) {
    throw new Error(say(translate, 'EVM 签名凭据不可用', 'EVM signing credentials unavailable'));
  }
  let plan;
  try {
    plan = earnRedeem!.planAaveWithdraw({
      pool,
      amount,
      chainBalance: resolveChainBalance!(wallet, pool.chain),
      minGas: gasBuffers![pool.chain as string] || 0.001
    });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate, {
      evm: true,
      chainLabel: pool.chainLabel,
      amountMessage: say(translate, '请输入有效的提取数量', 'Enter a valid withdraw amount')
    });
  }
  const ethersLib = getEthersLib!();
  if (!ethersLib) throw new Error(say(translate, 'EVM 签名库不可用', 'EVM signer library unavailable'));
  const evmSender = resolveEvmSender!(wallet, ethersLib);
  const rawAmt = plan.isMax ? ethersLib.MaxUint256 : plan.rawAmount;
  const iface = new ethersLib.Interface(['function withdraw(address asset, uint256 amount, address to) returns (uint256)']);
  const data = iface.encodeFunctionData('withdraw', [pool.tokenContract, rawAmt, evmSender]);
  const res = await sendEvmContractCall!({ wallet, chainKey: pool.chain, to: pool.contract, data, value: '0' });
  return { ...res, poolId: pool.id };
}

/** 批量读取用户在 EVM / Arc / HyperEVM 上的活跃理财与质押持仓。 */
export async function fetchEvmAccountStakingPositions({
  wallet,
  earnPositions,
  findPool,
  multicall3Address,
  encodeMulticall3Aggregate3,
  decodeMulticall3Aggregate3Result,
  sliceEvmUint256WordHex,
  callEvmRpc,
  ethReadCall,
  translate
}: {
  wallet?: EarnWallet | null;
  earnPositions?: EarnPositionsPort | null;
  findPool?: (poolId: unknown) => EarnRecord | null;
  multicall3Address?: unknown;
  encodeMulticall3Aggregate3?: ((calls: EarnRecord[]) => unknown) | null;
  decodeMulticall3Aggregate3Result?: ((hex: string) => Array<{ success?: unknown; returnData?: unknown }> | null) | null;
  sliceEvmUint256WordHex?: ((hex: unknown, index: number) => unknown) | null;
  callEvmRpc?: ((chainKey: string, payload: EarnRecord, timeoutMs: number) => Promise<{ result?: unknown } | null>) | null;
  ethReadCall?: ((chainKey: string, to: unknown, data: unknown, timeoutMs: number) => Promise<unknown>) | null;
  translate?: unknown;
} = {}): Promise<unknown> {
  const evmAddr = wallet && (wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress) : (wallet.mpcEvmAddress || wallet.evmAddress));
  if (!evmAddr || !/^0x[0-9a-fA-F]{40}$/.test(String(evmAddr))) return [];
  const paddedAddr = String(evmAddr).toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const balCallData = '0x70a08231' + paddedAddr;

  const ethCalls = [
    { target: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', allowFailure: true, callData: balCallData },
    { target: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', allowFailure: true, callData: balCallData },
    { target: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', allowFailure: true, callData: balCallData },
    { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: balCallData },
    { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: '0x01320fe2' + paddedAddr },
    { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: '0x35269315' }
  ];

  const [ethMcRes, baseRes, arbRes, arcRes, hypeRes] = await Promise.all([
    callEvmRpc!(
      'eth',
      { jsonrpc: '2.0', id: 'evm_pos_eth', method: 'eth_call', params: [{ to: multicall3Address, data: encodeMulticall3Aggregate3!(ethCalls) }, 'latest'] },
      6000
    ).catch(() => null),
    ethReadCall!('base', '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', balCallData, 5500).catch(() => null),
    ethReadCall!('arb', '0x724dc807b04555b71Ed48a6896b6F41593b8C637', balCallData, 5500).catch(() => null),
    ethReadCall!('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', balCallData, 5500).catch(() => null),
    ethReadCall!('hype', '0xfD739d4e423301CE9385c1fb8850539D657C296D', balCallData, 5500).catch(() => null)
  ]);

  const decodedEth = ethMcRes && typeof ethMcRes.result === 'string' ? decodeMulticall3Aggregate3Result!(ethMcRes.result) : null;
  const word = (entry: { success?: unknown; returnData?: unknown } | null | undefined, index = 0) => (entry && entry.success ? sliceEvmUint256WordHex!(entry.returnData, index) : null);
  const singleWord = (res: unknown) => (res ? sliceEvmUint256WordHex!(res, 0) : null);
  const eth = decodedEth && decodedEth.length >= 4
    ? {
      stEthRaw: word(decodedEth[0]),
      aEthUsdcRaw: word(decodedEth[1]),
      aEthWethRaw: word(decodedEth[2]),
      susdeSharesRaw: word(decodedEth[3]) || '0',
      cooldownEnd: decodedEth[4] && decodedEth[4].success ? Number(sliceEvmUint256WordHex!(decodedEth[4].returnData, 0)) : 0,
      underlyingCooldownRaw: word(decodedEth[4], 1) || '0',
      cooldownDuration: decodedEth[5] && decodedEth[5].success ? Number(sliceEvmUint256WordHex!(decodedEth[5].returnData, 0)) : 604800
    }
    : null;

  return earnPositions!.shapeEvmStakingPositions({
    eth,
    baseAaveRaw: singleWord(baseRes),
    arbAaveRaw: singleWord(arbRes),
    arcSharesRaw: singleWord(arcRes),
    hypeRaw: singleWord(hypeRes),
    resolvePool: (id: unknown) => findPool!(id),
    nowSec: Math.floor(Date.now() / 1000),
    t: translate
  });
}

/** EVM / Arc ERC-4626 金库赎回（支持 Steakhouse Prime 与 Ethena sUSDe 冷却流程）。 */
export async function executeRedeemErc4626Vault({
  wallet,
  poolId,
  shares = 'max',
  mode = 'auto',
  findPool,
  earnRedeem,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  gasBuffers,
  getEthersLib,
  resolveEvmSender,
  ethReadCall,
  sliceEvmUint256WordHex,
  sendEvmContractCall,
  translate
}: {
  wallet?: EarnWallet | null;
  poolId?: unknown;
  shares?: unknown;
  mode?: string;
  findPool?: (poolId: unknown) => EarnRecord | null;
  earnRedeem?: EarnRedeemPort | null;
  earnErrors?: EarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: unknown) => number) | null;
  gasBuffers?: Record<string, number>;
  getEthersLib?: (() => EarnEthersLib | null) | null;
  resolveEvmSender?: ((wallet: unknown, ethersLib?: unknown) => string) | null;
  ethReadCall?: ((chainKey: unknown, to: unknown, data: unknown, timeoutMs: number) => Promise<unknown>) | null;
  sliceEvmUint256WordHex?: ((hex: unknown, index: number) => unknown) | null;
  sendEvmContractCall?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  translate?: unknown;
} = {}): Promise<EarnRecord> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const pool = findPool!(poolId);
  if (!pool || !pool.isErc4626) throw new Error(say(translate, '未找到对应的 ERC-4626 理财金库', 'ERC-4626 vault pool not found'));
  await ensureSigningKeys!(wallet);
  if (!hasEvmSigningCreds(wallet)) {
    throw new Error(say(translate, 'EVM 签名凭据不可用', 'EVM signing credentials unavailable'));
  }
  try {
    earnRedeem!.assertEarnEvmGas({
      pool,
      chainBalance: resolveChainBalance!(wallet, pool.chain),
      minGas: gasBuffers![pool.chain as string] || 0.001
    });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate, { evm: true, chainLabel: pool.chainLabel });
  }
  const ethersLib = getEthersLib!();
  if (!ethersLib) throw new Error(say(translate, 'EVM 签名库 ethers 不可用', 'EVM signer library unavailable'));
  const evmSender = resolveEvmSender!(wallet, ethersLib);

  const paddedSender = evmSender.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const balHex = await ethReadCall!(pool.chain, pool.contract, '0x70a08231' + paddedSender, 6000);
  const currentSharesRaw = balHex ? sliceEvmUint256WordHex!(balHex, 0) : '0';

  let cooldown = null;
  let ethenaIface = null;
  if (pool.id === 'ethena_susde') {
    ethenaIface = new ethersLib.Interface([
      'function cooldownDuration() view returns (uint24)',
      'function cooldowns(address) view returns (uint104 cooldownEnd, uint152 underlyingAmount)',
      'function cooldownShares(uint256 shares) returns (uint256 assets)',
      'function unstake(address receiver)',
      'function redeem(uint256 shares, address receiver, address _owner) returns (uint256 assets)'
    ]);
    const [cdDurHex, cdStateHex] = await Promise.all([
      ethReadCall!(pool.chain, pool.contract, ethenaIface.encodeFunctionData('cooldownDuration', []), 5500),
      ethReadCall!(pool.chain, pool.contract, ethenaIface.encodeFunctionData('cooldowns', [evmSender]), 5500)
    ]);
    cooldown = {
      duration: cdDurHex ? Number(sliceEvmUint256WordHex!(cdDurHex, 0)) : 604800,
      end: cdStateHex ? Number(sliceEvmUint256WordHex!(cdStateHex, 0)) : 0,
      underlyingRaw: cdStateHex ? sliceEvmUint256WordHex!(cdStateHex, 1) : '0'
    };
  }

  let plan;
  try {
    plan = earnRedeem!.planErc4626Redeem({
      pool, shares, currentSharesRaw, mode, cooldown, nowSec: Math.floor(Date.now() / 1000)
    });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }

  let data;
  if (plan.op === 'unstake') {
    data = ethenaIface!.encodeFunctionData('unstake', [evmSender]);
  } else if (plan.op === 'cooldownShares') {
    data = ethenaIface!.encodeFunctionData('cooldownShares', [plan.sharesRaw]);
  } else {
    const erc4626Iface = new ethersLib.Interface([
      'function redeem(uint256 shares, address receiver, address owner) returns (uint256 assets)'
    ]);
    data = erc4626Iface.encodeFunctionData('redeem', [plan.sharesRaw, evmSender, evmSender]);
  }
  const res = await sendEvmContractCall!({ wallet, chainKey: pool.chain, to: pool.contract, data, value: '0' });
  return { ...res, poolId: pool.id, step: plan.step };
}

/** Jupiter DAO 解锁与提取 JUP。 */
export async function executeUnstakeJupiterDao({
  wallet,
  action = 'auto',
  earnExit,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  gasBuffers,
  splTokenProgramId,
  findSolanaPdaAsync,
  base58Decode,
  base64ToBytes,
  hexToBytes,
  decodeU64LE,
  callSolanaRpc,
  buildAndBroadcastSolanaInstructions,
  translate
}: {
  wallet?: EarnWallet | null;
  action?: string;
  earnExit?: EarnExitPort | null;
  earnErrors?: EarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => number) | null;
  gasBuffers?: Record<string, number>;
  splTokenProgramId?: string;
  findSolanaPdaAsync?: ((seeds: Uint8Array[], programId: Uint8Array) => Promise<{ address: unknown; bytes: unknown }>) | null;
  base58Decode?: ((text: unknown) => Uint8Array) | null;
  base64ToBytes?: ((b64: string) => Uint8Array) | null;
  hexToBytes?: ((hex: string) => Uint8Array) | null;
  decodeU64LE?: ((bytes: Uint8Array, offset: number) => bigint) | null;
  callSolanaRpc?: ((method: string, params: unknown[], timeoutMs: number) => Promise<{ value?: { data?: unknown[] } } | null>) | null;
  buildAndBroadcastSolanaInstructions?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  translate?: unknown;
} = {}): Promise<EarnRecord> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  await ensureSigningKeys!(wallet);
  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
  if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
    throw new Error(say(translate, 'Solana 签名凭据不可用', 'Solana signing credentials unavailable'));
  }
  const solGas = resolveChainBalance!(wallet, 'sol');
  if (solGas < gasBuffers!.sol) {
    throw new Error(say(translate, `SOL 余额不足以支付交易费 (当前: ${solGas.toFixed(4)} SOL)`, `Insufficient SOL for gas (Available: ${solGas.toFixed(4)} SOL)`));
  }

  const ownerStr = wallet.solAddress;
  const voterProgId = earnExit!.JUPITER_DAO_VOTER_PROGRAM_ID;
  const lockerStr = earnExit!.JUPITER_DAO_LOCKER_ADDRESS;
  const jupMintStr = earnExit!.JUPITER_JUP_MINT;
  const ataProg = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const sysProg = '11111111111111111111111111111111';

  const escrowPda = await findSolanaPdaAsync!(
    [new TextEncoder().encode('Escrow'), base58Decode!(lockerStr), base58Decode!(ownerStr)],
    base58Decode!(voterProgId)
  );
  const escrowInfo = await callSolanaRpc!('getAccountInfo', [escrowPda.address, { encoding: 'base64' }], 6000);
  if (!escrowInfo || !escrowInfo.value || !escrowInfo.value.data || !escrowInfo.value.data[0]) {
    throw new Error(say(translate, '未找到您的 Jupiter DAO 锁仓账户', 'Jupiter DAO escrow account not found'));
  }
  const buf = base64ToBytes!(String(escrowInfo.value!.data![0]));
  if (buf.length < 162) {
    throw new Error(say(translate, 'Jupiter DAO Escrow 账户数据长度异常', 'Invalid Jupiter DAO escrow account data'));
  }
  const amountRaw = decodeU64LE!(buf, 105);
  const escrowEndsAtSec = Number(BigInt.asIntN(64, decodeU64LE!(buf, 121)));
  const isMaxLock = buf[161] === 1;

  let plan;
  try {
    plan = earnExit!.planJupiterDaoExit({
      action, amountRaw: amountRaw.toString(), escrowEndsAtSec, isMaxLock, nowSec: Math.floor(Date.now() / 1000)
    });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }

  const instructions = [];
  if (plan.step === 'cooldown_started') {
    instructions.push({
      programId: voterProgId,
      keys: [
        { pubkey: lockerStr, isSigner: false, isWritable: false },
        { pubkey: escrowPda.address, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: true, isWritable: false }
      ],
      data: hexToBytes!('a39da184b36b7f8f00')
    });
  } else {
    const [escrowTokensPda, destTokensPda] = await Promise.all([
      findSolanaPdaAsync!([escrowPda.bytes as Uint8Array, base58Decode!(splTokenProgramId), base58Decode!(jupMintStr)], base58Decode!(ataProg)),
      findSolanaPdaAsync!([base58Decode!(ownerStr), base58Decode!(splTokenProgramId), base58Decode!(jupMintStr)], base58Decode!(ataProg))
    ]);
    instructions.push({
      programId: ataProg,
      keys: [
        { pubkey: ownerStr, isSigner: true, isWritable: true },
        { pubkey: destTokensPda.address, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: false, isWritable: false },
        { pubkey: jupMintStr, isSigner: false, isWritable: false },
        { pubkey: sysProg, isSigner: false, isWritable: false },
        { pubkey: splTokenProgramId, isSigner: false, isWritable: false }
      ],
      data: new Uint8Array([1])
    });
    instructions.push({
      programId: voterProgId,
      keys: [
        { pubkey: lockerStr, isSigner: false, isWritable: true },
        { pubkey: escrowPda.address, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: true, isWritable: false },
        { pubkey: escrowTokensPda.address, isSigner: false, isWritable: true },
        { pubkey: destTokensPda.address, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: true, isWritable: true },
        { pubkey: splTokenProgramId, isSigner: false, isWritable: false }
      ],
      data: hexToBytes!('b712469c946da122')
    });
  }
  const res = await buildAndBroadcastSolanaInstructions!({ wallet, instructions });
  return { ...res, poolId: 'jupiter_jup', step: plan.step };
}

/** 流动性质押代币极速退出（NEAR Ref / Solana Jupiter / EVM DEX）。 */
export async function executeExitLiquidStakingToken({
  wallet,
  poolId,
  amount,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  findPool,
  earnExit,
  earnErrors,
  ensureSigningKeys,
  resolveEvmSender,
  quoteNearRefFinanceSwap,
  executeNearRefFinanceSwap,
  quoteSolanaJupiterSwap,
  executeSolanaJupiterSwap,
  wsolMint,
  quoteEvmDexSwap,
  executeEvmDexSwap,
  nativeEvmSentinel,
  translate
}: {
  wallet?: EarnWallet | null;
  poolId?: unknown;
  amount?: unknown;
  slippageBps?: unknown;
  findPool?: (poolId: unknown) => EarnRecord | null;
  earnExit?: EarnExitPort | null;
  earnErrors?: EarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveEvmSender?: (wallet: unknown) => unknown;
  quoteNearRefFinanceSwap?: ((params: EarnRecord) => Promise<EarnRecord | null>) | null;
  executeNearRefFinanceSwap?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  quoteSolanaJupiterSwap?: ((params: EarnRecord) => Promise<unknown>) | null;
  executeSolanaJupiterSwap?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  wsolMint?: unknown;
  quoteEvmDexSwap?: ((params: EarnRecord) => Promise<EarnRecord | null>) | null;
  executeEvmDexSwap?: ((params: EarnRecord) => Promise<EarnRecord>) | null;
  nativeEvmSentinel?: unknown;
  translate?: unknown;
} = {}): Promise<EarnRecord> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const pool = findPool!(poolId);
  if (!pool) throw new Error(say(translate, `未找到质押池: ${poolId}`, `Staking pool not found: ${poolId}`));
  let plan;
  try {
    plan = earnExit!.planLiquidStakeExit({ pool, amount, slippageBps });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate, {
      unsupportedMessage: pool.chain === 'near'
        ? say(translate, '该 NEAR 池暂不支持一键兑换退出', 'Instant swap exit unsupported for this NEAR pool')
        : say(translate, '该质押池不支持此退出方式', 'Exit not supported for this pool')
    });
  }
  await ensureSigningKeys!(wallet);

  if (plan.venue === 'near-ref') {
    const q = await quoteNearRefFinanceSwap!({ tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps });
    if (!q || !q.ok) throw new Error(((q && q.error) as string) || say(translate, 'Ref Finance 退出报价失败', 'Ref Finance exit quote failed'));
    const res = await executeNearRefFinanceSwap!({
      wallet, routeData: q.routeData, actions: q.actions, poolIds: q.poolIds, minAmountOut: q.minAmountOut,
      tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps,
      inputDecimals: plan.decimals, tokenSymbol: pool.outSymbol || 'LST'
    });
    return { ...res, poolId: pool.id };
  }

  if (plan.venue === 'sol-jupiter') {
    const quote = await quoteSolanaJupiterSwap!({
      inputMint: plan.inputMint, outputMint: wsolMint, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps, platformFeeBps: 0
    });
    const res = await executeSolanaJupiterSwap!({
      wallet, quoteResponse: quote, wrapAndUnwrapSol: true, inputDecimals: plan.decimals
    });
    return { ...res, poolId: pool.id };
  }

  const evmSender = resolveEvmSender!(wallet);
  const q = await quoteEvmDexSwap!({
    chainKey: plan.chain, srcToken: plan.srcToken, destToken: nativeEvmSentinel,
    amountRaw: plan.amountRaw, srcDecimals: plan.decimals, destDecimals: 18,
    slippageBps: plan.slippageBps, feeBps: 0, fromAddress: evmSender
  });
  if (!q || !q.ok) throw new Error(((q && q.error) as string) || say(translate, 'EVM 退出报价失败', 'EVM exit quote failed'));
  const res = await executeEvmDexSwap!({
    wallet, chainKey: plan.chain, routeSource: q.routeSource, routeData: q.routeData,
    srcToken: plan.srcToken, destToken: nativeEvmSentinel, amountRaw: plan.amountRaw,
    srcDecimals: plan.decimals, slippageBps: plan.slippageBps, feeBps: 0
  });
  return { ...res, poolId: pool.id };
}
