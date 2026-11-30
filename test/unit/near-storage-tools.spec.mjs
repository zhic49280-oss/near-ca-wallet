import { describe, it, expect } from 'vitest';
import {
  NEAR_STORAGE_ERROR,
  DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS,
  KNOWN_NEAR_STORAGE_META,
  buildStorageScanCandidates,
  classifyStorageAccount,
  createToolsError,
  describeNearStorageError,
  formatBaseUnits,
  minNearGasForReclaim,
  normalizeReclaimContracts,
  reclaimNearStorageDeposits,
  resolveStorageTokenMeta,
  scanNearStorageDeposits,
  summarizeStorageAccounts
} from '../../src/domain/tools/near-storage.mjs';

const tZh = (zh) => zh;
const tEn = (_zh, en) => en;
const close = (a, b, eps = 1e-12) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('formatBaseUnits', () => {
  it('renders yocto amounts as exact NEAR decimals', () => {
    expect(formatBaseUnits('1250000000000000000000', 24)).toBe('0.00125');
    expect(formatBaseUnits('1', 24)).toBe('0.000000000000000000000001');
    expect(formatBaseUnits('1000000000000000000000000', 24)).toBe('1');
    expect(formatBaseUnits('0', 24)).toBe('0');
    expect(formatBaseUnits('0000', 24)).toBe('0');
    expect(formatBaseUnits('101500000000000000000', 18)).toBe('101.5');
    expect(formatBaseUnits('1500000', 6)).toBe('1.5');
    expect(formatBaseUnits('123', 0)).toBe('123');
    expect(formatBaseUnits(null, 24)).toBe('0');
    expect(formatBaseUnits('-1', 24)).toBe('0');
  });
});

describe('buildStorageScanCandidates', () => {
  it('keeps default contracts first, appends lower-cased FastNEAR extras and drops "near"', () => {
    const out = buildStorageScanCandidates({
      fastnearTokens: [
        { contract_id: ' Wrap.NEAR ' },
        { contract_id: 'NPRO.nearmobile.near' },
        { contract_id: 'near' },
        { contract_id: '' },
        null,
        { contract_id: 'usdt.tether-token.near' }
      ]
    });
    expect(out[0]).toBe('wrap.near');
    expect(out.slice(0, DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS.length)).toEqual([...DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS]);
    expect(out).toContain('npro.nearmobile.near');
    expect(out).not.toContain('near');
    expect(new Set(out).size).toBe(out.length);
  });

  it('caps the candidate list at the requested limit', () => {
    const extras = Array.from({ length: 90 }, (_, i) => ({ contract_id: `token${i}.near` }));
    expect(buildStorageScanCandidates({ fastnearTokens: extras }).length).toBe(60);
    expect(buildStorageScanCandidates({ fastnearTokens: extras, limit: 20 }).length).toBe(20);
    expect(buildStorageScanCandidates({ fastnearTokens: null }).length).toBe(DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS.length);
  });
});

