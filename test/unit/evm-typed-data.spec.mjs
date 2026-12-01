import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { flattenEvmCallSteps } from '../../src/chains/evm/call.mjs';
import {
  normalizeEvmTypedDataTypes,
  shapeEvmTypedDataSignature,
  signEvmTypedData,
  signEvmTypedDataLocal,
  signEvmTypedDataWithMpc
} from '../../src/chains/evm/typed-data.mjs';
import {
  ARC_MAINNET_CHAIN_ID,
  ARC_USDC_DECIMAL_SHIFT,
  isArcUsdcNativeToken,
  normalizeArcUsdcParams
} from '../../src/chains/evm/arc-usdc.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

// 公开测试向量私钥（以太坊文档 0x46 重复串），对应地址 0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F。
const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const OTHER_ADDRESS = '0x3535353535353535353535353535353535353535';

const DOMAIN = { name: 'Nexus Wallet', version: '1', chainId: 1, verifyingContract: '0x1111111111111111111111111111111111111111' };
const TYPES = {
  EIP712Domain: [
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
    { name: 'chainId', type: 'uint256' },
    { name: 'verifyingContract', type: 'address' }
  ],
  Order: [
    { name: 'maker', type: 'address' },
    { name: 'amount', type: 'uint256' }
  ]
};
const VALUE = { maker: TEST_ADDRESS, amount: 1000000n };

function mpcSignatureFor(pk, digest) {
  const signed = new ethers.Wallet(pk).signingKey.sign(digest);
  return {
    big_r: { affine_point: '04' + signed.r.slice(2) },
    s: { scalar: signed.s.slice(2) },
    recovery_id: signed.yParity
  };
}

