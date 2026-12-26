// Chains 层 · Multicall3 与 ABI 字读取（纯函数，不触网、不依赖 UI/Domain）。
// 旧分片（070-evm / 135-near-storage-misc）通过薄 delegate 复用唯一实现。
import { MULTICALL3_ADDRESS } from '../../shared/assets.ts';
export { MULTICALL3_ADDRESS };
/** aggregate3((address,bool,bytes)[]) 选择器（与 Multicall3 主网部署一致）。 */
export const MULTICALL3_AGGREGATE3_SELECTOR = '82ad56cb';
/** balanceOf(address) / getEthBalance(address) 选择器。 */
export const ERC20_BALANCE_OF_SELECTOR = '0x70a08231';
export const ERC20_ALLOWANCE_SELECTOR = '0xdd62ed3e';
export const MULTICALL3_GET_ETH_BALANCE_SELECTOR = '0x4d2301cc';

/** 单条 aggregate3 子调用。 */
export interface Multicall3Call {
  target?: string;
  allowFailure?: boolean;
  callData?: string;
}

/** aggregate3 解码结果条目。 */
export interface Multicall3DecodedItem {
  success: boolean;
  returnData: string;
}

const WORD_HEX_LEN = 64;

function cleanHex(value: unknown): string {
  return String(value === undefined || value === null ? '' : value).replace(/^0x/i, '');
}

/** 读取第 wordIndex 个 ABI 字（uint256）为十进制字符串；越界返回 '0'（与旧行为一致）。 */
export function sliceUint256Word(hexResult: unknown, wordIndex = 0): string {
  const clean = cleanHex(hexResult);
  const start = wordIndex * WORD_HEX_LEN;
  if (clean.length < start + WORD_HEX_LEN) return '0';
  return BigInt('0x' + clean.slice(start, start + WORD_HEX_LEN)).toString();
}

/** 地址左填充到 32 字节参数位（去掉 0x，小写）。 */
export function padEvmAddressWord(address: unknown): string {
  return cleanHex(String(address || '').trim().toLowerCase()).padStart(WORD_HEX_LEN, '0');
}

/** ERC-20 balanceOf(owner) calldata。 */
export function buildErc20BalanceOfCallData(owner: unknown): string {
  return ERC20_BALANCE_OF_SELECTOR + padEvmAddressWord(owner);
}

/** Multicall3.getEthBalance(owner) calldata。 */
export function buildMulticallEthBalanceCallData(owner: unknown): string {
  return MULTICALL3_GET_ETH_BALANCE_SELECTOR + padEvmAddressWord(owner);
}

/** ERC-20 allowance(owner, spender) calldata。 */
export function buildErc20AllowanceCallData(owner: unknown, spender: unknown): string {
  return ERC20_ALLOWANCE_SELECTOR + padEvmAddressWord(owner) + padEvmAddressWord(spender);
}

/**
 * 解码 ABI 字符串：兼容 `string`（offset + length + utf8）与早期 `bytes32` 两种符号写法。
 * 无法识别返回 null（不猜测代币名）。
 */
export function decodeEvmAbiString(hexResult: unknown): string | null {
  const clean = cleanHex(hexResult);
  if (!clean) return null;
  const toUtf8 = (bytesHex: string): string | null => {
    try {
      const bytes = new Uint8Array(bytesHex.length / 2);
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(bytesHex.slice(i * 2, i * 2 + 2), 16);
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\u0000+$/g, '');
    } catch (_) {
      return null;
    }
  };
  if (clean.length >= 128) {
    const offset = Number(BigInt('0x' + clean.slice(0, WORD_HEX_LEN))) * 2;
    if (Number.isFinite(offset) && offset + WORD_HEX_LEN <= clean.length) {
      const length = Number(BigInt('0x' + clean.slice(offset, offset + WORD_HEX_LEN)));
      const start = offset + WORD_HEX_LEN;
      if (Number.isFinite(length) && length >= 0 && start + length * 2 <= clean.length) {
        const decoded = toUtf8(clean.slice(start, start + length * 2));
        if (decoded !== null) return decoded;
      }
    }
  }
  // 早期代币把 symbol 声明成 bytes32：整字解码后去掉尾部补零。
  return toUtf8(clean.slice(0, WORD_HEX_LEN).replace(/(00)+$/, ''));
}

