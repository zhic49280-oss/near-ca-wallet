import { describe, expect, it } from 'vitest';
import {
  findSecretLeaks,
  isSecretKey,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks,
  SecretLeakError
} from '../../src/domain/wallet/secret-scan.mjs';
import {
  WalletRecordError,
  isSecretField,
  splitWalletState
} from '../../src/domain/wallet/wallet-record.mjs';

const MNEMONIC_12 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MNEMONIC_24 = `${MNEMONIC_12} agent agent agent agent agent agent agent agent agent agent agent art`;
const EVM_KEY_HEX = `0x${'ab'.repeat(32)}`;
const EVM_KEY_HEX_2 = `0x${'7f'.repeat(32)}`;

const CLEAN_STATE = {
  activeWalletId: 'w1',
  wallets: [
    {
      id: 'w1',
      name: 'Main wallet',
      accountType: 'mpc',
      nearAddress: 'alice.near',
      nearPublicKey: 'ed25519:Anmv9kQeLwzJRxYt2yqXmQ2f9Q7CJ5o4J8uPq7sYc2Cw',
      evmAddress: '0x0000000000000000000000000000000000000001',
      solAddress: 'So11111111111111111111111111111111111111112',
      nativeBalances: { near: 1.25, sol: 0.5, eth: 0.01 },
      erc20Balances: { eth: { '0x0000000000000000000000000000000000000002': 12.5 } },
      biometricEnabled: true,
      note: 'Near wallet ready for daily use'
    }
  ]
};

describe('findSecretLeaks：敏感键深扫', () => {
  it('嵌套对象命中并返回带下标的路径', () => {
    const state = {
      activeWalletId: 'w1',
      wallets: [{ id: 'w1', evmPrivateKey: EVM_KEY_HEX }]
    };
    expect(findSecretLeaks(state)).toEqual(['wallets[0].evmPrivateKey']);
  });

  it('数组内多个钱包按出现顺序返回', () => {
    const state = [
      { id: 'w1', mnemonic: MNEMONIC_12 },
      { id: 'w2', nested: { deeper: { solSecretKey: 'sol-secret' } } }
    ];
    expect(findSecretLeaks(state)).toEqual([
      '[0].mnemonic',
      '[1].nested.deeper.solSecretKey'
    ]);
  });

  it('驼峰 / 下划线 / 全大写变体都命中', () => {
    const variants = {
      evm_private_key: 'x1',
      PRIVATE_KEY: 'x2',
      sol_private_key: 'x3',
      solSecretKey: 'x4',
      btcPrivateKey: 'x5',
      pearlPrivateKey: 'x6',
      nearPrivateSeedHex: 'x7',
      seed: 'x8',
      secretKey: 'x9',
      walletMnemonic: 'x10',
      seedPhrase: 'x11'
    };
    const paths = findSecretLeaks(variants).sort();
    expect(paths).toEqual(Object.keys(variants).sort());
    for (const key of Object.keys(variants)) {
      expect(isSecretKey(key)).toBe(true);
    }
  });

  it('普通公开字段不误报', () => {
    expect(findSecretLeaks(CLEAN_STATE)).toEqual([]);
    for (const key of ['publicKey', 'nearPublicKey', 'seedlingCount', 'privateNote', 'secretary', 'mnemonicHintText']) {
      expect(isSecretKey(key)).toBe(false);
    }
  });

  it('处理环引用而不死循环', () => {
    const node = { id: 'w1' };
    node.self = node;
    node.wallets = [{ id: 'w2', btcPrivateKey: 'btc-secret' }];
    expect(findSecretLeaks(node)).toEqual(['wallets[0].btcPrivateKey']);
  });

  it('keys:false 时忽略键名，只看字符串值', () => {
    const state = { wallets: [{ id: 'w1', mnemonic: MNEMONIC_12, meta: 'clean text' }] };
    expect(findSecretLeaks(state, { keys: false })).toEqual([]);
    expect(findSecretLeaks(state)).toEqual(['wallets[0].mnemonic']);
  });
});

