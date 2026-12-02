'use strict';

/**
 * C2-RPCGAS 真实接线：030/135 的薄 delegate 必须真的调用
 *   - src/domain/amounts/gas-estimate-service.mjs + src/chains/gas/estimator.mjs（Gas 估值）
 *   - src/domain/amounts/balance-guard.mjs（余额解析与前置校验）
 * 断言的是行为与返回值；失败链必须给出 exactFeeBaseUnits/liveBalanceBaseUnits = null（UI 显示 --），
 * 绝不把失败写成 0 或伪造 isLive。
 */

const {
  test,
  assert,
  chainContracts,
  jsonResponse,
  withMockedFetch
} = require('./helpers.js');

const bundle = require('../src/app-bundle.js');
const gasPlan = require('../src/domain/amounts/gas-plan.mjs');
const gasService = require('../src/domain/amounts/gas-estimate-service.mjs');
const gasChains = require('../src/chains/gas/index.mjs');
const balanceGuard = require('../src/domain/amounts/balance-guard.mjs');
const baseUnits = require('../src/domain/amounts/base-units.mjs');

const bridgeCalls = { gas: [], amounts: [] };

function installBridges() {
  bundle.installContractsDomainPorts({
    gas: {
      ...gasPlan,
      createGasEstimator: (ports) => {
        bridgeCalls.gas.push('createGasEstimator');
        return gasChains.createGasEstimator(ports);
      },
      createGasEstimationService: (config) => {
        bridgeCalls.gas.push('createGasEstimationService');
        return gasService.createGasEstimationService(config);
      }
    },
    amounts: new Proxy({ ...balanceGuard, ...baseUnits }, {
      get(target, prop) {
        const value = target[prop];
        if (typeof value === 'function') {
          return (...args) => {
            bridgeCalls.amounts.push(String(prop));
            return value(...args);
          };
        }
        return value;
      }
    })
  });
}

installBridges();

test('C2-RPCGAS：EVM 实时 Gas 走 Chains estimator + Domain 服务，1 gwei/21000 gas 已知答案', async () => {
  bridgeCalls.gas.length = 0;
  const wallet = {
    evmAddress: `0x${'1'.repeat(40)}`,
    nativeBalances: { eth: 1 }
  };
  await withMockedFetch(async (url, opts) => {
    const body = opts && opts.body ? String(opts.body) : '';
    if (body.includes('eth_gasPrice')) return jsonResponse({ jsonrpc: '2.0', id: 1, result: '0x3b9aca00' });
    if (body.includes('eth_getBalance')) return jsonResponse({ jsonrpc: '2.0', id: 2, result: '0xde0b6b3a7640000' });
    if (body.includes('eth_estimateGas')) return jsonResponse({ jsonrpc: '2.0', id: 3, result: '0x5208' });
    throw new Error(`Unexpected URL: ${url}`);
  }, async () => {
    const res = await chainContracts.estimateLiveNativeGasAsync({ wallet, chain: 'eth', kind: 'transfer' });
    assert.equal(res.isLive, true);
    assert.equal(res.exactFeeBaseUnits, '24150000021000');
    assert.equal(res.gasReserve, 0.000024150000021);
    assert.equal(res.liveBalanceBaseUnits, '1000000000000000000');
    assert.equal(res.meta.gasLimit, '21000');
  });
  assert.deepEqual(bridgeCalls.gas, ['createGasEstimator', 'createGasEstimationService']);
});

test('C2-RPCGAS：Solana 优先级费中位数 1M → exec 430000 lamports（旧分片不重复计算）', async () => {
  const wallet = { solAddress: 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK' };
  await withMockedFetch(async (url, opts) => {
    const body = opts && opts.body ? String(opts.body) : '';
    if (body.includes('getRecentPrioritizationFees')) {
      return jsonResponse({ jsonrpc: '2.0', id: 1, result: [{ prioritizationFee: 500000 }, { prioritizationFee: 1000000 }, { prioritizationFee: 1500000 }] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }, async () => {
    const res = await chainContracts.estimateLiveNativeGasAsync({ wallet, chain: 'sol', kind: 'dex_swap' });
    assert.equal(res.isLive, true);
    assert.equal(res.exactFeeBaseUnits, '430000');
    assert.equal(res.meta.medianPriorityFee, 1000000);
    assert.equal(res.meta.isNewSolAta, false);
  });
});

test('C2-RPCGAS：Gas 读取失败 → isLive=false、exact/liveBalance 为 null、gasReserve 回退非 0（UI 显示 --）', async () => {
  const wallet = { evmAddress: `0x${'1'.repeat(40)}`, nativeBalances: { eth: 1 } };
  await withMockedFetch(async () => { throw new Error('rpc offline'); }, async () => {
    const res = await chainContracts.estimateLiveNativeGasAsync({ wallet, chain: 'eth', kind: 'transfer' });
    assert.equal(res.isLive, false);
    assert.equal(res.exactFeeBaseUnits, null);
    assert.equal(res.liveBalanceBaseUnits, null);
    assert.notEqual(res.gasReserve, 0);
    assert.equal(res.gasReserve, chainContracts.DEFAULT_GAS_BUFFERS.eth);
    assert.deepEqual(res.meta, {});
  });
});

test('C2-RPCGAS：目标链 DEX 估值失败 → 目标链默认 buffer + exact null，且不写 0', async () => {
  await withMockedFetch(async () => { throw new Error('rpc offline'); }, async () => {
    const res = await chainContracts.estimateDestDexGasAsync({ chainKey: 'base' });
    assert.equal(res.isLive, false);
    assert.equal(res.exactFeeBaseUnits, null);
    assert.equal(res.gasReserve, 0.0003);
    assert.equal(res.kind, 'dest_dex');
  });
});

test('C2-RPCGAS：余额解析/前置校验走 Domain balance-guard，别名与 4 位小数文案可复核', () => {
  bridgeCalls.amounts.length = 0;
  const wallet = { nativeBalances: { eth: 1, near: 2 } };
  const res = chainContracts.validateSufficientChainBalance({
    wallet,
    chain: '  ETHEREUM  ',
    tokenSymbol: 'ETH',
    amount: 0.5,
    isNative: true
  });
  assert.equal(res.ok, true);
  assert.equal(res.available, 1);
  assert.equal(res.gasBuffer, 0.0015);
  assert.deepEqual(bridgeCalls.amounts, ['validateSufficientChainBalance']);

  assert.throws(
    () => chainContracts.validateSufficientChainBalance({ wallet, chain: 'ethereum', tokenSymbol: 'ETH', amount: 0.999, isNative: true }),
    (err) => err.code === 'INSUFFICIENT_BALANCE' && /1\.0000\s+ETH/.test(err.zhMessage) && /Insufficient ETH/.test(err.enMessage)
  );
  assert.equal(chainContracts.resolveWalletChainBalance(wallet, 'ethereum'), 1);
  assert.ok(bridgeCalls.amounts.includes('resolveWalletChainBalance'));
});
