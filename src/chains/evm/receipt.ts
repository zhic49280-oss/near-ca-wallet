// Chains 层 · EVM 回执解析与 revert 原因解码、确认轮询与超时语义。
// 依赖规则：回执查询（getReceipt）、sleep/now 由调用方注入；本模块不含 i18n 文案，
// 只抛带 code 的确定性错误，旧分片负责把 code 映射成用户可读的中英文案。
import {
  EvmTransferError,
  isEvmReceiptSuccess,
  waitForEvmReceipt,
  type EvmReceiptLike
} from './transfer.ts';

/** Error(string) / Panic(uint256) 选择器。 */
export const EVM_ERROR_STRING_SELECTOR = '0x08c379a0';
export const EVM_PANIC_SELECTOR = '0x4e487b71';

/** Panic 码 → 语义（Solidity 0.8 内置断言）。 */
export const EVM_PANIC_REASONS: Readonly<Record<number, string>> = Object.freeze({
  0x01: 'assert(false)',
  0x11: 'arithmetic overflow/underflow',
  0x12: 'division by zero',
  0x21: 'invalid enum value',
  0x22: 'invalid storage byte array',
  0x31: 'pop on empty array',
  0x32: 'array index out of bounds',
  0x41: 'out of memory',
  0x51: 'call to uninitialized function'
});

/** 回执状态分类。 */
export type EvmReceiptState = 'pending' | 'success' | 'reverted' | 'unknown';

/** decodeEvmRevertData 的三种输出（无法识别返回 null）。 */
export type EvmRevertDecoded =
  | { kind: 'error'; selector: string; message: string }
  | { kind: 'panic'; selector: string; panicCode: number; message: string }
  | { kind: 'custom'; selector: string; message: string };

/** 'pending' | 'success' | 'reverted' | 'unknown'（无 status 字段但有块高视为 success）。 */
export function classifyEvmReceipt(receipt: unknown): EvmReceiptState {
  if (!receipt || typeof receipt !== 'object') return 'unknown';
  const r = receipt as EvmReceiptLike;
  const hasStatus = r.status !== undefined && r.status !== null;
  if (hasStatus) return isEvmReceiptSuccess(r) ? 'success' : 'reverted';
  if (r.blockNumber) return 'success';
  return 'pending';
}

function readUintWord(clean: string, wordIndex: number): bigint | null {
  const start = wordIndex * 64;
  if (clean.length < start + 64) return null;
  return BigInt('0x' + clean.slice(start, start + 64));
}

function decodeUtf8Hex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\u0000+$/g, '');
}

/**
 * 解码 revert 返回数据：
 * - `0x08c379a0` + offset + length + utf8 → { kind:'error', message }
 * - `0x4e487b71` + uint256 code      → { kind:'panic', panicCode, message }
 * - 其他（自定义 error）                → { kind:'custom', selector }
 * 无法识别返回 null（调用方保留原始错误，不编造原因）。
 */
export function decodeEvmRevertData(hexData: unknown): EvmRevertDecoded | null {
  const clean = String(hexData === undefined || hexData === null ? '' : hexData).replace(/^0x/i, '');
  if (clean.length < 8) return null;
  const selector = '0x' + clean.slice(0, 8).toLowerCase();
  const body = clean.slice(8);
  if (selector === EVM_ERROR_STRING_SELECTOR) {
    const offsetWords = readUintWord(body, 0);
    if (offsetWords === null) return null;
    const offset = Number(offsetWords);
    const start = offset * 2;
    const lengthWord = body.length >= start + 64 ? BigInt('0x' + body.slice(start, start + 64)) : null;
    if (lengthWord === null) return null;
    const length = Number(lengthWord);
    const dataStart = start + 64;
    if (!Number.isFinite(length) || dataStart + length * 2 > body.length) return null;
    return { kind: 'error', selector, message: decodeUtf8Hex(body.slice(dataStart, dataStart + length * 2)) };
  }
  if (selector === EVM_PANIC_SELECTOR) {
    const codeWord = readUintWord(body, 0);
    if (codeWord === null) return null;
    const panicCode = Number(codeWord);
    const known = EVM_PANIC_REASONS[panicCode];
    return {
      kind: 'panic',
      selector,
      panicCode,
      message: known ? `panic: ${known}` : `panic code 0x${panicCode.toString(16)}`
    };
  }
  return { kind: 'custom', selector, message: `custom error ${selector}` };
}

/** 任意抛出物的可读面（ethers / 原生 RPC 错误结构都覆盖）。 */
interface EvmThrowableLike {
  data?: unknown;
  revert?: { data?: unknown } | null;
  error?: { data?: unknown } | null;
  info?: { error?: { data?: unknown } | null } | null;
  cause?: { data?: unknown } | null;
  receipt?: { revertReason?: unknown } | null;
  reason?: unknown;
  code?: unknown;
}