describe('findSecretLeaks：字符串值里的残留 secret', () => {
  it('识别 JSON.stringify 后的对象字符串（报外层路径，不报内部字段）', () => {
    const state = {
      wallets: [{ id: 'w1', backupMeta: JSON.stringify({ mnemonic: MNEMONIC_12 }) }]
    };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['wallets[0].backupMeta']);
  });

  it('识别 JSON.stringify 后的 0x 私钥字符串', () => {
    const state = { cache: { lastSigned: JSON.stringify({ evmPrivateKey: EVM_KEY_HEX_2 }) } };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['cache.lastSigned']);
  });

  it('识别直接躺在字符串值里的明文助记词（12 / 24 词）', () => {
    const state = { a: { phrase: MNEMONIC_12 }, b: { phrase: MNEMONIC_24 } };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['a.phrase', 'b.phrase']);
  });

  it('识别字符串里的 0x + 64 hex 私钥', () => {
    const state = { debug: { dump: `key=${EVM_KEY_HEX};nonce=1` } };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['debug.dump']);
  });

  it('裸 64 hex（可能是交易哈希）与普通文案不误报', () => {
    const state = {
      txHash: 'abcdef0123456789'.repeat(4),
      note: 'The wallet is ready; near balance looks fine.',
      lowerNote: 'wallet ready for daily use with near and sol'
    };
    expect(findSecretLeaks(state, { keys: false })).toEqual([]);
  });

  it('已知保守边界：整串恰好 12 个全小写短词会按助记词上报（宁可误报不漏报）', () => {
    const state = { note: 'one two three four five six seven eight nine ten eleven twelve' };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['note']);
  });
});

