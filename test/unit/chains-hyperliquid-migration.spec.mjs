// 真实行为测试：hyperliquid-perps.js 拆分后的 Chains（签名/下单/查询请求）与 Domain（仓位/保证金/订单校验）。
// 关键数值使用已知答案：10x 逐仓 60000 强平 54600（maxLeverage=50 → mmr=1/100）、msgpack 字节向量、
// EIP-712 action hash 定值（由迁移前实现冻结）、14 个 K 线周期毫秒值。
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createHyperliquidChainAdapter } from '../../src/chains/hyperliquid/index.mjs';
import {
  attachTpslOrdersToPositions,
  parseHlClearinghouseState
} from '../../src/domain/perps/hl-market-data.mjs';
import { createHyperliquidApi } from '../../src/domain/perps/hl-service.mjs';

const require = createRequire(import.meta.url);
const ethersLib = require('../../ethers.umd.min.js');

function fakeChain(overrides = {}) {
  const posts = [];
  const base = {
    postHlInfo: vi.fn(async () => ({})),
    postHlExchange: vi.fn(async ({ action }) => {
      posts.push(action);
      return { status: 'ok', response: { data: { statuses: [{ resting: { oid: 1 } }] } } };
    }),
    signHlL1Action: vi.fn(async ({ action }) => ({
      nonce: 1700000000000,
      signature: { r: '0x01', s: '0x02', v: 27 },
      action
    })),
    signHlUserSignedAction: vi.fn(async ({ action }) => ({
      action,
      signature: { r: '0x01', s: '0x02', v: 27 }
    })),
    nextHlNonce: vi.fn(() => 1700000000123),
    computeHlActionHash: vi.fn(() => '0x' + '11'.repeat(32)),
    ...overrides
  };
  base.posts = posts;
  return base;
}

function makeApi(chainOverrides = {}, ports = {}) {
  const chain = fakeChain(chainOverrides);
  const api = createHyperliquidApi({
    chain,
    getState: () => ({ lang: 'zh' }),
    getContracts: () => ({}),
    getIntents: () => null,
    ...ports
  });
  return { api, chain };
}

describe('Chains · Hyperliquid 签名与序列化', () => {
  const adapter = createHyperliquidChainAdapter({ getEthers: () => ethersLib });

  it('msgpack 编码字节与迁移前逐字节一致（含 uint64 与负数）', () => {
    const cancel = adapter.msgpackEncode({ type: 'cancel', cancels: [{ a: 0, o: 123456789012 }] });
    expect(Buffer.from(cancel).toString('hex')).toBe(
      '82a474797065a663616e63656ca763616e63656c739182a16100a16fcf0000001cbe991a14'
    );
    expect(Buffer.from(adapter.msgpackEncode([-1, -33, true, false, null])).toString('hex')).toBe(
      '95ffd0dfc3c2c0'
    );
  });

  it('EIP-712 action hash 已知答案（无 vault / 带 vault / expiresAfter）', () => {
    const action = {
      type: 'order',
      orders: [{ a: 0, b: true, p: '60000', s: '0.01', r: false, t: { limit: { tif: 'Ioc' } } }],
      grouping: 'na'
    };
    expect(adapter.computeHlActionHash(action, 1700000000000)).toBe(
      '0x38ae348aea4fb9e10ecbc83b5c597e88c5e0f1281d69dc5c6048232439d41abc'
    );
    expect(
      adapter.computeHlActionHash(action, 1700000000000, '0x1111111111111111111111111111111111111111')
    ).toBe('0x26310df6c13f11056c87560dd90461f79af44f6c28d968fe49e2faf070225b05');
    expect(adapter.computeHlActionHash(action, 1700000000000, null, 1700000060000)).toBe(
      '0xd0c8dbe2dce4094602cc65ac842656e4109fac38611f9daa9344ebec87b65fe4'
    );
  });

  it('L1 签名经 EIP-712 typed data 可恢复出钱包地址', async () => {
    const wallet = ethersLib.Wallet.createRandom();
    const contracts = {
      signEvmTypedDataUnified: async ({ domain, types, value }) => {
        const sig = await wallet.signTypedData(domain, types, value);
        const parsed = ethersLib.Signature.from(sig);
        return { r: parsed.r, s: parsed.s, v: parsed.v, signature: sig, signerAddress: wallet.address };
      }
    };
    const signedAdapter = createHyperliquidChainAdapter({ getEthers: () => ethersLib, getContracts: () => contracts });
    const action = { type: 'updateLeverage', asset: 0, isCross: false, leverage: 5 };
    const signed = await signedAdapter.signHlL1Action({ wallet: { evmAddress: wallet.address }, action, nonce: 1700000001234 });
    const recovered = ethersLib.verifyTypedData(
      signedAdapter.HL_EIP712_L1_DOMAIN,
      signedAdapter.HL_AGENT_EIP712_TYPES,
      { source: 'a', connectionId: signed.connectionId },
      signed.signatureHex
    );
    expect(recovered.toLowerCase()).toBe(wallet.address.toLowerCase());
  });
});