describe('resolveStorageTokenMeta', () => {
  it('prefers the known table with exact symbol/decimals', () => {
    expect(resolveStorageTokenMeta({ contractId: 'WRAP.near' })).toEqual({ symbol: 'wNEAR', decimals: 24 });
    expect(KNOWN_NEAR_STORAGE_META['wrap.near']).toEqual({ symbol: 'wNEAR', decimals: 24 });
  });

  it('falls back to DEX list, then token registry, then a heuristic symbol', () => {
    const dexTokens = [{ contractAddress: 'Foo.NEAR', symbol: 'FOO', decimals: 8 }];
    expect(resolveStorageTokenMeta({ contractId: 'foo.near', dexTokens })).toEqual({ symbol: 'FOO', decimals: 8 });
    // non-numeric decimals in the DEX entry default to 18 (legacy behaviour)
    expect(resolveStorageTokenMeta({ contractId: 'foo.near', dexTokens: [{ contractAddress: 'foo.near', symbol: 'FOO', decimals: '8' }] }))
      .toEqual({ symbol: 'FOO', decimals: 18 });

    const findTokenByAssetId = (assetId, chain) => (assetId === 'nep141:bar.near' && chain === 'near'
      ? { symbol: 'BAR', decimals: 12 }
      : null);
    expect(resolveStorageTokenMeta({ contractId: 'bar.near', findTokenByAssetId })).toEqual({ symbol: 'BAR', decimals: 12 });

    expect(resolveStorageTokenMeta({ contractId: 'abc.near' })).toEqual({ symbol: 'ABC', decimals: 18 });
    expect(resolveStorageTokenMeta({ contractId: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1' }))
      .toEqual({ symbol: 'USDC', decimals: 6 });
  });
});

describe('classifyStorageAccount boundaries', () => {
  it('returns null for missing, malformed or zero storage totals', () => {
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: null })).toBeNull();
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: {} })).toBeNull();
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: { total: '0' } })).toBeNull();
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: { total: 'abc' } })).toBeNull();
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: { total: '-5' } })).toBeNull();
  });

  it('converts 1.25e21 yocto into exactly 0.00125 NEAR and marks zero FT balance reclaimable', () => {
    const row = classifyStorageAccount({
      contractId: 'Wrap.NEAR',
      storageBalance: { total: '1250000000000000000000' },
      ftBalance: '0'
    });
    expect(row.contractId).toBe('wrap.near');
    expect(row.symbol).toBe('wNEAR');
    expect(row.decimals).toBe(24);
    close(row.depositNear, 0.00125);
    expect(row).toMatchObject({ totalYocto: '1250000000000000000000', rawAmount: '0', isEmpty: true, canReclaim: true });
  });

  it('keeps held positions locked and formats the FT amount with token decimals', () => {
    const row = classifyStorageAccount({
      contractId: 'usdt.tether-token.near',
      storageBalance: { total: '2500000000000000000000' },
      ftBalance: '1500000'
    });
    close(row.depositNear, 0.0025);
    expect(row).toMatchObject({ symbol: 'USDT', decimals: 6, rawAmount: '1500000', uiAmount: 1.5, isEmpty: false, canReclaim: false });
  });

  it('treats unreadable FT balances as locked, not reclaimable', () => {
    for (const ftBalance of [null, undefined, 'n/a', '-1', 1.5]) {
      const row = classifyStorageAccount({
        contractId: 'token.rhealab.near',
        storageBalance: { total: '1' },
        ftBalance
      });
      expect(row.rawAmount).toBe('0');
      expect(row.isEmpty).toBe(false);
      expect(row.canReclaim).toBe(false);
      close(row.depositNear, 1e-24, 1e-30);
    }
  });

  it('accepts a numeric ft_balance_of as a string-ish value only when it is an integer', () => {
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: { total: '1' }, ftBalance: 0 }).isEmpty).toBe(true);
    expect(classifyStorageAccount({ contractId: 'wrap.near', storageBalance: { total: '1' }, ftBalance: '000' }).isEmpty).toBe(true);
  });

  it('uses the injected base-unit formatter so legacy rounding is preserved', () => {
    const calls = [];
    const row = classifyStorageAccount({
      contractId: 'wrap.near',
      storageBalance: { total: '7' },
      ftBalance: '5',
      meta: { symbol: 'X', decimals: 3 },
      fromBaseUnits: (raw, dec) => {
        calls.push([raw, dec]);
        return 'stub';
      }
    });
    expect(calls).toEqual([['7', 24], ['5', 3]]);
    expect(row.depositNear).toBe(0);
    expect(row.uiAmount).toBe(0);
  });
});