describe('findSecretLeaks：JSON 编码后的字符串标量与多层编码', () => {
  it('JSON.stringify 后的纯助记词标量（带引号）命中，报外层路径', () => {
    const state = { wallets: [{ id: 'w1', note: JSON.stringify(MNEMONIC_12) }] };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['wallets[0].note']);
    expect(findSecretLeaks(state)).toEqual(['wallets[0].note']);
  });

  it('双重 JSON.stringify 的对象字符串仍按外层路径上报一次', () => {
    const twice = JSON.stringify(JSON.stringify({ mnemonic: MNEMONIC_12 }));
    expect(findSecretLeaks({ meta: twice }, { keys: false })).toEqual(['meta']);
  });

  it('双重 JSON.stringify 的纯助记词标量也命中', () => {
    const twice = JSON.stringify(JSON.stringify(MNEMONIC_24));
    expect(findSecretLeaks({ a: { b: twice } }, { keys: false })).toEqual(['a.b']);
  });

  it('多层编码超过扫描深度预算时 fail-closed，错误不含值', () => {
    // 用只能在解析后识别（键名型）的秘密，确保预算机制本身被覆盖：
    // 助记词/0x 私钥现在在任意位置都会被直接识别，不再需要靠深度预算触发。
    const encoded = JSON.stringify(JSON.stringify(JSON.stringify({ privateKey: 'marker-nested-value' })));
    let error = null;
    try {
      findSecretLeaks({ meta: encoded }, { maxDepth: 2 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(error.message).toContain('depth');
    expect(JSON.stringify([error.message, error.leakPaths])).not.toContain('marker-nested-value');
  });

  it('普通带引号字符串不会误报，也不会自循环', () => {
    expect(findSecretLeaks({ note: JSON.stringify('wallet ready for daily use') }, { keys: false })).toEqual([]);
    expect(findSecretLeaks({ q: '""' }, { keys: false })).toEqual([]);
    expect(findSecretLeaks({ q: '"x"' }, { keys: false })).toEqual([]);
  });
});

describe('findSecretLeaks：助记词任意位置 / 大小写变体', () => {
  it('带前置文案的助记词命中（非整串恰好 12 词）', () => {
    const state = { wallets: [{ id: 'w1', note: `Recovery phrase: ${MNEMONIC_12} (keep offline)` }] };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['wallets[0].note']);
  });

  it('全大写 / 混合大小写助记词命中', () => {
    const upper = MNEMONIC_12.toUpperCase();
    const mixed = MNEMONIC_12.replace('abandon', 'Abandon').replace('about', 'About');
    expect(findSecretLeaks({ a: upper, b: mixed }, { keys: false })).toEqual(['a', 'b']);
  });

  it('前缀助记词被 JSON.stringify 包裹后仍命中，报外层路径', () => {
    const state = { wallets: [{ id: 'w1', backupMeta: JSON.stringify(`seed saved: ${MNEMONIC_24}`) }] };
    expect(findSecretLeaks(state, { keys: false })).toEqual(['wallets[0].backupMeta']);
    expect(findSecretLeaks(state)).toEqual(['wallets[0].backupMeta']);
  });

  it('普通长句（词间被短词/长词/数字断开）不误报', () => {
    const state = {
      a: 'please note that this wallet has been recovered from the original seed material',
      b: 'the wallet was restored at 12:30 and the balance looks correct after sync',
      c: 'Recovery phrase is stored in your password manager, not in the app'
    };
    expect(findSecretLeaks(state, { keys: false })).toEqual([]);
  });
});

describe('findSecretLeaks：返回值不含秘密内容', () => {
  it('路径数组里不出现任何 secret 值', () => {
    const state = {
      wallets: [
        { id: 'w1', mnemonic: MNEMONIC_12, evmPrivateKey: EVM_KEY_HEX },
        { id: 'w2', meta: JSON.stringify({ solSecretKey: 'sol-secret-marker-value' }) }
      ]
    };
    const paths = findSecretLeaks(state);
    const serialized = JSON.stringify(paths);
    expect(paths.length).toBeGreaterThan(0);
    expect(serialized).not.toContain('abandon');
    expect(serialized).not.toContain(EVM_KEY_HEX);
    expect(serialized).not.toContain('sol-secret-marker-value');
    for (const path of paths) {
      expect(typeof path).toBe('string');
      expect(path).not.toMatch(/abandon|0xabab|sol-secret-marker/);
    }
  });
});

describe('scrubSecretLeaks：按路径清除字符串残留', () => {
  it('清空命中的字符串叶子，且不修改入参', () => {
    const state = {
      wallets: [{ id: 'w1', backupMeta: JSON.stringify({ mnemonic: MNEMONIC_12 }), note: 'keep me' }]
    };
    const frozen = JSON.stringify(state);
    const paths = findSecretLeaks(state, { keys: false });
    const cleaned = scrubSecretLeaks(state, paths);
    expect(paths).toEqual(['wallets[0].backupMeta']);
    expect(cleaned.wallets[0].backupMeta).toBe('');
    expect(cleaned.wallets[0].note).toBe('keep me');
    expect(cleaned.wallets[0].id).toBe('w1');
    expect(JSON.stringify(state)).toBe(frozen);
    expect(findSecretLeaks(cleaned, { keys: false })).toEqual([]);
  });

  it('数组下标路径同样可清除', () => {
    const state = [{ id: 'w1', dump: EVM_KEY_HEX }, { id: 'w2', dump: 'clean' }];
    const cleaned = scrubSecretLeaks(state, findSecretLeaks(state, { keys: false }));
    expect(cleaned[0].dump).toBe('');
    expect(cleaned[1].dump).toBe('clean');
  });
});

describe('splitWalletState：public 装配路径拦截字符串残留 secret', () => {
  it('嵌套字符串里带助记词时抛 WALLET_PUBLIC_SECRET_LEAK，错误信息只含路径不含值', () => {
    const legacyState = {
      activeWalletId: 'w1',
      wallets: [{ id: 'w1', nearAddress: 'alice.near', backupMeta: JSON.stringify({ mnemonic: MNEMONIC_12 }) }]
    };
    let error = null;
    try {
      splitWalletState(legacyState);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(WalletRecordError);
    expect(error.code).toBe('WALLET_PUBLIC_SECRET_LEAK');
    expect(error.message).toContain('wallets[0].backupMeta');
    expect(error.message).not.toContain('abandon');
  });

  it('干净 state 正常返回 public / secret 拆分', () => {
    const split = splitWalletState({ wallets: [{ id: 'w1', mnemonic: MNEMONIC_12, nearAddress: 'alice.near' }] });
    expect(split.publicState.wallets[0]).toEqual({ id: 'w1', nearAddress: 'alice.near' });
    expect(split.secretPayload.wallets[0].mnemonic).toBe(MNEMONIC_12);
    expect(findSecretLeaks(split.publicState)).toEqual([]);
  });
});

describe('splitWalletState：normalized secret key 变体 fail-closed', () => {
  it('EVM_PRIVATE_KEY / sol_private_key / near_private_seed_hex 归入 secret，不进 public', () => {
    const split = splitWalletState({
      wallets: [
        {
          id: 'w',
          nearAddress: 'alice.near',
          EVM_PRIVATE_KEY: 'marker-evm',
          sol_private_key: 'marker-sol',
          near_private_seed_hex: 'marker-near'
        }
      ]
    });
    expect(split.publicState.wallets[0]).toEqual({ id: 'w', nearAddress: 'alice.near' });
    expect(findSecretLeaks(split.publicState)).toEqual([]);
    expect(split.secretPayload.wallets[0]).toEqual({
      id: 'w',
      EVM_PRIVATE_KEY: 'marker-evm',
      sol_private_key: 'marker-sol',
      near_private_seed_hex: 'marker-near'
    });
  });

  it('深层嵌套的变体键仍被拒绝，错误信息只含路径不含值', () => {
    let error = null;
    try {
      splitWalletState({ wallets: [{ id: 'w', meta: { EVM_PRIVATE_KEY: 'marker-value' } }] });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(WalletRecordError);
    expect(error.code).toBe('WALLET_PUBLIC_SECRET_LEAK');
    expect(error.message).toContain('wallets[0].meta.EVM_PRIVATE_KEY');
    expect(error.message).not.toContain('marker-value');
  });

  it('isSecretField 归一化匹配大小写 / 下划线 / kebab 变体', () => {
    for (const key of ['EVM_PRIVATE_KEY', 'PRIVATE_KEY', 'sol_private_key', 'near-private-seed-hex', 'walletMnemonic', 'SecretKey']) {
      expect(isSecretField(key)).toBe(true);
    }
    for (const key of ['publicKey', 'nearPublicKey', 'privateNote', 'secretary', 'seedlingCount', 'mnemonicHintText']) {
      expect(isSecretField(key)).toBe(false);
    }
  });
});

describe('assertNoSecretFieldLeaks：state 装配前 fail-closed', () => {
  it('字段型秘密抛带 code 的错误，错误里只有路径', () => {
    let error = null;
    try {
      assertNoSecretFieldLeaks(
        { wallets: [{ id: 'w', EVM_PRIVATE_KEY: 'marker-value' }] },
        { code: 'WALLET_LEGACY_SECRETS_BLOCKED', label: 'legacy wallet state' }
      );
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(error.leakPaths).toEqual(['wallets[0].EVM_PRIVATE_KEY']);
    expect(error.message).not.toContain('marker-value');
  });

  it('只有字符串值残留时不阻塞（交给 scrubSecretLeaks），字段命中才阻塞', () => {
    expect(
      assertNoSecretFieldLeaks({ wallets: [{ id: 'w', backupMeta: JSON.stringify({ mnemonic: MNEMONIC_12 }) }] })
    ).toEqual([]);
    expect(() => assertNoSecretFieldLeaks({ wallets: [{ id: 'w', mnemonic: MNEMONIC_12 }] })).toThrowError(SecretLeakError);
  });
});

describe('findSecretLeaks：扫描预算耗尽必须 fail-closed（不得当作无泄漏）', () => {
  function nested(privateKeyAtBottom, levels) {
    let node = { privateKey: privateKeyAtBottom };
    for (let index = 0; index < levels; index += 1) node = { level: node };
    return node;
  }

  it('深度超过 maxDepth 时抛 WALLET_SECRET_SCAN_INCOMPLETE，错误只暴露原因/路径不含值', () => {
    let error = null;
    try {
      findSecretLeaks({ wallets: [{ id: 'w1', payload: nested(EVM_KEY_HEX, 6) }] }, { maxDepth: 3 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(error.message).toContain('depth');
    expect(error.message).toContain('wallets[0].payload');
    expect(error.message).not.toContain(EVM_KEY_HEX);
    expect(JSON.stringify(error.leakPaths)).not.toContain(EVM_KEY_HEX);
  });

  it('节点数超过 maxNodes 时抛 INCOMPLETE（秘密位于预算之后也一样）', () => {
    const wallets = [];
    for (let index = 0; index < 50; index += 1) wallets.push({ id: `w${index}`, meta: { index } });
    wallets.push({ id: 'secret_at_end', privateKey: EVM_KEY_HEX });
    let error = null;
    try {
      findSecretLeaks({ wallets }, { maxNodes: 20 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(error.message).toContain('node-count');
    expect(JSON.stringify([error.message, error.leakPaths])).not.toContain(EVM_KEY_HEX);
  });

  it('字符串长度超过 maxStringLength 时抛 INCOMPLETE，而不是静默跳过', () => {
    const payload = JSON.stringify({ note: 'x'.repeat(200), mnemonic: MNEMONIC_12 });
    let error = null;
    try {
      findSecretLeaks({ meta: payload }, { maxStringLength: 50 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(error.message).toContain('string-length');
    expect(JSON.stringify([error.message, error.leakPaths])).not.toContain('abandon');
  });

  it('默认预算可完整扫描审阅用三类 payload（>10 层 / >5,000 节点 / >20,000 字符串）', () => {
    expect(findSecretLeaks({ wallets: [{ id: 'w1', payload: nested(EVM_KEY_HEX, 20) }] })).toHaveLength(1);

    const nodes = [];
    for (let index = 0; index < 6000; index += 1) nodes.push({ index });
    nodes.push({ privateKey: EVM_KEY_HEX });
    expect(findSecretLeaks({ wallets: [{ id: 'w2', nodes }] })).toEqual(['wallets[0].nodes[6000].privateKey']);

    const longJson = JSON.stringify({ note: 'n'.repeat(25000), mnemonic: MNEMONIC_12 });
    expect(findSecretLeaks({ wallets: [{ id: 'w3', backupMeta: longJson }] }, { keys: false })).toEqual([
      'wallets[0].backupMeta'
    ]);
  });

  it('assertNoSecretFieldLeaks 在预算耗尽时不静默放行', () => {
    let error = null;
    try {
      assertNoSecretFieldLeaks({ wallets: [nested(MNEMONIC_12, 8)] }, { maxDepth: 3 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(SecretLeakError);
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(JSON.stringify([error.message, error.leakPaths])).not.toContain('abandon');
  });
});
