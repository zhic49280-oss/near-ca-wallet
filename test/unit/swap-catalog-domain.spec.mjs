// Domain 层 swap 目录/链兼容判定的真实行为测试（已知答案，不读源码文本）。
import { describe, expect, it } from 'vitest';
import {
  buildSwapTokenCatalog,
  createPrlCatalogToken,
  findSwapCatalogToken,
  isPrlSwapToken,
  isSameChainContractSwap,
  isSwapOriginSupported,
  isSwapTokenNative
} from '../../src/domain/swap/catalog.mjs';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const EVM_SENTINEL = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const ARC_USDC = '0x3600000000000000000000000000000000000000';

const tok = (over) => Object.assign({ assetId: 'id', symbol: 'TKN', blockchain: 'near', contractAddress: 'a.near' }, over);

describe('buildSwapTokenCatalog', () => {
  it('按 assetId 去重且保持调用方给定的优先级顺序', () => {
    const core = [tok({ assetId: 'nep141:usdc', symbol: 'USDC' })];
    const dex = [
      tok({ assetId: 'nep141:usdc', symbol: 'USDC' }), // 重复 assetId，丢弃
      tok({ assetId: 'sol:usdc', symbol: 'USDC', blockchain: 'sol', contractAddress: 'Mint1' })
    ];
    const list = buildSwapTokenCatalog({ coreTokens: core, dexTokens: dex });
    expect(list.map((t) => t.assetId)).toEqual(['nep141:usdc', 'sol:usdc']);
    expect(list[0]).toBe(core[0]);
  });

  it('链+符号+合约相同视为同一币，即使 assetId 不同', () => {
    const a = tok({ assetId: 'id-a', symbol: 'USDC', blockchain: 'base', contractAddress: BASE_USDC });
    const b = tok({ assetId: 'id-b', symbol: 'usdc', blockchain: 'BASE', contractAddress: BASE_USDC.toUpperCase() });
    const list = buildSwapTokenCatalog({ coreTokens: [a], liveTokens: [b] });
    expect(list).toHaveLength(1);
    expect(list[0].assetId).toBe('id-a');
  });

  it('PRL 记录排在内核币之后、DEX 币之前，价格缺失保留 null（不伪造行情）', () => {
    const usdc = tok({ assetId: 'nep141:usdc', symbol: 'USDC' });
    const dex = tok({ assetId: 'sol:bonk', symbol: 'BONK', blockchain: 'sol', contractAddress: 'BonkMint' });
    const prl = createPrlCatalogToken(null);
    const list = buildSwapTokenCatalog({ coreTokens: [usdc], dexTokens: [dex], prlToken: prl });
    expect(list.map((t) => t.symbol)).toEqual(['USDC', 'PRL', 'BONK']);
    expect(list[1].assetId).toBe('1cs_v1:near:nep141:prl.omft.near');
    expect(list[1].decimals).toBe(8);
    expect(list[1].price).toBeNull();
    expect(createPrlCatalogToken(1.23).price).toBe(1.23);
  });

  it('忽略缺少 assetId 的条目（目录里不允许无身份币种）', () => {
    const list = buildSwapTokenCatalog({ coreTokens: [{ symbol: 'X' }, tok({ assetId: 'ok' })] });
    expect(list.map((t) => t.assetId)).toEqual(['ok']);
  });
});

describe('findSwapCatalogToken', () => {
  const catalog = [tok({ assetId: 'from-id' }), tok({ assetId: 'to-id' })];

  it('大小写不敏感命中 assetId', () => {
    expect(findSwapCatalogToken(catalog, 'TO-ID').assetId).toBe('to-id');
  });

  it('找不到时回落到指定下标默认币种，越界返回 null', () => {
    expect(findSwapCatalogToken(catalog, 'missing', 1).assetId).toBe('to-id');
    expect(findSwapCatalogToken(catalog, 'missing', 9)).toBeNull();
    expect(findSwapCatalogToken(null, 'x')).toBeNull();
  });
});

