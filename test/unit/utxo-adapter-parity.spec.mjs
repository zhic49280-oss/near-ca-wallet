// 真实行为测试：contracts-adapter 的 PRL/BTC 路径必须把参数交给 Domain 转账用例，
// 并把 Domain 返回值映射成统一的 { txHash, tag, fee, netSent }；缺少合约能力时显式失败。
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createLegacyContractsAdapters } from '../../src/chains/legacy/contracts-adapter.mjs';
import { executePearlTransferOnChain } from '../../src/domain/send/pearl-transfer.mjs';
import { executeBitcoinTransferOnChain } from '../../src/domain/send/bitcoin-transfer.mjs';

const require = createRequire(import.meta.url);
const engine = require('../../src/app-bundle.js').crypto;

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

async function wallets() {
  const pearl = await engine.derivePearlFromSeedAsync(MNEMONIC, "m/86'/808276'/0'/0/0", true);
  const pearlTo = await engine.derivePearlFromSeedAsync(MNEMONIC, "m/86'/808276'/0'/0/1", true);
  const btc = await engine.deriveBitcoinFromSeedAsync(MNEMONIC, "m/86'/0'/0'/0/0", true);
  const btcTo = await engine.deriveBitcoinFromSeedAsync(MNEMONIC, "m/86'/0'/0'/0/1", true);
  return { pearl, pearlTo, btc, btcTo };
}

function pearlTransport() {
  return vi.fn(async (path, options = {}) => {
    if (path.startsWith('/api/v2/utxo/')) {
      return [{ txid: '11'.repeat(32), vout: 0, value: '1049344800', confirmations: 10 }];
    }
    if (path === '/api/v2/estimatefee/2') return { result: '0.0066' };
    if (path === '/api/v2/sendtx/') return { result: 'ab'.repeat(32) };
    throw new Error(`unexpected ${path}`);
  });
}

describe('contracts-adapter PRL/BTC 路径', () => {
  it('PRL：适配器调用 Domain（真实构建/签名/广播）后映射 fee/netSent', async () => {
    const { pearl, pearlTo } = await wallets();
    const pearlRequest = pearlTransport();
    const contracts = {
      executePearlTransfer: (args) =>
        executePearlTransferOnChain({
          fromAddress: args.wallet.address,
          toAddress: args.toAddress,
          amountPrl: args.amountPrl,
          feeDeductMode: args.feeDeductMode,
          feePerKbPrl: args.feePerKbPrl,
          crypto: engine,
          request: pearlRequest,
          tweakedPrivateKeyHex: args.wallet.tweakedPrivateKeyHex
        })
    };
    const adapters = createLegacyContractsAdapters(contracts);
    const res = await adapters.prl.sendTransfer({
      asset: { blockchain: 'prl', symbol: 'PRL' },
      wallet: { address: pearl.address, tweakedPrivateKeyHex: pearl.tweakedPrivateKeyHex },
      toAddress: pearlTo.address,
      exactAmt: 5,
      gasBuf: 0,
      gasMeta: {}
    });

    expect(res).toEqual({ txHash: 'ab'.repeat(32), tag: 'PRL', fee: expect.closeTo(0.0010296, 10), netSent: 5 });
    const broadcast = pearlRequest.mock.calls.find((c) => c[0] === '/api/v2/sendtx/');
    expect(broadcast[1].body).toMatch(/^020000000001/);
  });

  it('BTC：适配器走 Domain 并返回 BTC tag/explorer 语义的 fee/netSent', async () => {
    const { btc, btcTo } = await wallets();
    const btcRequest = vi.fn(async (path) => {
      if (path.startsWith('/address/') && path.endsWith('/utxo')) {
        return [{ txid: 'aa'.repeat(32), vout: 0, value: '100000', status: { confirmed: true } }];
      }
      throw new Error(`unexpected ${path}`);
    });
    const broadcast = vi.fn(async () => 'cc'.repeat(32));
    const contracts = {
      executeBitcoinTransfer: (args) =>
        executeBitcoinTransferOnChain({
          fromAddress: args.wallet.btcAddress,
          toAddress: args.toAddress,
          amountBtc: args.amountBtc,
          feeDeductMode: args.feeDeductMode,
          feeRateSatVb: args.feeRateSatVb,
          crypto: engine,
          request: btcRequest,
          fetchFeeRate: async () => 1,
          broadcast,
          tweakedPrivateKeyHex: args.wallet.btcTweakedPrivateKeyHex
        })
    };
    const adapters = createLegacyContractsAdapters(contracts);
    const res = await adapters.btc.sendTransfer({
      asset: { blockchain: 'btc', symbol: 'BTC' },
      wallet: { btcAddress: btc.address, btcTweakedPrivateKeyHex: btc.tweakedPrivateKeyHex },
      toAddress: btcTo.address,
      exactAmt: 0.0005,
      gasBuf: 0,
      gasMeta: {}
    });

    expect(res).toEqual({ txHash: 'cc'.repeat(32), tag: 'BTC', fee: expect.closeTo(0.00000156, 12), netSent: 0.0005 });
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('缺少 executePearlTransfer / executeBitcoinTransfer 时显式抛 CHAIN_ADAPTER_CONTRACT_MISSING', async () => {
    const adapters = createLegacyContractsAdapters({});
    await expect(
      adapters.prl.sendTransfer({ wallet: {}, toAddress: 'prl1p', exactAmt: 1, gasBuf: 0, gasMeta: {} })
    ).rejects.toMatchObject({ code: 'CHAIN_ADAPTER_CONTRACT_MISSING' });
    await expect(
      adapters.btc.sendTransfer({ wallet: {}, toAddress: 'bc1p', exactAmt: 0.1, gasBuf: 0, gasMeta: {} })
    ).rejects.toMatchObject({ code: 'CHAIN_ADAPTER_CONTRACT_MISSING' });
  });
});