/**
 * 编码 Multicall3.aggregate3((address target, bool allowFailure, bytes callData)[])。
 * 头部 = 数组偏移(0x20) + 长度；随后是每个元素的相对偏移，再是元素体：
 * target(32) | allowFailure(32) | callData 相对偏移(0x60) | 字节长度(32) | 右侧补零数据。
 */
export function encodeMulticall3Aggregate3(calls: unknown = []): string {
  const list = (Array.isArray(calls) ? calls : []) as Multicall3Call[];
  const headWords = [
    (32).toString(16).padStart(WORD_HEX_LEN, '0'),
    list.length.toString(16).padStart(WORD_HEX_LEN, '0')
  ];
  let elemOffset = list.length * 32;
  const offsetWords: string[] = [];
  const bodyChunks: string[] = [];

  for (const call of list) {
    offsetWords.push(elemOffset.toString(16).padStart(WORD_HEX_LEN, '0'));
    const targetHex = cleanHex(String((call && call.target) || '').toLowerCase()).padStart(WORD_HEX_LEN, '0');
    const allowHex = (call && call.allowFailure ? 1 : 0).toString(16).padStart(WORD_HEX_LEN, '0');
    const dataRelOff = (96).toString(16).padStart(WORD_HEX_LEN, '0');
    const dataClean = cleanHex(String((call && call.callData) || '').toLowerCase());
    const dataByteLen = Math.floor(dataClean.length / 2);
    const dataLenHex = dataByteLen.toString(16).padStart(WORD_HEX_LEN, '0');
    const paddedLen = Math.ceil(dataClean.length / WORD_HEX_LEN) * WORD_HEX_LEN;
    const chunk = targetHex + allowHex + dataRelOff + dataLenHex + dataClean.padEnd(paddedLen, '0');
    bodyChunks.push(chunk);
    elemOffset += chunk.length / 2;
  }

  return '0x' + MULTICALL3_AGGREGATE3_SELECTOR + headWords.join('') + offsetWords.join('') + bodyChunks.join('');
}

/**
 * 解码 aggregate3 返回值 → [{ success, returnData }]；结构不合法返回 null（调用方据此降级）。
 * 与旧行为一致：success 只有在「调用成功且返回数据非空」时才算 true。
 */
export function decodeMulticall3Aggregate3Result(hexResult: unknown): Multicall3DecodedItem[] | null {
  const clean = cleanHex(hexResult);
  if (clean.length < 128) return null;
  const readWord = (byteOff: number): bigint => {
    const start = byteOff * 2;
    if (start + WORD_HEX_LEN > clean.length) return 0n;
    return BigInt('0x' + clean.slice(start, start + WORD_HEX_LEN));
  };
  const arrOffset = Number(readWord(0));
  const count = Number(readWord(arrOffset));
  if (!Number.isFinite(count) || count < 0 || count > 2000) return null;
  const elemsBase = arrOffset + 32;
  const out: Multicall3DecodedItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const rel = Number(readWord(elemsBase + i * 32));
    const elemPos = elemsBase + rel;
    const success = readWord(elemPos) !== 0n;
    const dataRel = Number(readWord(elemPos + 32));
    const dataPos = elemPos + dataRel;
    const dataByteLen = Number(readWord(dataPos));
    const hexStart = (dataPos + 32) * 2;
    const hexEnd = hexStart + dataByteLen * 2;
    const returnData = hexEnd <= clean.length ? '0x' + clean.slice(hexStart, hexEnd) : '0x';
    out.push({ success: Boolean(success && dataByteLen > 0), returnData });
  }
  return out;
}

/** 按固定上限切分调用列表（避免单次 eth_call 体积过大被节点拒绝）。 */
export function chunkEvmCalls<T>(calls: unknown = [], chunkSize = 100): T[][] {
  const list = (Array.isArray(calls) ? calls : []) as T[];
  const size = Number(chunkSize) > 0 ? Math.floor(Number(chunkSize)) : list.length || 1;
  const out: T[][] = [];
  for (let off = 0; off < list.length; off += size) out.push(list.slice(off, off + size));
  return out;
}
