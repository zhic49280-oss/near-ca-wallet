// Domain · Send 输入校验与规范化（真实调用 + 已知答案）。
import { describe, expect, it, vi } from 'vitest';
import {
  SEND_INPUT_ERRORS,
  normalizeSendAmount,
  validateSendRecipient,
  classifySendRoute,
  canBroadcastCrossChainOrigin,
  countFractionDigits
} from '../../src/domain/send/input.mjs';
import {
  buildSendMaxSweepRecord,
  buildSendSymbolOptions,
  selectSendSourceEntry
} from '../../src/domain/send/send-asset.mjs';

const EVM_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

describe('normalizeSendAmount', () => {
  it('accepts plain decimals and trims display zeros', () => {
    expect(normalizeSendAmount('1', { decimals: 18 })).toMatchObject({ ok: true, value: 1, normalized: '1' });
    expect(normalizeSendAmount(' 0.500 ', { decimals: 18 })).toMatchObject({ ok: true, value: 0.5, normalized: '0.5' });
    expect(normalizeSendAmount('1.500', { decimals: 6 })).toMatchObject({ ok: true, normalized: '1.5' });
  });

  it('enforces per-token precision (18 and 6 decimals known answers)', () => {
    // 18 位：正好 18 位小数可接受，19 位拒绝
    expect(normalizeSendAmount('0.123456789012345678', { decimals: 18 }).ok).toBe(true);
    const tooPrecise18 = normalizeSendAmount('0.1234567890123456789', { decimals: 18 });
    expect(tooPrecise18.ok).toBe(false);
    expect(tooPrecise18.code).toBe(SEND_INPUT_ERRORS.AMOUNT_TOO_PRECISE);
    expect(tooPrecise18.fractionDigits).toBe(19);
    // 6 位（USDC）：7 位小数必须拒绝
    expect(normalizeSendAmount('0.123456', { decimals: 6 }).ok).toBe(true);
    const tooPrecise6 = normalizeSendAmount('0.1234567', { decimals: 6 });
    expect(tooPrecise6.ok).toBe(false);
    expect(tooPrecise6.code).toBe(SEND_INPUT_ERRORS.AMOUNT_TOO_PRECISE);
  });

  it('rejects empty / non-numeric / non-positive input with stable codes', () => {
    expect(normalizeSendAmount('', { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_EMPTY);
    expect(normalizeSendAmount('   ', { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_EMPTY);
    expect(normalizeSendAmount('abc', { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_INVALID);
    expect(normalizeSendAmount('0', { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_NON_POSITIVE);
    expect(normalizeSendAmount('-1.5', { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_NON_POSITIVE);
    expect(normalizeSendAmount(undefined, { decimals: 8 }).code).toBe(SEND_INPUT_ERRORS.AMOUNT_EMPTY);
  });

  it('normalizes scientific notation into a plain decimal string', () => {
    const res = normalizeSendAmount('1e-7', { decimals: 18 });
    expect(res.ok).toBe(true);
    expect(res.normalized).toBe('0.0000001');
    expect(res.normalized.includes('e')).toBe(false);
  });

  it('counts fraction digits on the raw text only', () => {
    expect(countFractionDigits('1')).toBe(0);
    expect(countFractionDigits('1.2300')).toBe(4);
    expect(countFractionDigits('0.1')).toBe(1);
  });
});

describe('validateSendRecipient', () => {
  const detector = (addr) => (addr.startsWith('0x') ? 'evm' : (addr.includes('.near') || /^[a-z0-9]{2,64}$/.test(addr) ? 'near' : ''));

  it('returns stable codes for empty / unrecognized / checksum-invalid addresses', () => {
    expect(validateSendRecipient({ address: '  ', detectNetwork: detector }).code).toBe(SEND_INPUT_ERRORS.RECIPIENT_EMPTY);
    const unknown = validateSendRecipient({ address: '!!!!', detectNetwork: () => '' });
    expect(unknown.ok).toBe(false);
    expect(unknown.code).toBe(SEND_INPUT_ERRORS.RECIPIENT_UNRECOGNIZED);
    const bad = validateSendRecipient({
      address: '0xAbC',
      detectNetwork: detector,
      validateAddress: () => ({ valid: false, error: 'bad checksum' })
    });
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe(SEND_INPUT_ERRORS.RECIPIENT_INVALID);
    expect(bad.detail).toBe('bad checksum');
  });

  it('passes valid addresses and tolerates a missing per-chain validator', () => {
    const ok = validateSendRecipient({ address: 'alice.near', detectNetwork: detector, validateAddress: () => ({ valid: true }) });
    expect(ok).toMatchObject({ ok: true, network: 'near', code: '' });
    const noValidator = validateSendRecipient({ address: 'alice.near', detectNetwork: detector });
    expect(noValidator.ok).toBe(true);
  });

  it('never touches the network while validating', () => {
    const fetchSpy = vi.fn();
    const orig = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      validateSendRecipient({ address: 'alice.near', detectNetwork: detector, validateAddress: () => ({ valid: true }) });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe('classifySendRoute', () => {
  it('detects same-chain for native chains', () => {
    expect(classifySendRoute({ asset: { blockchain: 'near' }, network: 'near', evmChainKeys: EVM_KEYS }).isSameChain).toBe(true);
    expect(classifySendRoute({ asset: { blockchain: 'sol' }, network: 'sol', evmChainKeys: EVM_KEYS }).isSameChain).toBe(true);
    expect(classifySendRoute({ asset: { blockchain: 'prl' }, network: 'prl', evmChainKeys: EVM_KEYS }).isSameChain).toBe(true);
    expect(classifySendRoute({ asset: { blockchain: 'btc' }, network: 'btc', evmChainKeys: EVM_KEYS }).isSameChain).toBe(true);
  });

  it('honours the selected EVM target chain', () => {
    const sameBase = classifySendRoute({ asset: { blockchain: 'base' }, network: 'evm', evmChainKeys: EVM_KEYS, targetEvmChain: 'base' });
    expect(sameBase).toMatchObject({ isSameChain: true, targetChain: 'base', isEvmOrigin: true });
    const crossToEth = classifySendRoute({ asset: { blockchain: 'base' }, network: 'evm', evmChainKeys: EVM_KEYS, targetEvmChain: 'eth' });
    expect(crossToEth).toMatchObject({ isSameChain: false, targetChain: 'eth' });
  });

  it('treats near -> evm and sol -> near as cross-chain', () => {
    expect(classifySendRoute({ asset: { blockchain: 'near' }, network: 'evm', evmChainKeys: EVM_KEYS, targetEvmChain: 'arb' }))
      .toMatchObject({ isSameChain: false, targetChain: 'arb' });
    expect(classifySendRoute({ asset: { blockchain: 'sol' }, network: 'near', evmChainKeys: EVM_KEYS }))
      .toMatchObject({ isSameChain: false, targetChain: 'near' });
  });

  it('falls back to the origin chain for an unknown EVM target', () => {
    const route = classifySendRoute({ asset: { blockchain: 'base' }, network: 'evm', evmChainKeys: EVM_KEYS, targetEvmChain: 'unknown' });
    expect(route.targetChain).toBe('base');
    expect(route.isSameChain).toBe(true);
    const nonEvm = classifySendRoute({ asset: { blockchain: 'near' }, network: 'evm', evmChainKeys: EVM_KEYS, targetEvmChain: 'unknown' });
    expect(nonEvm.targetChain).toBe('eth');
  });
});

describe('canBroadcastCrossChainOrigin', () => {
  it('allows broadcast-capable origins only', () => {
    for (const chain of ['near', 'sol', 'prl', 'btc', 'base', 'eth']) {
      expect(canBroadcastCrossChainOrigin({ asset: { blockchain: chain }, evmChainKeys: EVM_KEYS })).toBe(true);
    }
    expect(canBroadcastCrossChainOrigin({ asset: { blockchain: 'arc' }, evmChainKeys: EVM_KEYS })).toBe(false);
    expect(canBroadcastCrossChainOrigin({ asset: { blockchain: 'hype' }, evmChainKeys: EVM_KEYS })).toBe(false);
    expect(canBroadcastCrossChainOrigin({ asset: { blockchain: 'qtc' }, evmChainKeys: EVM_KEYS })).toBe(false);
    expect(canBroadcastCrossChainOrigin({ asset: null, evmChainKeys: EVM_KEYS })).toBe(false);
  });
});

describe('max sweep record & source selection', () => {
  it('only marks a sweep for a real positive amount on the same asset', () => {
    expect(buildSendMaxSweepRecord({ asset: { key: 'near|a|' }, amountStr: '0.998' }))
      .toEqual({ _isMaxSweep: true, _maxSweepKey: 'near|a|', _maxSweepAmount: '0.998' });
    expect(buildSendMaxSweepRecord({ asset: { key: 'near|a|' }, amountStr: '0' }))
      .toEqual({ _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
    expect(buildSendMaxSweepRecord({ asset: null, amountStr: '1' }))
      .toEqual({ _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
    expect(buildSendMaxSweepRecord({ active: false })).toEqual({ _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
  });

  it('orders symbols with the default visible list first, then first-seen order', () => {
    const entries = [
      { symbolKey: 'USDC' }, { symbolKey: 'NEAR' }, { symbolKey: 'USDT' }, { symbolKey: 'NEAR' }
    ];
    expect(buildSendSymbolOptions(entries, { defaultVisibleSymbols: ['NEAR', 'ETH'] })).toEqual(['NEAR', 'USDC', 'USDT']);
  });

  it('prefers assetId, then chain, then first funded entry', () => {
    const entries = [
      { key: 'eth|1|', symbolKey: 'USDC', assetId: 'nep141:usdc.omft.near', blockchain: 'eth', balance: 0 },
      { key: 'base|2|', symbolKey: 'USDC', assetId: 'nep141:usdc.base', blockchain: 'base', balance: 5 },
      { key: 'arb|3|', symbolKey: 'USDC', assetId: 'nep141:usdc.arb', blockchain: 'arb', balance: 2 }
    ];
    expect(selectSendSourceEntry(entries, { symbolKey: 'usdc', preferredAssetId: 'NEP141:USDC.OMFT.NEAR' }).chosen.key).toBe('eth|1|');
    expect(selectSendSourceEntry(entries, { symbolKey: 'USDC', preferredChainKey: 'arb' }).chosen.key).toBe('arb|3|');
    expect(selectSendSourceEntry(entries, { symbolKey: 'USDC' }).chosen.key).toBe('base|2|');
    expect(selectSendSourceEntry(entries, { symbolKey: 'BONK' }).chosen).toBe(null);
  });
});