describe('Domain · 仓位 / 保证金 / 强平已知答案', () => {
  it('10x 逐仓：标记价 60000、maxLeverage=50 → 预强平 54600；maxLeverage=100 → 54300', () => {
    const { api } = makeApi();
    expect(api.computeEstimatedLiqPrice({ markPx: 60000, leverage: 10, isLong: true, maxLeverage: 50 })).toBe(54600);
    expect(api.computeEstimatedLiqPrice({ markPx: 60000, leverage: 10, isLong: true })).toBe(54300);
    expect(api.computeEstimatedLiqPrice({ markPx: 60000, leverage: 10, isLong: false, maxLeverage: 50 })).toBeCloseTo(65400, 6);
  });

  it('价格/数量/金额格式化不丢整数零', () => {
    const { api } = makeApi();
    expect(api.formatHlPrice(1200, 6)).toBe('1200');
    expect(api.formatHlPrice(0.000123456, 0)).toBe('0.000123');
    expect(api.formatHlSize(1.2399, 2)).toBe('1.23');
    expect(api.formatHlUsdcAmount('25.5000009')).toBe('25.5');
  });

  it('14 个 K 线周期与毫秒换算', () => {
    const { api } = makeApi();
    expect(api.HL_CANDLE_INTERVALS).toEqual([
      '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M'
    ]);
    expect(api.getHlCandleIntervalMs('1m')).toBe(60_000);
    expect(api.getHlCandleIntervalMs('1M')).toBe(2_592_000_000);
    expect(api.isSupportedHlCandleInterval('1s')).toBe(false);
  });

  it('持仓映射 + 止盈止损回填（HIP-3 coin 保留 dex 标签）', () => {
    const positions = [
      {
        coin: 'xyz:CRCL',
        szi: '1',
        entryPx: '67.50',
        positionValue: '50.10',
        unrealizedPnl: '-17.40',
        liquidationPx: '21.53',
        marginUsed: '5.06',
        leverage: { value: 10, type: 'isolated' }
      }
    ];
    const ch = {
      marginSummary: { accountValue: '250', totalMarginUsed: '5.06' },
      withdrawable: '244.94',
      assetPositions: [{ position: positions[0] }]
    };
    const parsed = parseHlClearinghouseState(ch, [
      { coin: 'xyz:CRCL', oid: 7001, orderType: 'Take Profit Market', isTrigger: true, triggerPx: '80.0' },
      { coin: 'xyz:CRCL', oid: 7002, orderType: 'Stop Market', isTrigger: true, triggerPx: '25.0' }
    ]);
    attachTpslOrdersToPositions(positions, []);
    expect(parsed.accountValue).toBe(250);
    expect(parsed.availableMargin).toBe(244.94);
    expect(parsed.positions[0].absSize).toBe(1);
    expect(parsed.positions[0].isLong).toBe(true);
    expect(parsed.positions[0].dex).toBe('xyz');
    expect(parsed.positions[0].tpTriggerPx).toBe(80);
    expect(parsed.positions[0].slTriggerPx).toBe(25);
    expect(positions[0].tpTriggerPx).toBeNull();
  });
});