describe('summarizeStorageAccounts', () => {
  it('orders reclaimable first then by deposit desc and aggregates NEAR totals', () => {
    const accounts = [
      { contractId: 'a', isEmpty: false, depositNear: 0.01 },
      { contractId: 'b', isEmpty: true, depositNear: 0.00125 },
      { contractId: 'c', isEmpty: true, depositNear: 0.0025 },
      { contractId: 'd', isEmpty: false, depositNear: 0.05 }
    ];
    const out = summarizeStorageAccounts(accounts);
    expect(out.ok).toBe(true);
    expect(out.accounts.map((x) => x.contractId)).toEqual(['c', 'b', 'd', 'a']);
    expect(out.emptyCount).toBe(2);
    expect(out.lockedCount).toBe(2);
    close(out.totalReclaimableNear, 0.00375);
    // returns a copy: the caller's array keeps its original order
    expect(accounts.map((x) => x.contractId)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('handles empty input', () => {
    expect(summarizeStorageAccounts()).toEqual({ ok: true, accounts: [], emptyCount: 0, lockedCount: 0, totalReclaimableNear: 0 });
    expect(summarizeStorageAccounts([]).totalReclaimableNear).toBe(0);
  });
});

describe('minNearGasForReclaim', () => {
  it('follows max(0.002, 0.0005 * count) with the same float semantics as the legacy guard', () => {
    expect(minNearGasForReclaim(0)).toBe(0.002);
    expect(minNearGasForReclaim(1)).toBe(0.002);
    expect(minNearGasForReclaim(3)).toBe(0.002);
    expect(minNearGasForReclaim(4)).toBe(0.002);
    close(minNearGasForReclaim(10), 0.005);
    close(minNearGasForReclaim(60), 0.03);
    expect(minNearGasForReclaim(-2)).toBe(0.002);
    expect(minNearGasForReclaim('nope')).toBe(0.002);
  });
});

describe('normalizeReclaimContracts', () => {
  it('accepts strings and objects, trims ids and drops empty entries', () => {
    expect(normalizeReclaimContracts([' wrap.near ', { contractId: ' usdt.tether-token.near ', symbol: 'USDT' }, '', null, {}]))
      .toEqual([{ contractId: 'wrap.near' }, { contractId: 'usdt.tether-token.near', symbol: 'USDT' }]);
  });

  it('rejects an empty selection with a stable code', () => {
    for (const input of [[], null, undefined, [' '], [{}]]) {
      let caught = null;
      try {
        normalizeReclaimContracts(input);
      } catch (err) {
        caught = err;
      }
      expect(caught && caught.code).toBe(NEAR_STORAGE_ERROR.NO_CONTRACTS);
      expect(caught.message).toBe('Select at least one contract to reclaim');
    }
  });
});

function makeScanDeps({ failFor = new Set() } = {}) {
  const calls = [];
  const result = {
    tokens: [
      { contract_id: 'wrap.near' },
      { contract_id: 'extra.near' },
      { contract_id: 'near' }
    ]
  };
  const viewContractCall = async (cid, method, args) => {
    calls.push({ cid, method, args });
    if (failFor.has(`${cid}:${method}`)) throw new Error('rpc down');
    if (method === 'storage_balance_of') {
      if (cid === 'wrap.near') return { total: '1250000000000000000000' };
      if (cid === 'extra.near') return { total: '2500000000000000000000' };
      return null;
    }
    if (method === 'ft_balance_of') return cid === 'wrap.near' ? '0' : '101500000000000000000';
    return null;
  };
  return { calls, result, viewContractCall, fetchAccountTokens: async () => result };
}

describe('scanNearStorageDeposits', () => {
  it('scans candidates, shapes rows and returns the storage summary', async () => {
    const deps = makeScanDeps();
    const out = await scanNearStorageDeposits({
      accountId: ' Alice.NEAR ',
      fetchAccountTokens: deps.fetchAccountTokens,
      viewContractCall: deps.viewContractCall,
      concurrency: 2
    });
    expect(out.ok).toBe(true);
    expect(out.accounts.map((a) => a.contractId)).toEqual(['wrap.near', 'extra.near']);
    expect(out.emptyCount).toBe(1);
    expect(out.lockedCount).toBe(1);
    close(out.totalReclaimableNear, 0.00125);
    expect(out.accounts[1]).toMatchObject({ symbol: 'EXTRA', decimals: 18, uiAmount: 101.5, isEmpty: false });
    // account id is normalized before any view call
    expect(deps.calls.every((c) => c.args.account_id === 'alice.near')).toBe(true);
    expect(deps.calls.some((c) => c.cid === 'near')).toBe(false);
    // both view methods are queried for every candidate contract
    expect(deps.calls.filter((c) => c.method === 'storage_balance_of').length).toBeGreaterThanOrEqual(2);
    expect(deps.calls.filter((c) => c.method === 'ft_balance_of').length).toBeGreaterThanOrEqual(2);
  });

  it('swallows per-contract RPC failures and keeps the rest', async () => {
    const deps = makeScanDeps({ failFor: new Set(['wrap.near:ft_balance_of']) });
    const out = await scanNearStorageDeposits({
      accountId: 'alice.near',
      fetchAccountTokens: deps.fetchAccountTokens,
      viewContractCall: deps.viewContractCall
    });
    const wrap = out.accounts.find((a) => a.contractId === 'wrap.near');
    expect(wrap.isEmpty).toBe(false); // unreadable balance => locked, never "reclaimable"
    expect(out.accounts.some((a) => a.contractId === 'extra.near')).toBe(true);
  });

  it('still scans defaults when FastNEAR fails, and rejects a missing account with a code', async () => {
    const calls = [];
    const out = await scanNearStorageDeposits({
      accountId: 'alice.near',
      fetchAccountTokens: async () => {
        throw new Error('fastnear down');
      },
      viewContractCall: async (cid, method) => {
        calls.push(cid);
        return method === 'storage_balance_of' ? null : null;
      },
      limit: 2
    });
    expect(out).toMatchObject({ ok: true, accounts: [], emptyCount: 0, lockedCount: 0, totalReclaimableNear: 0 });
    expect(new Set(calls)).toEqual(new Set(DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS.slice(0, 2)));

    await expect(scanNearStorageDeposits({ accountId: '  ', viewContractCall: async () => null }))
      .rejects.toMatchObject({ code: NEAR_STORAGE_ERROR.ACCOUNT_REQUIRED });
    await expect(scanNearStorageDeposits({ accountId: 'alice.near' }))
      .rejects.toMatchObject({ code: NEAR_STORAGE_ERROR.CAPABILITY_MISSING });
  });
});

describe('reclaimNearStorageDeposits', () => {
  it('unregisters every zero-balance contract with the exact legacy payload', async () => {
    const sent = [];
    const gasChecks = [];
    const out = await reclaimNearStorageDeposits({
      accountId: 'alice.near',
      contracts: ['wrap.near', { contractId: 'usdt.tether-token.near' }],
      nearBalance: 1.5,
      viewContractCall: async () => '0',
      ensureGas: (count, required) => gasChecks.push([count, required]),
      sendFunctionCall: async (params) => {
        sent.push(params);
        return `tx_${sent.length}`;
      }
    });
    expect(gasChecks).toEqual([[2, 0.002]]);
    expect(out).toEqual({ ok: true, txHashes: ['tx_1', 'tx_2'], reclaimedCount: 2 });
    expect(sent[0]).toEqual({
      accountId: 'alice.near',
      receiverId: 'wrap.near',
      methodName: 'storage_unregister',
      argsJson: '{"force":false}',
      gas: '30000000000000',
      depositYocto: '1'
    });
    expect(sent[1].receiverId).toBe('usdt.tether-token.near');
  });

  it('refuses to force-unregister a contract that still holds tokens', async () => {
    const sent = [];
    await expect(reclaimNearStorageDeposits({
      accountId: 'alice.near',
      contracts: ['wrap.near', 'token.rhealab.near'],
      nearBalance: 1.5,
      viewContractCall: async (cid) => (cid === 'token.rhealab.near' ? '101500000000000000000' : '0'),
      sendFunctionCall: async (p) => {
        sent.push(p);
        return 'tx_1';
      }
    })).rejects.toMatchObject({
      code: NEAR_STORAGE_ERROR.STILL_HAS_BALANCE,
      details: { contractId: 'token.rhealab.near' }
    });
    expect(sent.map((p) => p.receiverId)).toEqual(['wrap.near']);
  });

  it('fails closed on insufficient gas before any send and keeps a missing-selection code', async () => {
    const sent = [];
    await expect(reclaimNearStorageDeposits({
      accountId: 'alice.near',
      contracts: ['wrap.near'],
      nearBalance: 0.0001,
      sendFunctionCall: async (p) => {
        sent.push(p);
        return 'tx';
      }
    })).rejects.toMatchObject({
      code: NEAR_STORAGE_ERROR.INSUFFICIENT_NEAR_GAS,
      details: { requiredNear: 0.002, availableNear: 0.0001 }
    });
    expect(sent).toEqual([]);

    await expect(reclaimNearStorageDeposits({ contracts: [], sendFunctionCall: async () => 'tx' }))
      .rejects.toMatchObject({ code: NEAR_STORAGE_ERROR.NO_CONTRACTS });
    await expect(reclaimNearStorageDeposits({ contracts: ['wrap.near'], nearBalance: 1 }))
      .rejects.toMatchObject({ code: NEAR_STORAGE_ERROR.CAPABILITY_MISSING });
  });

  it('skips falsy transaction hashes when counting reclaimed contracts', async () => {
    const out = await reclaimNearStorageDeposits({
      accountId: 'alice.near',
      contracts: ['wrap.near', 'extra.near'],
      nearBalance: 1,
      sendFunctionCall: async (p) => (p.receiverId === 'wrap.near' ? '' : 'tx_ok')
    });
    expect(out).toEqual({ ok: true, txHashes: ['tx_ok'], reclaimedCount: 1 });
  });
});

describe('error codes and messages', () => {
  it('exposes stable error codes', () => {
    expect(NEAR_STORAGE_ERROR).toEqual({
      ACCOUNT_REQUIRED: 'NEAR_STORAGE_ACCOUNT_REQUIRED',
      NO_CONTRACTS: 'NEAR_STORAGE_NO_CONTRACTS',
      INSUFFICIENT_NEAR_GAS: 'NEAR_STORAGE_INSUFFICIENT_NEAR_GAS',
      STILL_HAS_BALANCE: 'NEAR_STORAGE_STILL_HAS_BALANCE',
      CAPABILITY_MISSING: 'NEAR_STORAGE_CAPABILITY_MISSING'
    });
  });

  it('maps each code to zh/en text and returns null for unknown errors', () => {
    const noContracts = createToolsError(NEAR_STORAGE_ERROR.NO_CONTRACTS, 'x');
    expect(describeNearStorageError(noContracts, tZh)).toBe('请选择至少一个可回收合约');
    expect(describeNearStorageError(noContracts, tEn)).toBe('Select at least one contract to reclaim');

    const balance = createToolsError(NEAR_STORAGE_ERROR.STILL_HAS_BALANCE, 'x', { contractId: 'wrap.near' });
    expect(describeNearStorageError(balance, tZh)).toBe('wrap.near 仍有代币余额，禁止强制注销');
    expect(describeNearStorageError(balance, tEn)).toBe('wrap.near still has token balance; cannot unregister safely');

    const gas = createToolsError(NEAR_STORAGE_ERROR.INSUFFICIENT_NEAR_GAS, 'x', { requiredNear: 0.002, availableNear: 0.0001 });
    expect(describeNearStorageError(gas, tZh)).toBe('NEAR 余额不足以支付存储回收 Gas (需要 0.0020 NEAR，当前: 0.0001 NEAR)');
    expect(describeNearStorageError(gas, tEn)).toBe('Insufficient NEAR for storage reclaim gas (required 0.0020 NEAR, available 0.0001 NEAR)');

    expect(describeNearStorageError(createToolsError(NEAR_STORAGE_ERROR.ACCOUNT_REQUIRED, 'x'), tEn))
      .toBe('NEAR account address unavailable');
    expect(describeNearStorageError(createToolsError(NEAR_STORAGE_ERROR.CAPABILITY_MISSING, 'x'), tEn))
      .toBe('On-chain capability unavailable, please refresh and retry');

    const foreign = new Error('HTTP 429');
    expect(describeNearStorageError(foreign, tEn)).toBeNull();
    expect(describeNearStorageError(null, tEn)).toBeNull();
  });

  it('createToolsError attaches code and details without leaking them into the message', () => {
    const err = createToolsError('X_CODE', 'boom', { contractId: 'a' });
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('X_CODE');
    expect(err.details).toEqual({ contractId: 'a' });
    expect(err.message).toBe('boom');
    expect(createToolsError('Y').message).toBe('Y');
  });
});
