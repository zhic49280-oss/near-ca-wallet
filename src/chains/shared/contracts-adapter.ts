// Chains 层 · 过渡适配器：把现有 NearCAContracts API 包成 ChainAdapter。
// 依赖规则：不得依赖 UI / Domain；contracts 由调用方注入，不 import 旧全局。

import { assertChainAdapter, ChainAdapterError } from '../base/chain-adapter.ts';

const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
export const EVM_CHAIN_KEYS = Object.freeze(['eth', 'base', 'arb', 'op', 'pol', 'bsc', 'hype', 'hood', 'avax', 'arc']);

/** 资产视图（沿用旧层字段名；未知字段一律按 unknown 兜底，不做默认值填充）。 */
export interface ChainAdapterAsset {
  blockchain?: unknown;
  kind?: string | null;
  symbol?: string | null;
  contractAddress?: string | null;
  decimals?: number | null;
}

/** gas 元数据（原生转账透传；缺失即 null，绝不伪造报价）。 */
export interface ChainAdapterGasMeta {
  gasPriceWei?: unknown;
  gasLimit?: unknown;
  feePerKbPrl?: unknown;
  feeRateSatVb?: unknown;
}

/** 适配器 sendTransfer 入参（asset 必填；各链取自己关心的字段，其余忽略）。 */
export interface ChainAdapterTransferArgs {
  asset: ChainAdapterAsset;
  wallet?: unknown;
  toAddress?: unknown;
  exactAmt?: unknown;
  avail?: unknown;
  isNativeGas?: boolean;
  gasBuf?: unknown;
  gasMeta?: ChainAdapterGasMeta | null;
}

/** sendTransfer 结果（txHash 缺失即视为失败；fee/netSent 由各链归一）。 */
export interface ChainAdapterTransferResult {
  txHash?: string | null;
  tag: string;
  fee: number | null;
  netSent: number | null;
}

export interface ChainAdapterLike {
  chain: string;
  sendTransfer: (args: ChainAdapterTransferArgs) => Promise<ChainAdapterTransferResult>;
}

/** 旧 contracts API 的函数面（txHash 之外字段按 unknown 透传）。 */
export type ChainContractsFn = (args: Record<string, unknown>) => Promise<{ txHash?: string | null; [key: string]: unknown }>;

/** Solana 转账处理器（Domain 侧能力，缺省时退回旧 contracts 路径）。 */
export type SolanaTransferHandler = (args: Record<string, unknown>) => Promise<{ txHash?: string } | null | undefined>;

/** 注入的 Solana 转账处理器。 */
export interface SolanaTransferHandlers {
  executeNativeTransfer?: SolanaTransferHandler;
  executeSplTransfer?: SolanaTransferHandler;
}

function lower(value: unknown): string {
  return String(value || '').toLowerCase();
}

function requireFn(contracts: Record<string, unknown> | null | undefined, name: string): ChainContractsFn {
  const fn = contracts && contracts[name];
  if (typeof fn !== 'function') {
    throw new ChainAdapterError('CHAIN_ADAPTER_CONTRACT_MISSING', `NearCAContracts.${name} is unavailable`);
  }
  return fn as ChainContractsFn;
}

function isWrappedSol(contractAddress: unknown): boolean {
  return String(contractAddress || '') === WRAPPED_SOL;
}