describe('isSameChainContractSwap', () => {
  it('同链且双方都有合约地址才算链上 DEX', () => {
    expect(isSameChainContractSwap(tok({ blockchain: 'near' }), tok({ assetId: 'b', blockchain: 'near' }))).toBe(true);
    expect(isSameChainContractSwap(
      tok({ blockchain: 'sol', contractAddress: SOL_MINT }),
      tok({ assetId: 'b', blockchain: 'sol', contractAddress: 'Other' })
    )).toBe(true);
    expect(isSameChainContractSwap(
      tok({ blockchain: 'near', contractAddress: '' }),
      tok({ assetId: 'b', blockchain: 'near' })
    )).toBe(false);
    expect(isSameChainContractSwap(tok({ blockchain: 'near' }), tok({ assetId: 'b', blockchain: 'sol' }))).toBe(false);
    expect(isSameChainContractSwap(tok({ blockchain: 'btc', contractAddress: 'x' }), tok({ assetId: 'b', blockchain: 'btc', contractAddress: 'y' }))).toBe(false);
    expect(isSameChainContractSwap(null, tok({}))).toBe(false);
  });

  it('EVM 链清单可由调用方注入（不允许第二份硬编码清单）', () => {
    const a = tok({ blockchain: 'zzz', contractAddress: '0x1' });
    const b = tok({ assetId: 'b', blockchain: 'zzz', contractAddress: '0x2' });
    expect(isSameChainContractSwap(a, b, ['zzz'])).toBe(true);
    expect(isSameChainContractSwap(a, b, ['eth'])).toBe(false);
  });
});

describe('isSwapTokenNative', () => {
  it('各链原生哨兵地址都是原生币', () => {
    expect(isSwapTokenNative(tok({ blockchain: 'near', contractAddress: '' }))).toBe(true);
    expect(isSwapTokenNative(tok({ blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near' }))).toBe(true);
    expect(isSwapTokenNative(tok({ blockchain: 'sol', symbol: 'SOL', contractAddress: SOL_MINT }))).toBe(true);
    expect(isSwapTokenNative(tok({ blockchain: 'base', symbol: 'ETH', contractAddress: EVM_SENTINEL }))).toBe(true);
    expect(isSwapTokenNative(tok({ blockchain: 'arc', symbol: 'USDC', contractAddress: ARC_USDC }))).toBe(true);
    expect(isSwapTokenNative(tok({ blockchain: 'prl', contractAddress: 'x' }))).toBe(true);
  });

  it('普通 ERC20 / SPL / NEP-141 不是原生币', () => {
    expect(isSwapTokenNative(tok({ blockchain: 'base', symbol: 'USDC', contractAddress: BASE_USDC }))).toBe(false);
    expect(isSwapTokenNative(tok({ blockchain: 'sol', symbol: 'USDC', contractAddress: 'Mint1' }))).toBe(false);
    expect(isSwapTokenNative(tok({ blockchain: 'near', symbol: 'USDC', contractAddress: 'usdc.near' }))).toBe(false);
    expect(isSwapTokenNative(null)).toBe(false);
  });
});

describe('isSwapOriginSupported / isPrlSwapToken', () => {
  it('NEAR/PRL/SOL/BTC 与已注册 EVM 链可发起，未知链拒绝', () => {
    expect(isSwapOriginSupported(tok({ blockchain: 'near' }))).toBe(true);
    expect(isSwapOriginSupported(tok({ blockchain: 'prl' }))).toBe(true);
    expect(isSwapOriginSupported(tok({ blockchain: 'sol' }))).toBe(true);
    expect(isSwapOriginSupported(tok({ blockchain: 'btc' }))).toBe(true);
    expect(isSwapOriginSupported(tok({ blockchain: 'eth' }))).toBe(true);
    expect(isSwapOriginSupported(tok({ blockchain: 'unknown' }))).toBe(false);
    expect(isSwapOriginSupported(null)).toBe(false);
  });

  it('PRL 判定按符号（大小写不敏感）', () => {
    expect(isPrlSwapToken({ symbol: 'prl' })).toBe(true);
    expect(isPrlSwapToken({ symbol: 'PRL' })).toBe(true);
    expect(isPrlSwapToken({ symbol: 'USDC' })).toBe(false);
    expect(isPrlSwapToken(null)).toBe(false);
  });
});