describe('Domain · 下单前置校验先于任何签名/网络', () => {
  it('名义价值 < $10 直接拒绝', async () => {
    const { api, chain } = makeApi();
    await expect(
      api.placeHlPerpOrder({
        wallet: {},
        market: { index: 0, name: 'BTC', szDecimals: 5, maxLeverage: 40, markPx: 90000 },
        isBuy: true,
        size: 0.00005,
        orderType: 'market',
        leverage: 5,
        availableMargin: 100
      })
    ).rejects.toThrow(/\$10/);
    expect(chain.signHlL1Action).not.toHaveBeenCalled();
    expect(chain.postHlExchange).not.toHaveBeenCalled();
  });

  it('可用保证金不足直接拒绝', async () => {
    const { api, chain } = makeApi();
    await expect(
      api.placeHlPerpOrder({
        wallet: {},
        market: { index: 0, name: 'BTC', szDecimals: 5, maxLeverage: 40, markPx: 90000 },
        isBuy: true,
        size: 0.01,
        orderType: 'market',
        leverage: 5,
        availableMargin: 50
      })
    ).rejects.toThrow(/保证金|margin/i);
    expect(chain.signHlL1Action).not.toHaveBeenCalled();
  });

  it('限价 + TP/SL 正常提交：先 updateLeverage 再 normalTpsl 三腿订单', async () => {
    const { api, chain } = makeApi();
    const res = await api.placeHlPerpOrder({
      wallet: {},
      market: { index: 0, name: 'BTC', szDecimals: 5, maxLeverage: 40, markPx: 90000 },
      isBuy: true,
      size: 0.002,
      orderType: 'limit',
      limitPrice: 90000,
      leverage: 5,
      tpPrice: 98000,
      slPrice: 86000,
      availableMargin: 100
    });
    expect(res.ok).toBe(true);
    expect(chain.posts.map((a) => a.type)).toEqual(['updateLeverage', 'order']);
    expect(chain.posts[1].grouping).toBe('normalTpsl');
    expect(chain.posts[1].orders).toHaveLength(3);
    expect(chain.posts[1].orders[1].t.trigger.tpsl).toBe('tp');
    expect(chain.posts[1].orders[2].t.trigger.tpsl).toBe('sl');
  });

  it('持仓止盈价方向错误时拒绝且不发网络', async () => {
    const { api, chain } = makeApi();
    await expect(
      api.updateHlPositionTpSl({
        wallet: {},
        market: { index: 0, name: 'BTC', szDecimals: 5, markPx: 90000 },
        position: { coin: 'BTC', isLong: true, absSize: 1 },
        tpPrice: 85000
      })
    ).rejects.toThrow(/止盈价方向|Invalid TP/i);
    expect(chain.postHlExchange).not.toHaveBeenCalled();
  });
});

describe('Domain · 行情查询编排', () => {
  it('盘口 20 档汇总与买卖比', async () => {
    const { api } = makeApi({
      postHlInfo: async () => ({
        levels: [
          [{ px: '61500', sz: '2.5', n: 4 }, { px: '61499', sz: '1.5', n: 2 }],
          [{ px: '61501', sz: '1.0', n: 3 }]
        ]
      })
    });
    const ob = await api.fetchHlOrderbook('BTC');
    expect(ob.bidTotalSz).toBe(4);
    expect(ob.bidOrderCount).toBe(6);
    expect(ob.askTotalSz).toBe(1);
    expect(ob.bidRatioPct).toBe(80);
    expect(ob.bids).toHaveLength(2);
  });

  it('HIP-3 市场资产索引 = 100000 + dexIdx*10000 + i', async () => {
    const { api } = makeApi({
      postHlInfo: async (body) => {
        if (body.type === 'perpDexs') return [null, { name: 'xyz' }];
        if (body.dex === 'xyz') {
          return [
            { universe: [{ name: 'xyz:CRCL', szDecimals: 2, maxLeverage: 10, onlyIsolated: true }] },
            [{ markPx: '50.10', prevDayPx: '48.90', dayNtlVlm: '8347634' }]
          ];
        }
        return [
          { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
          [{ markPx: '60900', prevDayPx: '60000', dayNtlVlm: '2950000000' }]
        ];
      }
    });
    const markets = await api.fetchHlMarkets();
    const crcl = markets.find((m) => m.name === 'xyz:CRCL');
    expect(markets[0].name).toBe('BTC');
    expect(crcl.index).toBe(110000);
    expect(crcl.dex).toBe('xyz');
    expect(crcl.category).toBe('stocks');
    expect(crcl.pairLabel).toBe('CRCL-USDC');
  });
});
