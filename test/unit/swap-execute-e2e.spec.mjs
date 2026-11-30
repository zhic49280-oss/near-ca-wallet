import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createEvmSignerCapability } from '../../src/chains/evm/signer.mjs';
import { createEvmCallAdapter } from '../../src/chains/evm/adapter.mjs';
import { executeEvmContractCallOnChain } from '../../src/domain/send/evm-call.mjs';
import { planSameChainSwapExecution } from '../../src/domain/swap/route-plan.mjs';
import { assessSwapRisk, isSwapHighSlippage } from '../../src/domain/swap/preflight.mjs';
import { buildSwapQuoteView } from '../../src/domain/swap/quote-view.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

// 公开测试向量私钥（0x46 重复），地址 0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F。
const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const ROUTER = '0x2626664c2603336E57B271c5C0b26F421741e481';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_ETH = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const BASE_CHAIN_ID = 8453;

const fromToken = { assetId: 'base:ETH', blockchain: 'base', symbol: 'ETH', contractAddress: BASE_ETH, decimals: 18 };
const toToken = { assetId: 'base:USDC', blockchain: 'base', symbol: 'USDC', contractAddress: BASE_USDC, decimals: 6 };
const amountRaw = '10000000000000000'; // 0.01 ETH

function makeProvider({ estimate = 210000n, nonce = 3 } = {}) {
  const state = { broadcasts: [], estimates: [] };
  return {
    state,
    async getNetwork() { return { chainId: BigInt(BASE_CHAIN_ID), name: 'base' }; },
    async getBlockNumber() { return 20; },
    async getTransactionCount() { const n = nonce; state.nonce = n; return n; },
    async getFeeData() { return { maxFeePerGas: 40n, maxPriorityFeePerGas: 1n }; },
    async estimateGas(tx) { state.estimates.push(tx); return estimate; },
    async broadcastTransaction(raw) { state.broadcasts.push(raw); return { hash: ethers.keccak256(raw) }; }
  };
}

function buildSwapCalldata({ minOutRaw }) {
  const iface = new ethers.Interface([
    'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)'
  ]);
  return iface.encodeFunctionData('exactInputSingle', [{
    tokenIn: BASE_ETH,
    tokenOut: BASE_USDC,
    fee: 500,
    recipient: TEST_ADDRESS,
    amountIn: amountRaw,
    amountOutMinimum: minOutRaw,
    sqrtPriceLimitX96: 0
  }]);
}

describe('swap execution end-to-end (Domain plan → Chains signer/adapter → real signature)', () => {
  it('signs a real Base swap tx with the local private key and broadcasts recoverable bytes', async () => {
    // 1) Domain 决策：同链 EVM 聚合路由 + 风险边界 + 滑点下限（已知答案）。
    const quote = { routeSource: 'kyber', routeData: { routeSummary: { amountIn: amountRaw } }, amountOut: '24325000' };
    const plan = planSameChainSwapExecution({ quote, fromToken, toToken });
    expect(plan).toMatchObject({ branch: 'evm', blockedCode: null, useProvidedQuote: true, useRefPath: false });

    const slippageBps = 350;
    expect(isSwapHighSlippage(slippageBps)).toBe(true);
    const risk = assessSwapRisk({ impact: { level: 'high', pct: 6.4 }, slippageBps });
    expect(risk).toMatchObject({ needsConfirm: true, highSlippage: true, criticalImpact: false });

    const view = buildSwapQuoteView({
      quote,
      toToken,
      gasReserveInfo: null,
      amountIn: 0.01,
      grossOutNum: 24.325,
      fromSymbol: 'ETH'
    }, { formatBal: (n, d) => Number(n).toFixed(d), formatUsd: (n) => `$${n.toFixed(2)}` });
    expect(view.amountOutText).toBe('24.325000');

    // 下限 = 24.325 USDC 原始单位 24325000 × (10000 - 350) / 10000 = 23473625（6 位）。
    const minOutRaw = String(BigInt(quote.amountOut) * BigInt(10000 - slippageBps) / 10000n);
    expect(minOutRaw).toBe('23473625');
    const data = buildSwapCalldata({ minOutRaw });

    // 2) Chains 边界：把钱包解析为不透明签名能力，再组装可注入适配器。
    const capability = createEvmSignerCapability({
      wallet: { evmPrivateKey: TEST_PK, evmAddress: TEST_ADDRESS },
      ethers,
      mode: 'local'
    });
    expect(capability.fromAddress).toBe(TEST_ADDRESS);
    expect(capability.mode).toBe('local');
    expect('evmPrivateKey' in capability).toBe(false);

    const provider = makeProvider();
    const adapter = createEvmCallAdapter({
      ethers,
      capability,
      chainKey: 'base',
      chainId: BASE_CHAIN_ID,
      explorerBase: 'https://basescan.org/tx/',
      runWithProvider: async (task) => task(provider),
      getReceipt: async (txHash) => {
        const raw = provider.state.broadcasts.find((item) => ethers.keccak256(item) === txHash);
        return raw ? { status: '0x1', blockNumber: 21 } : null;
      },
      sleep: async () => {}
    });

    // 3) Domain 用例编排（approve 不需要，原生 ETH 入金）。
    const result = await executeEvmContractCallOnChain({
      adapter,
      to: ROUTER,
      data,
      value: amountRaw
    });

    expect(provider.state.broadcasts).toHaveLength(1);
    const rawTx = provider.state.broadcasts[0];
    expect(result.txHash).toBe(ethers.keccak256(rawTx));
    expect(result.explorerUrl).toBe(`https://basescan.org/tx/${result.txHash}`);

    // 4) 广播出的原始字节必须能被链上复原成同一个签名者。
    const parsed = ethers.Transaction.from(rawTx);
    expect(parsed.chainId).toBe(BigInt(BASE_CHAIN_ID));
    expect(parsed.to).toBe(ROUTER);
    expect(parsed.data).toBe(data);
    expect(parsed.value).toBe(BigInt(amountRaw));
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(ethers.recoverAddress(parsed.unsignedHash, parsed.signature)).toBe(TEST_ADDRESS);
    // 本地私钥路径 gas 估算放大 20%（210000 → 252000），与旧层一致。
    expect(parsed.gasLimit).toBe(252000n);
  });

  it('fails closed without a real signer instead of fabricating a swap success', async () => {
    expect(() => createEvmSignerCapability({ wallet: { evmPrivateKey: '', evmAddress: TEST_ADDRESS }, ethers, mode: 'local' }))
      .toThrowError(/EVM_PRIVATE_KEY_REQUIRED|private key/i);
    expect(() => createEvmSignerCapability({ wallet: { evmPrivateKey: '', evmAddress: TEST_ADDRESS }, ethers, mode: 'mpc' }))
      .toThrowError(/EVM_SIGNER_REQUIRED|MPC/i);
  });
});
