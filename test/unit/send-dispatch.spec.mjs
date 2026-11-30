import { describe, expect, it } from 'vitest';
import { createLegacyContractsAdapters } from '../../src/chains/legacy/contracts-adapter.mjs';
import { assertChainAdapter } from '../../src/chains/base/chain-adapter.mjs';
import { dispatchSendOnChain, dispatchSendWithAdapters } from '../../src/domain/send/dispatch.mjs';

function fakeContracts(calls) {
  const record = (name) => async (args) => {
    calls.push({ name, args });
    return { txHash: `${name}_hash` };
  };
  return {
    signAndSendNearTransfer: record('nearNative'),
    executeNearNep141Transfer: record('nearNep141'),
    executeSolanaNativeTransfer: record('solNative'),
    executeSolanaSplTransfer: record('solSpl'),
    executeEvmTransfer: record('evm'),
    executePearlTransfer: async (args) => {
      calls.push({ name: 'prl', args });
      return { txHash: 'prl_hash', feePrl: 0.01, amountPrl: 9.99 };
    },
    executeBitcoinTransfer: async (args) => {
      calls.push({ name: 'btc', args });
      return { txHash: 'btc_hash', feeBtc: 0.0001, amountBtc: 0.5 };
    }
  };
}

describe('send chain adapters', () => {
  it('declares a minimal ChainAdapter contract and rejects invalid shapes', () => {
    const adapter = { chain: 'near', sendTransfer: async () => ({}) };
    expect(assertChainAdapter(adapter, 'near')).toBe(adapter);
    expect(() => assertChainAdapter(null)).toThrow('chain adapter is required');
    expect(() => assertChainAdapter({ chain: 'near' })).toThrow('must implement sendTransfer');
    expect(() => assertChainAdapter(adapter, 'evm')).toThrow('expected evm');
  });

  it('routes NEAR native and NEP-141 transfers with legacy-compatible args', async () => {
    const calls = [];
    const adapters = createLegacyContractsAdapters(fakeContracts(calls));

    expect(await adapters.near.sendTransfer({
      asset: { blockchain: 'near', symbol: 'NEAR', kind: 'native' },
      wallet: { id: 'w' }, toAddress: 'ALICE.NEAR', exactAmt: '1.5', gasBuf: 0.01
    })).toEqual({ txHash: 'nearNative_hash', tag: 'NEAR', fee: null, netSent: null });
    expect(calls[0].args.receiverId).toBe('alice.near');

    expect(await adapters.near.sendTransfer({
      asset: { blockchain: 'near', symbol: 'USDT', kind: 'nep141', contractAddress: 'usdt.near', decimals: 6 },
      wallet: { id: 'w' }, toAddress: 'bob.near', exactAmt: '2', avail: 10
    })).toEqual({ txHash: 'nearNep141_hash', tag: 'USDT (NEAR)', fee: null, netSent: null });
    expect(calls[1].args).toMatchObject({ tokenContract: 'usdt.near', receiverId: 'bob.near', decimals: 6, tokenBalance: 10 });
  });

  it('routes SOL native/SPL and EVM native/token transfers', async () => {
    const calls = [];
    const adapters = createLegacyContractsAdapters(fakeContracts(calls));

    expect(await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'SOL' }, wallet: { id: 'w' }, toAddress: 'SoDest', exactAmt: '1'
    }).then((r) => r.tag)).toBe('SOL');
    expect(await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'USDC', contractAddress: 'Mint', decimals: 6 },
      wallet: { id: 'w' }, toAddress: 'SoDest', exactAmt: '2', avail: 5
    }).then((r) => r.tag)).toBe('USDC (Solana)');
    expect(await adapters.evm.sendTransfer({
      asset: { blockchain: 'base', symbol: 'ETH', contractAddress: null, decimals: 18 },
      wallet: { id: 'w' }, toAddress: '0xabc', exactAmt: '1', avail: 2,
      isNativeGas: true, gasBuf: 0.001, gasMeta: { gasPriceWei: '123', gasLimit: 21000 }
    }).then((r) => r.tag)).toBe('EVM');
    expect(calls.find((c) => c.name === 'evm').args).toMatchObject({
      chainKey: 'base', gasBuffer: 0.001, gasPriceWei: '123', gasLimit: 21000
    });
  });

  it('routes PRL/BTC fee details through the normalized result', async () => {
    const calls = [];
    const adapters = createLegacyContractsAdapters(fakeContracts(calls));
    expect(await adapters.prl.sendTransfer({
      wallet: { id: 'w' }, toAddress: 'prl_dest', exactAmt: '10', gasBuf: 0.001, gasMeta: { feePerKbPrl: 0.0001 }
    })).toEqual({ txHash: 'prl_hash', tag: 'PRL', fee: 0.01, netSent: 9.99 });
    expect(await adapters.btc.sendTransfer({
      wallet: { id: 'w' }, toAddress: 'bc1dest', exactAmt: '0.5', gasBuf: 0.0001, gasMeta: { feeRateSatVb: 2 }
    })).toEqual({ txHash: 'btc_hash', tag: 'BTC', fee: 0.0001, netSent: 0.5 });
  });

  it('selects adapters by asset chain and returns null for unsupported chains', async () => {
    const calls = [];
    const adapters = createLegacyContractsAdapters(fakeContracts(calls));
    expect(await dispatchSendOnChain({
      contracts: fakeContracts(calls),
      asset: { blockchain: 'near', symbol: 'NEAR', kind: 'native' },
      wallet: { id: 'w' }, toAddress: 'alice.near', exactAmt: '1'
    }).then((r) => r.tag)).toBe('NEAR');
    expect(await dispatchSendOnChain({
      contracts: fakeContracts(calls),
      asset: { blockchain: 'doge', symbol: 'DOGE' },
      wallet: { id: 'w' }, toAddress: 'x', exactAmt: '1'
    })).toBeNull();
    expect(await dispatchSendOnChain({
      contracts: fakeContracts(calls),
      asset: { blockchain: 'base', symbol: 'ETH', decimals: 18 },
      wallet: { id: 'w' }, toAddress: '0xabc', exactAmt: '1', isNativeGas: true, gasBuf: 0.001
    }).then((r) => r.tag)).toBe('EVM');
  });
});
