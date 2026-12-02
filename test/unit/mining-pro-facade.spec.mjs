// 真实行为测试：Deep Mining Pro 组合根（原 legacy/modules/mining-pro.mjs）→ src/domain/mining/index.mjs。
// 只测装配契约（16 键、函数同一份实现、收藏 storage 端口注入），不重复测各 Domain/Chains 单元。
import { describe, it, expect } from 'vitest';
import { createMiningProApi } from '../../src/domain/mining/index.mjs';
import { SAVED_MINERS_STORAGE_KEY, PRLSCAN_TX_EXPLORER_BASE } from '../../src/domain/mining/constants.mjs';
import { formatHashrate, buildExplorerTxUrl } from '../../src/domain/mining/format.mjs';

const ADDR_A = 'prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get: (k) => (map.has(k) ? map.get(k) : null),
    set: (k, v) => { map.set(k, String(v)); return true; }
  };
}

const EXPECTED_KEYS = [
  'SAVED_MINERS_STORAGE_KEY',
  'PRL_ORIGIN_ASSET_ID',
  'PRL_ON_NEAR_ASSET_ID',
  'PRLSCAN_TX_EXPLORER_BASE',
  'buildExplorerTxUrl',
  'fetchNetworkAndPoolTelemetry',
  'queryMinerDeepStats',
  'buildUnifiedMinerTelemetry',
  'formatHashrate',
  'getSavedMinerAddresses',
  'addSavedMinerAddress',
  'removeSavedMinerAddress',
  'prepareSweepMinerToNearIntent',
  'validatePearlAddress',
  'cleanMinerAddress',
  'extractKryptexDataFromHtml'
];

describe('Domain · Mining Pro 组合根装配', () => {
  it('对外 16 键与旧入口一致，纯函数直接复用同一份 Domain 实现', () => {
    const api = createMiningProApi();
    expect(Object.keys(api).sort()).toEqual([...EXPECTED_KEYS].sort());
    expect(api.formatHashrate).toBe(formatHashrate);
    expect(api.buildExplorerTxUrl).toBe(buildExplorerTxUrl);
    expect(api.SAVED_MINERS_STORAGE_KEY).toBe(SAVED_MINERS_STORAGE_KEY);
    expect(api.PRLSCAN_TX_EXPLORER_BASE).toBe(PRLSCAN_TX_EXPLORER_BASE);
    expect(api.buildExplorerTxUrl('abc123')).toBe('https://prlscan.com/tx/abc123');
    expect(api.formatHashrate(280.22e12)).toBe('280.22 TH/s');
  });

  it('收藏 storage 端口注入：写入落到注入的键值存储，重建实例可读回', () => {
    const storage = fakeStorage();
    const first = createMiningProApi({ storage });
    first.addSavedMinerAddress(ADDR_A, 'rig-1');
    expect(storage.map.get(SAVED_MINERS_STORAGE_KEY)).toContain(ADDR_A);

    const second = createMiningProApi({ storage });
    expect(second.getSavedMinerAddresses().map((x) => x.label)).toEqual(['rig-1']);
    expect(second.removeSavedMinerAddress(ADDR_A)).toEqual([]);
  });

  it('无 storage 时退化为进程内内存（旧经典脚本无 localStorage 语义），实例间互不影响', () => {
    const a = createMiningProApi();
    const b = createMiningProApi();
    a.addSavedMinerAddress(ADDR_A);
    expect(a.getSavedMinerAddresses()).toHaveLength(1);
    expect(b.getSavedMinerAddresses()).toHaveLength(0);
  });
});