/** 从任意抛出物里挖出 revert 数据并解码（ethers / 原生 RPC 错误结构都覆盖）。 */
export function extractEvmRevertReason(err: unknown): EvmRevertDecoded | null {
  if (!err) return null;
  const e = err as EvmThrowableLike;
  const candidates = [
    e.data,
    e.revert && e.revert.data,
    e.error && e.error.data,
    e.info && e.info.error && e.info.error.data,
    e.cause && e.cause.data,
    e.receipt && e.receipt.revertReason,
    typeof e.reason === 'string' && /^0x[0-9a-f]+$/i.test(e.reason) ? e.reason : null
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]+$/.test(raw)) continue;
    const decoded = decodeEvmRevertData(raw);
    if (decoded && decoded.message) return decoded;
  }
  return null;
}

/** 回执轮询端口。 */
export type EvmReceiptFetcher = (txHash: string) => Promise<EvmReceiptLike | null>;

export interface EvmReceiptWaitParams {
  getReceipt?: EvmReceiptFetcher | null;
  txHash?: string | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/**
 * 轮询回执直到出现 status / blockNumber；超时返回 null（由调用方决定提示），
 * revert 立即抛 EVM_TX_REVERTED（带 txHash 与解码后的 revert 原因）。
 */
export async function waitForEvmTxConfirmation({
  getReceipt,
  txHash,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep,
  now
}: EvmReceiptWaitParams = {}): Promise<EvmReceiptLike | null> {
  if (!txHash) return null;
  try {
    return await waitForEvmReceipt({ getReceipt, txHash, timeoutMs, pollMs, sleep, now });
  } catch (err) {
    if (err && (err as EvmThrowableLike).code === 'EVM_TX_REVERTED') {
      throw new EvmTransferError('EVM_TX_REVERTED', `On-chain transaction reverted (tx: ${txHash})`, {
        txHash,
        revertReason: extractEvmRevertReason(err) || null
      });
    }
    throw err;
  }
}

/** 确认或抛错（超时/无哈希/revert 都是确定性错误，不再重试节点）。 */
export async function confirmEvmTxOrThrow({
  getReceipt,
  txHash,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep,
  now
}: EvmReceiptWaitParams = {}): Promise<EvmReceiptLike> {
  if (!txHash) {
    throw new EvmTransferError('EVM_TX_HASH_MISSING', 'EVM transaction broadcast returned no txHash');
  }
  const receipt = await waitForEvmTxConfirmation({ getReceipt, txHash, timeoutMs, pollMs, sleep, now });
  if (!receipt) {
    throw new EvmTransferError(
      'EVM_RECEIPT_TIMEOUT',
      `On-chain transaction confirmation timed out; please check explorer (tx: ${txHash})`,
      { txHash }
    );
  }
  return receipt;
}

/** ethers 交易响应的可读面（hash + wait）。 */
export interface EvmTxResponseLike {
  hash?: string;
  wait?: (confirmations?: number) => Promise<EvmReceiptLike | null | undefined>;
}

/**
 * 授权等「ethers 交易响应」的落地确认：
 * txResponse.wait(1) 抛 CALL_EXCEPTION → 解码 revert 原因后抛 EVM_TX_REVERTED；
 * 其他失败退回节点池轮询；超时抛 EVM_RECEIPT_TIMEOUT。
 */
export async function settleEvmTxResponse({
  txResponse,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep,
  now
}: {
  txResponse?: EvmTxResponseLike | null;
  getReceipt?: EvmReceiptFetcher | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
} = {}): Promise<EvmReceiptLike> {
  const txHash = txResponse && txResponse.hash;
  if (!txHash) {
    throw new EvmTransferError('EVM_TX_HASH_MISSING', 'EVM transaction broadcast returned no txHash');
  }
  let receipt: EvmReceiptLike | null = null;
  if (typeof txResponse.wait === 'function') {
    receipt = await Promise.resolve()
      .then(() => (txResponse.wait as (confirmations?: number) => Promise<EvmReceiptLike | null | undefined>)(1))
      .catch((err: unknown) => {
        if (err && (err as EvmThrowableLike).code === 'CALL_EXCEPTION') {
          throw new EvmTransferError('EVM_TX_REVERTED', `Transaction reverted (tx: ${txHash})`, {
            txHash,
            revertReason: extractEvmRevertReason(err) || null
          });
        }
        return null;
      })
      .then((res) => res || null);
  }
  if (!receipt) receipt = await waitForEvmTxConfirmation({ getReceipt, txHash, timeoutMs, pollMs, sleep, now }).catch(() => null);
  if (!receipt) {
    throw new EvmTransferError('EVM_RECEIPT_TIMEOUT', `Transaction confirmation timed out (tx: ${txHash})`, { txHash });
  }
  const state = classifyEvmReceipt(receipt);
  if (state === 'reverted') {
    throw new EvmTransferError('EVM_TX_REVERTED', `Transaction reverted (tx: ${txHash})`, { txHash });
  }
  return receipt;
}