describe('EVM EIP-712 签名（本地私钥）', () => {
  it('签名可被 verifyTypedData 复原到同一地址，且返回值不含私钥', async () => {
    const res = await signEvmTypedDataLocal({
      ethers,
      privateKey: TEST_PK,
      domain: DOMAIN,
      types: TYPES,
      value: VALUE
    });
    expect(Object.keys(res).sort()).toEqual(['mode', 'r', 's', 'signature', 'signerAddress', 'v', 'yParity']);
    expect(res.mode).toBe('local');
    expect(res.signerAddress).toBe(TEST_ADDRESS);
    expect(ethers.verifyTypedData(DOMAIN, normalizeEvmTypedDataTypes(TYPES), VALUE, res.signature)).toBe(TEST_ADDRESS);
    expect(JSON.stringify(res)).not.toMatch(/4646/);
  });

  it('签名解析与 EIP712Domain 剥离（known answer）', () => {
    const cleaned = normalizeEvmTypedDataTypes(TYPES);
    expect(Object.keys(cleaned)).toEqual(['Order']);
    const raw = new ethers.Wallet(TEST_PK).signingKey.sign(
      ethers.TypedDataEncoder.hash(DOMAIN, cleaned, VALUE)
    ).serialized;
    const shaped = shapeEvmTypedDataSignature({ ethers, signature: raw, signerAddress: TEST_ADDRESS });
    expect(shaped.yParity === 0 || shaped.yParity === 1).toBe(true);
    // ethers 的 r/s 是 0x + 32 字节十六进制串
    expect(shaped.r).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('EVM EIP-712 签名（NEAR MPC）', () => {
  it('MPC 签名复原校验通过，recovery_id 翻转也能自愈', async () => {
    const digest = ethers.TypedDataEncoder.hash(DOMAIN, normalizeEvmTypedDataTypes(TYPES), VALUE);
    const good = mpcSignatureFor(TEST_PK, digest);
    const flipped = { ...good, recovery_id: (Number(good.recovery_id) + 1) % 2 };

    for (const mpcSignature of [good, flipped]) {
      const res = await signEvmTypedDataWithMpc({
        ethers,
        domain: DOMAIN,
        types: TYPES,
        value: VALUE,
        mpcSignature,
        fromAddress: TEST_ADDRESS
      });
      expect(res.mode).toBe('mpc');
      expect(res.signerAddress).toBe(TEST_ADDRESS);
      expect(ethers.verifyTypedData(DOMAIN, normalizeEvmTypedDataTypes(TYPES), VALUE, res.signature)).toBe(TEST_ADDRESS);
    }
  });

  it('签名与地址不匹配 → EVM_SIGNER_MISMATCH', async () => {
    const digest = ethers.TypedDataEncoder.hash(DOMAIN, normalizeEvmTypedDataTypes(TYPES), VALUE);
    let caught = null;
    try {
      await signEvmTypedData({
        ethers,
        wallet: { mpcEvmAddress: OTHER_ADDRESS },
        domain: DOMAIN,
        types: TYPES,
        value: VALUE,
        requestMpcSignature: async () => ({ mpcSignature: mpcSignatureFor(TEST_PK, digest) })
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_SIGNER_MISMATCH');
  });

  it('统一入口：本地私钥优先，MPC 只收到摘要/path/domainId（不含钱包）', async () => {
    const local = await signEvmTypedData({ ethers, wallet: { evmPrivateKey: TEST_PK }, domain: DOMAIN, types: TYPES, value: VALUE });
    expect(local.mode).toBe('local');
    expect(local.signerAddress).toBe(TEST_ADDRESS);

    const digest = ethers.TypedDataEncoder.hash(DOMAIN, normalizeEvmTypedDataTypes(TYPES), VALUE);
    const mpcRequests = [];
    const mpc = await signEvmTypedData({
      ethers,
      wallet: { mpcEvmAddress: TEST_ADDRESS, evmPrivateKey: '' },
      domain: DOMAIN,
      types: TYPES,
      value: VALUE,
      path: 'ethereum-1',
      requestMpcSignature: async (req) => {
        mpcRequests.push(req);
        return { mpcSignature: mpcSignatureFor(TEST_PK, digest) };
      }
    });
    expect(mpc.mode).toBe('mpc');
    expect(mpcRequests).toHaveLength(1);
    expect(Object.keys(mpcRequests[0]).sort()).toEqual(['domainId', 'path', 'payloadHash32Bytes']);
    expect(mpcRequests[0].path).toBe('ethereum-1');
    expect(mpcRequests[0].domainId).toBe(0);
    expect(mpcRequests[0].payloadHash32Bytes).toHaveLength(32);
    expect(Buffer.from(mpcRequests[0].payloadHash32Bytes).toString('hex')).toBe(digest.slice(2));
  });
});

describe('Arc USDC 18/6 位精度归一（known answer）', () => {
  it('原生 18 位输入 → 预编译 6 位语义，输出按 18 位放大', () => {
    const norm = normalizeArcUsdcParams({
      chainKey: 'arc',
      chainId: ARC_MAINNET_CHAIN_ID,
      srcToken: null,
      destToken: '0xbeef0016cb2fd5c352ea7ca08a9f54739dfa7298',
      amountRaw: '1500000000000000000',
      srcDecimals: 18,
      destDecimals: 18
    });
    expect(norm.isArcMainnet).toBe(true);
    expect(norm.arcSrcNative).toBe(true);
    expect(norm.effSrc).toBe('0x3600000000000000000000000000000000000000');
    expect(norm.effSrcDec).toBe(6);
    expect(norm.effAmtStr).toBe('1500000');
    expect(norm.scaleArcOut('2000000')).toBe(2000000n);
  });

  it('dest 为原生/预编译时输出放大 1e12', () => {
    const norm = normalizeArcUsdcParams({
      chainKey: 'arc',
      srcToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      destToken: '0x3600000000000000000000000000000000000000',
      amountRaw: '1000000',
      srcDecimals: 6,
      destDecimals: 18
    });
    expect(norm.arcDestNative).toBe(true);
    expect(norm.effDest).toBe('0x3600000000000000000000000000000000000000');
    expect(norm.scaleArcOut('2500000')).toBe(2500000n * ARC_USDC_DECIMAL_SHIFT);
  });

  it('非 Arc 链完全透传；Arc 代币判定只认原生/预编译', () => {
    const eth = normalizeArcUsdcParams({ chainKey: 'eth', chainId: 1, srcToken: null, destToken: '0xabc', amountRaw: '42' });
    expect(eth.isArcMainnet).toBe(false);
    expect(eth.effSrc).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
    expect(eth.effAmtStr).toBe('42');
    expect(isArcUsdcNativeToken(null, { chainKey: 'arc' })).toBe(true);
    expect(isArcUsdcNativeToken('0x3600000000000000000000000000000000000000', { chainId: 5042 })).toBe(true);
    expect(isArcUsdcNativeToken('0xabc', { chainKey: 'arc' })).toBe(false);
    expect(isArcUsdcNativeToken(null, { chainKey: 'eth' })).toBe(false);
  });
});

describe('EVM 批量步骤扁平化', () => {
  it('step.items 包裹与直接 {to,data} 两种形态', () => {
    const queue = flattenEvmCallSteps([
      { items: [{ data: { to: OTHER_ADDRESS, data: '0x01' } }, { to: OTHER_ADDRESS, data: '0x02' }] },
      { to: OTHER_ADDRESS, data: '0x03' },
      { to: OTHER_ADDRESS },
      null
    ]);
    // 旧行为（保持不改）：step.items 里的元素按「item.data 才是交易体」解析，
    // 裸 { to, data } 形态只在 step 顶层生效；缺 to/data 的条目被丢弃，绝不伪造步骤。
    expect(queue.map((s) => s.data)).toEqual(['0x01', '0x03']);
    expect(flattenEvmCallSteps([])).toEqual([]);
    expect(flattenEvmCallSteps(null)).toEqual([]);
  });
});
