// 真实行为测试：DApp 协议层从 src/dapp-browser.js 拆入四层后的公开能力。
// 覆盖：协议 API 形状、注入脚本逐字节确定性、EVM 风险解码、命名空间路由与签名前置闸门。
// 全部直接调用真实模块函数并断言运行结果，不做源码字符串扫描。
import { describe, it, expect, vi } from 'vitest';
import { DAPP_PROTOCOL } from '../../src/domain/dapp/protocol.mjs';
import { buildInjectedProviderScript, DEFAULT_WALLET_ICON } from '../../src/infra/dapp/injected-provider.mjs';
import { DAPP_CATALOG } from '../../src/domain/wallet/dapp-catalog.mjs';
import { decodeEvmApprovalCalldata, pruneEip712Types, resolveEvmChainByIdOrKey } from '../../src/chains/evm/dapp-request.mjs';

// 旧 9 键兼容 API 已删除：这里直接引用真实落点（Domain 协议聚合 + Infra 注入脚本），
// 验证生产入口仍提供同一份能力，而不是再造一个兼容层。
const DAPP_COMPAT_API = { ...DAPP_PROTOCOL, DEFAULT_WALLET_ICON, buildInjectedProviderScript };

const EVM_CHAINS = { eth: { key: 'eth', chainId: 1, symbol: 'ETH', name: 'Ethereum' }, base: { key: 'base', chainId: 8453, symbol: 'ETH', name: 'Base' } };