export function createLegacyContractsAdapters(
  contracts: Record<string, unknown>,
  options: { solana?: SolanaTransferHandlers | null } = {}
): { near: ChainAdapterLike; sol: ChainAdapterLike; evm: ChainAdapterLike; prl: ChainAdapterLike; btc: ChainAdapterLike } {
  const solana = options && options.solana ? options.solana : null;
  const near: ChainAdapterLike = {
    chain: 'near',
    async sendTransfer({ asset, wallet, toAddress, exactAmt, avail, gasBuf }: ChainAdapterTransferArgs): Promise<ChainAdapterTransferResult> {
      const bc = lower(asset && asset.blockchain);
      if (bc !== 'near') throw new ChainAdapterError('CHAIN_ADAPTER_MISMATCH', 'near adapter got non-near asset');
      if ((asset.kind !== 'nep141' && asset.symbol === 'NEAR') || !asset.contractAddress) {
        const res = await requireFn(contracts, 'signAndSendNearTransfer')({
          wallet,
          receiverId: lower(toAddress),
          amountNear: exactAmt,
          gasBuffer: gasBuf
        });
        return { txHash: res.txHash, tag: 'NEAR', fee: null, netSent: null };
      }
      const res = await requireFn(contracts, 'executeNearNep141Transfer')({
        wallet,
        tokenContract: asset.contractAddress,
        receiverId: lower(toAddress),
        amount: exactAmt,
        decimals: asset.decimals ?? 8,
        tokenSymbol: asset.symbol,
        tokenBalance: avail
      });
      return { txHash: res.txHash, tag: `${asset.symbol} (NEAR)`, fee: null, netSent: null };
    }
  };

  const sol: ChainAdapterLike = {
    chain: 'sol',
    async sendTransfer({ asset, wallet, toAddress, exactAmt, avail }: ChainAdapterTransferArgs): Promise<ChainAdapterTransferResult> {
      const isNative = !asset.contractAddress || isWrappedSol(asset.contractAddress);
      // 真实构建/签名/广播在 Chains + Domain；这里只负责选择原生/SPL 分支与结果归一化。
      const handler = solana && (isNative ? solana.executeNativeTransfer : solana.executeSplTransfer);
      if (typeof handler === 'function') {
        const res = isNative
          ? await handler({ wallet, toAddress, amountSol: exactAmt })
          : await handler({
              wallet,
              mintAddress: asset.contractAddress,
              toAddress,
              amount: exactAmt,
              decimals: asset.decimals ?? 6,
              tokenBalance: avail
            });
        if (!res || !res.txHash) {
          throw new ChainAdapterError('CHAIN_ADAPTER_TX_HASH_MISSING', 'Solana transfer returned no txHash');
        }
        return { txHash: res.txHash, tag: isNative ? 'SOL' : `${asset.symbol} (Solana)`, fee: null, netSent: null };
      }
      // 显式旧路径兜底：仅在 Domain 处理器不可用（缺 RPC 能力）时使用，行为由测试覆盖。
      if (isNative) {
        const res = await requireFn(contracts, 'executeSolanaNativeTransfer')({
          wallet, toAddress, amountSol: exactAmt
        });
        return { txHash: res.txHash, tag: 'SOL', fee: null, netSent: null };
      }
      const res = await requireFn(contracts, 'executeSolanaSplTransfer')({
        wallet,
        mintAddress: asset.contractAddress,
        toAddress,
        amount: exactAmt,
        decimals: asset.decimals ?? 6,
        tokenBalance: avail
      });
      return { txHash: res.txHash, tag: `${asset.symbol} (Solana)`, fee: null, netSent: null };
    }
  };

  const evm: ChainAdapterLike = {
    chain: 'evm',
    async sendTransfer({ asset, wallet, toAddress, exactAmt, avail, isNativeGas, gasBuf, gasMeta }: ChainAdapterTransferArgs): Promise<ChainAdapterTransferResult> {
      const bc = lower(asset && asset.blockchain);
      if (!EVM_CHAIN_KEYS.includes(bc)) throw new ChainAdapterError('CHAIN_ADAPTER_MISMATCH', 'evm adapter got non-evm asset');
      const res = await requireFn(contracts, 'executeEvmTransfer')({
        wallet,
        chainKey: bc,
        toAddress,
        amount: exactAmt,
        tokenContract: asset.contractAddress,
        decimals: asset.decimals ?? 18,
        tokenBalance: avail,
        gasBuffer: isNativeGas ? gasBuf : null,
        gasPriceWei: isNativeGas ? ((gasMeta && gasMeta.gasPriceWei) ?? null) : null,
        gasLimit: isNativeGas ? ((gasMeta && gasMeta.gasLimit) ?? null) : null
      });
      return { txHash: res.txHash, tag: 'EVM', fee: null, netSent: null };
    }
  };

  const prl: ChainAdapterLike = {
    chain: 'prl',
    async sendTransfer({ wallet, toAddress, exactAmt, gasBuf, gasMeta }: ChainAdapterTransferArgs): Promise<ChainAdapterTransferResult> {
      const res = await requireFn(contracts, 'executePearlTransfer')({
        wallet,
        toAddress,
        amountPrl: exactAmt,
        feeDeductMode: 'extra',
        feePerKbPrl: (gasMeta && gasMeta.feePerKbPrl) ?? null,
        gasBuffer: gasBuf
      });
      return {
        txHash: res.txHash,
        tag: 'PRL',
        fee: Number(res.feePrl) || 0,
        netSent: Number(res.amountPrl || res.sentPrl) || null
      };
    }
  };

  const btc: ChainAdapterLike = {
    chain: 'btc',
    async sendTransfer({ wallet, toAddress, exactAmt, gasBuf, gasMeta }: ChainAdapterTransferArgs): Promise<ChainAdapterTransferResult> {
      const res = await requireFn(contracts, 'executeBitcoinTransfer')({
        wallet,
        toAddress,
        amountBtc: exactAmt,
        feeDeductMode: 'extra',
        feeRateSatVb: (gasMeta && gasMeta.feeRateSatVb) ?? null,
        gasBuffer: gasBuf
      });
      return {
        txHash: res.txHash,
        tag: 'BTC',
        fee: Number(res.feeBtc) || 0,
        netSent: Number(res.amountBtc || res.sentBtc) || null
      };
    }
  };

  return {
    near: assertChainAdapter(near, 'near'),
    sol: assertChainAdapter(sol, 'sol'),
    evm: assertChainAdapter(evm, 'evm'),
    prl: assertChainAdapter(prl, 'prl'),
    btc: assertChainAdapter(btc, 'btc')
  };
}
