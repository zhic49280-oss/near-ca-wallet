// 旧分片 020-utils-crypto 迁移后的真实行为测试：
// 1) 字节/编码 helper 走 Chains（src/chains/utils/bytes.mjs）唯一实现；
// 2) MPC EVM 地址派生走 Crypto Engine 唯一实现（公开 golden 向量，来自 v1.signer 线上验证）；
// 3) toBaseUnits / fromBaseUnits 的已知答案（精度换算，留在旧分片导出面）。
// 全部调用真实函数，不读源码文本。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const chain = require('../../src/app-bundle.js').contracts;
const cryptoEngine = require('../../src/app-bundle.js').crypto;

// v1.signer 主网 golden 向量：alice.near + ethereum-1（与 test/01-core-modules 同一已知答案）
const ALICE_EVM_ADDRESS = '0xa2869D3977DEa9afc9B9c069491ac08F06F9e458';

describe('MPC EVM 地址派生：唯一实现在 Crypto Engine（薄 delegate）', () => {
  it('alice.near / ethereum-1 命中线上 golden 地址', async () => {
    await expect(chain.deriveMpcEvmAddressAsync('alice.near', 'ethereum-1')).resolves.toBe(ALICE_EVM_ADDRESS);
  });

  it('与 Crypto Engine 逐字节一致（不再有本地第二份 keccak/secp256k1 实现）', async () => {
    const viaEngine = cryptoEngine.deriveNearMpcEvmAddress('alice.near', 'ethereum-1').mpcEvmAddress;
    const viaShard = await chain.deriveMpcEvmAddressAsync('alice.near', 'ethereum-1');
    expect(viaShard).toBe(viaEngine);

    const otherPath = await chain.deriveMpcEvmAddressAsync('alice.near', 'base-1');
    expect(otherPath).toBe(cryptoEngine.deriveNearMpcEvmAddress('alice.near', 'base-1').mpcEvmAddress);
    expect(otherPath).not.toBe(viaShard);
    expect(otherPath).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it('空账户返回空串（不派生、不返回占位地址）', async () => {
    await expect(chain.deriveMpcEvmAddressAsync('', 'ethereum-1')).resolves.toBe('');
    await expect(chain.deriveMpcEvmAddressAsync('   ')).resolves.toBe('');
    await expect(chain.deriveMpcEvmAddressAsync(null)).resolves.toBe('');
  });

  it('省略 path 默认为 ethereum-1（与显式传入等价）', async () => {
    await expect(chain.deriveMpcEvmAddressAsync('alice.near')).resolves.toBe(ALICE_EVM_ADDRESS);
  });
});

describe('精度换算（旧分片导出面保留，已知答案）', () => {
  it('toBaseUnits：十进制字符串 → 最小单位，按 decimals 截断而非四舍五入', () => {
    expect(chain.toBaseUnits('0.12345678', 8)).toBe('12345678');
    expect(chain.toBaseUnits('1.5', 6)).toBe('1500000');
    expect(chain.toBaseUnits('2', 24)).toBe('2' + '0'.repeat(24));
    expect(chain.toBaseUnits('0.123456789', 8)).toBe('12345678'); // 超出精度直接截断
    expect(chain.toBaseUnits('1e-7', 8)).toBe('10'); // 科学计数法先展开
    expect(chain.toBaseUnits('0.000000001', 8)).toBe('0');
  });

  it('toBaseUnits：非法/负数/零返回 "0"（不抛错、不回填金额）', () => {
    for (const bad of [null, undefined, '', 'abc', '-1', '-0.5', '0']) {
      expect(chain.toBaseUnits(bad, 6)).toBe('0');
    }
  });

  it('fromBaseUnits：最小单位 → 十进制字符串，去掉尾随 0', () => {
    expect(chain.fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(chain.fromBaseUnits('1000000000000000000', 18)).toBe('1');
    expect(chain.fromBaseUnits('1', 6)).toBe('0.000001');
    expect(chain.fromBaseUnits('0', 6)).toBe('0');
    expect(chain.fromBaseUnits('abc', 6)).toBe('0');
  });

  it('toBaseUnits → fromBaseUnits 往返一致（独立按 BigInt 手算校验）', () => {
    const cases = [
      ['0.000001', 6],
      ['12.345678', 6],
      ['0.000000000000000001', 18],
      ['1000', 8]
    ];
    for (const [amount, decimals] of cases) {
      const raw = chain.toBaseUnits(amount, decimals);
      expect(BigInt(raw)).toBe(BigInt(Math.round(Number(amount) * 10 ** decimals)));
      expect(Number(chain.fromBaseUnits(raw, decimals))).toBeCloseTo(Number(amount), 12);
    }
  });
});

describe('唯一实现取自 Chains / Domain + 组合根端口（而非旧分片副本）', () => {
  it('bytes 编码助手由 src/chains/utils/bytes.mjs 唯一提供并与 Crypto Engine 一致', async () => {
    const bytesMod = await import('../../src/chains/utils/bytes.mjs');
    const sample = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    expect(bytesMod.bytesToHex(sample)).toBe(cryptoEngine.bytesToHex(sample));
    expect(Array.from(bytesMod.hexToBytes('deadbeef'))).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(bytesMod.bytesToBase64(sample)).toBe(cryptoEngine.bytesToBase64(sample));
    expect(Array.from(bytesMod.base64ToBytes(bytesMod.bytesToBase64(sample)))).toEqual([0xde, 0xad, 0xbe, 0xef]);
  });

  it('earnMetrics 端口直接指向 Domain metrics.mjs，并与 format-metrics 共享同一格式化函数', async () => {
    const { buildDefaultContractsDomainPorts } = await import('../../src/app/composition/contracts-ports.mjs');
    const metricsMod = await import('../../src/domain/earn/metrics.mjs');
    const formats = await import('../../src/domain/earn/format-metrics.mjs');
    const ports = buildDefaultContractsDomainPorts();
    expect(ports.earnMetrics).toBe(metricsMod);
    expect(ports.earnMetrics.formatCompactNumber).toBe(formats.formatCompactNumber);
    expect(typeof ports.earnMetrics.runTasksWithLimit).toBe('function');
    expect(typeof ports.earnMetrics.boundedApy).toBe('function');
  });
});

describe('fetchLiveStakingMetrics：上游全挂时不伪造 APY（迁移后仍未变）', () => {
  it('所有请求失败时返回真实池清单、apy 全为 null', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error('offline');
    };
    try {
      const pools = await chain.fetchLiveStakingMetrics({});
      expect(calls).toBeGreaterThan(0); // 确实发起过真实请求，不是空跑
      expect(Array.isArray(pools)).toBe(true);
      expect(pools.length).toBeGreaterThan(0);
      const numericApys = pools.filter((p) => typeof p.apy === 'number' && Number.isFinite(p.apy));
      expect(numericApys).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 20_000);
});