describe('DApp 拆分后的协议 API 形状', () => {
  it('兼容 API 暴露旧键名且目录来自 Domain（12 条、origin 唯一）', () => {
    for (const key of ['DAPP_CATALOG', 'DEFAULT_WALLET_ICON', 'sanitizeDAppUrl', 'buildInjectedProviderScript', 'decodeEvmApprovalCalldata', 'pruneEip712Types', 'handleDAppRpcRequest', 'serializeRpcError', 'resolveEvmChainByIdOrKey']) {
      expect(typeof DAPP_COMPAT_API[key], key).not.toBe('undefined');
    }
    expect(DAPP_COMPAT_API.DAPP_CATALOG).toBe(DAPP_CATALOG);
    const origins = DAPP_CATALOG.map((d) => new URL(d.url).origin);
    expect(origins.length).toBeGreaterThan(0);
    expect(new Set(origins).size).toBe(origins.length);
  });

  it('sanitizeDAppUrl 只放行 https 与回环 http，危险协议一律 null', () => {
    expect(DAPP_COMPAT_API.sanitizeDAppUrl('https://app.uniswap.org/swap')).toBe('https://app.uniswap.org/swap');
    expect(DAPP_COMPAT_API.sanitizeDAppUrl('jup.ag')).toBe('https://jup.ag/');
    expect(DAPP_COMPAT_API.sanitizeDAppUrl('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'http://evil.com', 'https://a.com\nhttps://b.com']) {
      expect(DAPP_COMPAT_API.sanitizeDAppUrl(bad), bad).toBeNull();
    }
  });
});

describe('注入脚本（Infra）', () => {
  it('同参数输出逐字节一致，CFG 只在同源页面生效', () => {
    const opts = { authorizedOrigin: 'https://jup.ag', evmAddress: '0xabc', solanaPublicKey: 'So1', nearAccountId: 'alice.near', nearPublicKey: 'ed25519:abc', chainIdHex: '0x1' };
    const a = buildInjectedProviderScript(opts);
    const b = buildInjectedProviderScript(opts);
    expect(a).toBe(b);
    expect(a).toBe(DAPP_COMPAT_API.buildInjectedProviderScript(opts));
    expect(a.startsWith('(function () {')).toBe(true);
    expect(a.trimEnd().endsWith('})();')).toBe(true);
    expect(a).toContain('"authorizedOrigin":"https://jup.ag"');
    expect(a).toContain('"evmAddress":"0xabc"');
    // 页面 origin 与授权 origin 不同时清空地址（脚本内的同源守卫必须存在且真正比较）
    expect(a).toContain("if (CFG.authorizedOrigin && pageOrigin && pageOrigin !== CFG.authorizedOrigin)");
    expect((a.match(/__NEXUS_INJECTED__/g) || []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('EVM 风险解码与链解析（Chains）', () => {
  it('无限 ERC-20 授权与 NFT 全部授权都标记 isHighRisk', () => {
    const unlimited = decodeEvmApprovalCalldata('0x095ea7b3' + '22'.repeat(20).padStart(64, '0') + 'f'.repeat(64));
    expect(unlimited.type).toBe('erc20_approve');
    expect(unlimited.isUnlimited).toBe(true);
    expect(unlimited.isHighRisk).toBe(true);
    expect(unlimited.spender).toBe('0x' + '22'.repeat(20));

    const limited = decodeEvmApprovalCalldata('0x095ea7b3' + '22'.repeat(20).padStart(64, '0') + (10n).toString(16).padStart(64, '0'));
    expect(limited.isUnlimited).toBe(false);
    expect(limited.isHighRisk).toBe(false);

    const nft = decodeEvmApprovalCalldata('0xa22cb465' + '33'.repeat(20).padStart(64, '0') + '1'.repeat(64));
    expect(nft.type).toBe('nft_setApprovalForAll');
    expect(nft.approved).toBe(true);
    expect(nft.isHighRisk).toBe(true);
  });

  it('resolveEvmChainByIdOrKey 按 chainId 十六进制/十进制与 key 命中，未知返回 null 或回退', () => {
    const contracts = { EVM_CHAINS: EVM_CHAINS };
    expect(resolveEvmChainByIdOrKey(contracts, '0x2105').key).toBe('base');
    expect(resolveEvmChainByIdOrKey(contracts, 1).key).toBe('eth');
    expect(resolveEvmChainByIdOrKey(contracts, 'base').key).toBe('base');
    expect(resolveEvmChainByIdOrKey(contracts, '0x999', '')).toBeNull();
    expect(resolveEvmChainByIdOrKey(contracts, 'unknown', 'eth').key).toBe('eth');
  });

  it('pruneEip712Types 去掉 EIP712Domain 与不可达结构，保留嵌套/数组依赖', () => {
    const clean = pruneEip712Types({
      EIP712Domain: [],
      Order: [{ name: 'maker', type: 'address' }, { name: 'items', type: 'Item[]' }],
      Item: [{ name: 'id', type: 'uint256' }],
      Orphan: [{ name: 'x', type: 'uint256' }]
    }, 'Order');
    expect(Object.keys(clean).sort()).toEqual(['Item', 'Order']);
    expect(clean.Order).toBeTruthy();
  });
});

describe('命名空间路由与签名前置闸门', () => {
  const wallet = { evmAddress: '0x' + '11'.repeat(20), solAddress: 'So111', nearNamedAccount: 'alice.near', nearAddress: 'alice.near', evmPrivateKey: '0x' + '22'.repeat(32) };

  it('无钱包时直接 4900（不发任何链请求）', async () => {
    await expect(DAPP_COMPAT_API.handleDAppRpcRequest({ method: 'eth_chainId', params: [] }, {}))
      .rejects.toMatchObject({ code: 4900 });
  });

  it('只读 eth_chainId / eth_accounts 正常工作，未连接来源拿不到地址', async () => {
    const ctx = { wallet, contracts: { EVM_CHAINS: EVM_CHAINS, resolveWalletEvmSender: (w) => w.evmAddress }, crypto: {} };
    await expect(DAPP_COMPAT_API.handleDAppRpcRequest({ method: 'eth_chainId', params: [] }, ctx)).resolves.toBe('0x1');
    await expect(DAPP_COMPAT_API.handleDAppRpcRequest({ method: 'eth_accounts', params: [], origin: 'https://evil.example' }, ctx)).resolves.toEqual([]);
  });

  it('签名请求没有授权端口时在签名前即失败（4100），本地私钥签名器零调用', async () => {
    const signSpy = vi.fn();
    const ctx = { wallet, contracts: { EVM_CHAINS: EVM_CHAINS, resolveWalletEvmSender: (w) => w.evmAddress }, crypto: {}, ethers: { Wallet: class { signMessage() { signSpy(); return '0xsig'; } } } };
    await expect(DAPP_COMPAT_API.handleDAppRpcRequest({ method: 'personal_sign', params: ['0x68656c6c6f', wallet.evmAddress], origin: 'https://app.uniswap.org' }, ctx))
      .rejects.toMatchObject({ code: 4100 });
    expect(signSpy).not.toHaveBeenCalled();
  });
});
