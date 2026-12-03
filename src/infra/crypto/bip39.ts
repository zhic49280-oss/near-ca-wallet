// Infra 层 · BIP-39：词库装载、助记词生成/校验、PBKDF2-HMAC-SHA512 种子派生。
// 依赖规则：只依赖 ./hash.ts / ./bytes.mjs / ./env.mjs；不触网、不依赖上层。
// 实现与迁移前逐字一致（含 250 词兜底与 2048 词全量词库自动装载），只是从旧分片搬到 Infra。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 助记词入参用 MnemonicInput（字符串 / 词数组 / 空值），与 normalizeMnemonicInput 的运行期容忍范围一致。
// - 校验结果是判别联合：valid:true 才有 words/checksumValid，失败分支按旧结构带 error 与可选字段。
// - 种子一律 Uint8Array(64)，同步 / 异步两条路径保持原有签名区分。

import { nodeRequire, nodeCrypto as rawNodeCrypto, nodeDirname } from './env.mjs';
import { sha256Bytes, cryptoHmacSha512Sync } from './hash.ts';
import { getRandomBytes } from './bytes.mjs';
import { msg } from './i18n.mjs';

/** 助记词输入：字符串（可含分隔符）、词数组，或空值。 */
export type MnemonicInput = string | readonly string[] | null | undefined;

/** 无效单词定位（index 从 1 开始）。 */
export interface InvalidMnemonicWord {
  index: number;
  word: string;
}

/** 助记词校验结果（失败分支的可选字段与迁移前返回结构逐字对应）。 */
export type MnemonicValidation =
  | { valid: true; words: string[]; checksumValid: true }
  | {
      valid: false;
      error: string;
      invalidWords?: InvalidMnemonicWord[];
      words?: string[];
      checksumValid?: false;
    };

/** Node 内置模块的最小端口（浏览器里 nodeRequire 返回 null，这些端口全部不可用）。 */
interface NodeFsLike {
  existsSync(filePath: string): boolean;
  readFileSync(filePath: string, encoding: string): string;
}
interface NodePathLike {
  resolve(...parts: string[]): string;
}
interface NodeVmLike {
  createContext(sandbox: object): object;
  runInContext(code: string, context: object): unknown;
}
interface NodeCryptoPbkdf2Port {
  pbkdf2Sync?(password: string, salt: string, iterations: number, keylen: number, digest: string): Uint8Array;
}

interface WordlistHost {
  BIP39_WORDLIST?: string[];
}

const nodeCrypto = rawNodeCrypto as unknown as NodeCryptoPbkdf2Port | null;

/** WebCrypto 边界：只收窄类型，不复制字节（视图语义由 WebCrypto 原生处理）。 */
const asBufferSource = (bytes: Uint8Array): BufferSource => bytes as unknown as BufferSource;

// 兜底 250 词子集（仅当 2048 词全量词库未加载时使用）
const BIP39_WORDS_FALLBACK = [
  'abandon', 'ability', 'able', 'about', 'above', 'absent', 'absorb', 'abstract', 'absurd', 'abuse',
  'access', 'accident', 'account', 'accuse', 'achieve', 'acid', 'acoustic', 'acquire', 'across', 'act',
  'action', 'actor', 'actress', 'actual', 'adapt', 'add', 'addict', 'address', 'adjust', 'admit',
  'adult', 'advance', 'advice', 'aerobic', 'affair', 'afford', 'afraid', 'again', 'age', 'agent',
  'agree', 'ahead', 'aim', 'air', 'airport', 'aisle', 'alarm', 'album', 'alcohol', 'alert',
  'alien', 'all', 'alley', 'allow', 'almost', 'alone', 'alpha', 'already', 'also', 'alter',
  'always', 'amateur', 'amazing', 'among', 'amount', 'amused', 'analyst', 'anchor', 'ancient', 'anger',
  'angle', 'angry', 'animal', 'ankle', 'announce', 'annual', 'another', 'answer', 'antenna', 'antique',
  'anxiety', 'any', 'apart', 'apology', 'appear', 'apple', 'approve', 'april', 'arch', 'arctic',
  'area', 'arena', 'argue', 'arm', 'armed', 'armor', 'army', 'around', 'arrange', 'arrest',
  'arrive', 'arrow', 'art', 'artefact', 'artist', 'artwork', 'ask', 'aspect', 'assault', 'asset',
  'assist', 'assume', 'asthma', 'athlete', 'atom', 'attack', 'attend', 'attitude', 'attract', 'auction',
  'audit', 'august', 'aunt', 'author', 'auto', 'autumn', 'average', 'avocado', 'avoid', 'awake',
  'aware', 'away', 'awesome', 'awful', 'awkward', 'axis', 'baby', 'bachelor', 'bacon', 'badge',
  'bag', 'balance', 'balcony', 'ball', 'bamboo', 'banana', 'banner', 'bar', 'barely', 'bargain',
  'barrel', 'base', 'basic', 'basket', 'battle', 'beach', 'bean', 'beauty', 'because', 'become',
  'beef', 'before', 'begin', 'behave', 'behind', 'believe', 'below', 'belt', 'bench', 'benefit',
  'best', 'betray', 'better', 'between', 'beyond', 'bicycle', 'bid', 'bike', 'bind', 'biology',
  'bird', 'birth', 'bitter', 'black', 'blade', 'blame', 'blanket', 'blast', 'bleak', 'bless',
  'blind', 'blood', 'blossom', 'blouse', 'blue', 'blur', 'blush', 'board', 'boat', 'body',
  'boil', 'bomb', 'bone', 'bonus', 'book', 'boost', 'border', 'boring', 'borrow', 'boss',
  'bottom', 'bounce', 'box', 'boy', 'bracket', 'brain', 'brand', 'brass', 'brave', 'bread',
  'breeze', 'brick', 'bridge', 'brief', 'bright', 'bring', 'brisk', 'broccoli', 'broken', 'bronze',
  'broom', 'brother', 'brown', 'brush', 'bubble', 'buddy', 'budget', 'buffalo', 'build', 'bulb',
  'bulk', 'bullet', 'bundle', 'bunker', 'burden', 'burger', 'burst', 'bus', 'business', 'busy'
];

let _loadedNodeWordlist: string[] | null = null;
let _cachedWordlistRef: string[] | null = null;
let _cachedWordSet: Set<string> = new Set();
let _cachedWordIndexMap: Map<string, number> = new Map();

/** 从仓库根部读取 2048 词全量词库（Node/CommonJS 环境；浏览器由 bip39-wordlist.js 预先挂到 window）。 */
function loadNodeWordlist(): string[] | null {
  const fs = nodeRequire('fs') as NodeFsLike | null;
  const path = nodeRequire('path') as NodePathLike | null;
  const vm = nodeRequire('vm') as NodeVmLike | null;
  if (!fs || !path || !vm) return null;
  const dir = nodeDirname();
  if (!dir) return null;
  const candidates = [
    path.resolve(dir, '../bip39-wordlist.js'),
    path.resolve(dir, 'bip39-wordlist.js'),
    path.resolve(dir, '../../bip39-wordlist.js')
  ];
  for (const wlPath of candidates) {
    try {
      if (!fs.existsSync(wlPath)) continue;
      const code = fs.readFileSync(wlPath, 'utf8');
      const sandbox: { window: { BIP39_WORDLIST?: string[] } } = { window: {} };
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox);
      if (Array.isArray(sandbox.window.BIP39_WORDLIST) && sandbox.window.BIP39_WORDLIST.length >= 2048) {
        return sandbox.window.BIP39_WORDLIST;
      }
    } catch (_) {}
  }
  return null;
}

export function getBip39Wordlist(): string[] {
  const winObj = typeof window !== 'undefined' ? (window as unknown as WordlistHost) : null;
  const gObj = typeof globalThis !== 'undefined' ? (globalThis as unknown as WordlistHost) : null;
  if (winObj && Array.isArray(winObj.BIP39_WORDLIST) && winObj.BIP39_WORDLIST.length >= 2048) {
    return winObj.BIP39_WORDLIST;
  }
  if (gObj && Array.isArray(gObj.BIP39_WORDLIST) && gObj.BIP39_WORDLIST.length >= 2048) {
    return gObj.BIP39_WORDLIST;
  }
  if (_loadedNodeWordlist && _loadedNodeWordlist.length >= 2048) {
    return _loadedNodeWordlist;
  }
  const loaded = loadNodeWordlist();
  if (loaded) {
    _loadedNodeWordlist = loaded;
    if (gObj && !gObj.BIP39_WORDLIST) gObj.BIP39_WORDLIST = loaded;
    return loaded;
  }
  return BIP39_WORDS_FALLBACK;
}

interface WordCaches {
  list: string[];
  wordSet: Set<string>;
  indexMap: Map<string, number>;
}

function ensureWordCaches(): WordCaches {
  const list = getBip39Wordlist();
  if (_cachedWordlistRef !== list) {
    _cachedWordlistRef = list;
    _cachedWordSet = new Set(list.map((w) => w.toLowerCase().trim()));
    _cachedWordIndexMap = new Map();
    for (let i = 0; i < list.length; i++) {
      _cachedWordIndexMap.set(list[i].toLowerCase().trim(), i);
    }
  }
  return { list, wordSet: _cachedWordSet, indexMap: _cachedWordIndexMap };
}

export function getBip39WordSet(): Set<string> {
  return ensureWordCaches().wordSet;
}

function verifyBip39Checksum(words: string[]): boolean {
  const { list, indexMap } = ensureWordCaches();
  if (list.length !== 2048 || ![12, 15, 18, 21, 24].includes(words.length)) {
    return false;
  }
  const totalBits = words.length * 11;
  const csBits = totalBits / 33;
  const entBits = totalBits - csBits;
  const entBytesLen = entBits / 8;

  let bitAcc = 0;
  let bitCount = 0;
  const entBytes = new Uint8Array(entBytesLen);
  let byteIdx = 0;
  let checksumExtracted = 0;

  for (let i = 0; i < words.length; i++) {
    const idx = indexMap.get(words[i]);
    if (idx === undefined) return false;
    for (let b = 10; b >= 0; b--) {
      const bit = (idx >> b) & 1;
      if (byteIdx < entBytesLen) {
        bitAcc = (bitAcc << 1) | bit;
        bitCount++;
        if (bitCount === 8) {
          entBytes[byteIdx++] = bitAcc;
          bitAcc = 0;
          bitCount = 0;
        }
      } else {
        checksumExtracted = (checksumExtracted << 1) | bit;
      }
    }
  }
  const hash = sha256Bytes(entBytes);
  const expectedCs = hash[0] >> (8 - csBits);
  return checksumExtracted === expectedCs;
}

export function generateMnemonic(length: number | string = 12): string[] {
  const wordlist = getBip39Wordlist();
  if (wordlist.length !== 2048) {
    throw new Error(msg('助记词词库未加载，无法安全生成助记词', 'Full recovery wordlist unavailable'));
  }
  const len = Number(length) || 12;
  if (![12, 15, 18, 21, 24].includes(len)) {
    throw new Error(msg('助记词长度必须为 12 / 15 / 18 / 21 / 24 词', 'Mnemonic length must be 12, 15, 18, 21, or 24 words'));
  }
  const entBits = (len * 11 * 32) / 33;
  const entBytesLen = entBits / 8;
  const csBits = entBits / 32;
  const entropy = getRandomBytes(entBytesLen);
  const hash = sha256Bytes(entropy);
  const csVal = hash[0] >> (8 - csBits);

  const bits: number[] = [];
  for (let i = 0; i < entropy.length; i++) {
    for (let b = 7; b >= 0; b--) bits.push((entropy[i] >> b) & 1);
  }
  for (let b = csBits - 1; b >= 0; b--) {
    bits.push((csVal >> b) & 1);
  }

  const words: string[] = [];
  for (let i = 0; i < len; i++) {
    let idx = 0;
    for (let b = 0; b < 11; b++) {
      idx = (idx << 1) | bits[i * 11 + b];
    }
    words.push(wordlist[idx]);
  }
  return words;
}

export function validateMnemonic(phrase: MnemonicInput): MnemonicValidation {
  if (!phrase) {
    return {
      valid: false,
      error: msg('助记词不能为空', 'Mnemonic phrase cannot be empty'),
      invalidWords: []
    };
  }

  let words: string[] = [];
  if (Array.isArray(phrase)) {
    words = phrase.map((w) => String(w || '').trim()).filter(Boolean);
  } else if (typeof phrase === 'string') {
    const cleaned = phrase.replace(/[,，.。;；\n\r\t]/g, ' ').trim();
    if (!cleaned) {
      return {
        valid: false,
        error: msg('助记词不能为空', 'Mnemonic phrase cannot be empty'),
        invalidWords: []
      };
    }
    words = cleaned.split(/\s+/).filter(Boolean);
  } else {
    return {
      valid: false,
      error: msg('助记词格式错误', 'Mnemonic phrase must be a string'),
      invalidWords: []
    };
  }

  if (![12, 15, 18, 21, 24].includes(words.length)) {
    return {
      valid: false,
      error: msg(
        `助记词数量不正确：检测到 ${words.length} 个单词，应为 12 / 15 / 18 / 21 / 24 个英文单词`,
        `Invalid word count: expected 12, 15, 18, 21, or 24 words, got ${words.length}`
      ),
      invalidWords: []
    };
  }

  const wordSet = getBip39WordSet();
  const invalidWords: InvalidMnemonicWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const raw = words[i];
    const lower = raw.normalize('NFKD').toLowerCase();
    if (!/^[a-z]+$/.test(lower) || !wordSet.has(lower)) {
      invalidWords.push({ index: i + 1, word: raw });
    }
  }

  if (invalidWords.length > 0) {
    const invalidDetails = invalidWords.map((x) => `#${x.index} "${x.word}"`).join(', ');
    return {
      valid: false,
      error: msg(
        `助记词包含无效单词：${invalidDetails}，请核对拼写`,
        `Invalid recovery words found: ${invalidDetails}`
      ),
      invalidWords
    };
  }

  const normalized = words.map((w) => w.normalize('NFKD').toLowerCase());
  const checksumValid = verifyBip39Checksum(normalized);
  if (!checksumValid) {
    return {
      valid: false,
      error: msg('助记词校验未通过，请检查单词拼写或顺序', 'Invalid recovery phrase; check word spelling or order'),
      words: normalized,
      checksumValid: false
    };
  }
  return {
    valid: true,
    words: normalized,
    checksumValid: true
  };
}

// ======================== PBKDF2-HMAC-SHA512（BIP-39 种子） ========================

export function normalizeMnemonicInput(mnemonic: MnemonicInput): string {
  return (Array.isArray(mnemonic) ? mnemonic.join(' ') : String(mnemonic || ''))
    .replace(/[,，.。;；\s]+/g, ' ')
    .trim()
    .normalize('NFKD')
    .toLowerCase();
}

const _pbkdf2Cache = new Map<string, Uint8Array>();

export function clearPbkdf2Cache(): void {
  _pbkdf2Cache.clear();
}

function pbkdf2CacheGet(cacheKey: string): Uint8Array | null {
  return _pbkdf2Cache.has(cacheKey) ? new Uint8Array(_pbkdf2Cache.get(cacheKey) as Uint8Array) : null;
}

function pbkdf2CacheSet(cacheKey: string, out: Uint8Array): void {
  if (_pbkdf2Cache.size >= 64) _pbkdf2Cache.clear();
  _pbkdf2Cache.set(cacheKey, out);
}

export function cryptoPbkdf2Sync(mnemonic: MnemonicInput, passphrase: string = ''): Uint8Array {
  const passStr = normalizeMnemonicInput(mnemonic);
  const saltSuffix = String(passphrase || '').normalize('NFKD');
  const cacheKey = `${passStr}\u0000${saltSuffix}`;
  const cached = pbkdf2CacheGet(cacheKey);
  if (cached) return cached;
  const saltStr = 'mnemonic' + saltSuffix;
  let out: Uint8Array;
  if (nodeCrypto && nodeCrypto.pbkdf2Sync) {
    out = new Uint8Array(nodeCrypto.pbkdf2Sync(passStr, saltStr, 2048, 64, 'sha512'));
  } else {
    const enc = new TextEncoder();
    const passBytes = enc.encode(passStr);
    const saltBytes = enc.encode(saltStr);
    const block1 = new Uint8Array(saltBytes.length + 4);
    block1.set(saltBytes);
    block1[saltBytes.length + 3] = 1;

    let U = cryptoHmacSha512Sync(passBytes, block1);
    const T = new Uint8Array(U);
    for (let iter = 1; iter < 2048; iter++) {
      U = cryptoHmacSha512Sync(passBytes, U);
      for (let j = 0; j < 64; j++) T[j] ^= U[j];
    }
    out = T;
  }
  pbkdf2CacheSet(cacheKey, out);
  return new Uint8Array(out);
}

export async function cryptoPbkdf2Async(mnemonic: MnemonicInput, passphrase: string = ''): Promise<Uint8Array> {
  const passStr = normalizeMnemonicInput(mnemonic);
  const saltSuffix = String(passphrase || '').normalize('NFKD');
  const cacheKey = `${passStr}\u0000${saltSuffix}`;
  const cached = pbkdf2CacheGet(cacheKey);
  if (cached) return cached;
  const saltStr = 'mnemonic' + saltSuffix;
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    try {
      const enc = new TextEncoder();
      const pass = enc.encode(passStr);
      const salt = enc.encode(saltStr);
      const key = await globalThis.crypto.subtle.importKey('raw', asBufferSource(pass), 'PBKDF2', false, ['deriveBits']);
      const bits = await globalThis.crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-512', salt: asBufferSource(salt), iterations: 2048 },
        key,
        512
      );
      const out = new Uint8Array(bits);
      pbkdf2CacheSet(cacheKey, out);
      return new Uint8Array(out);
    } catch (_) {}
  }
  return cryptoPbkdf2Sync(mnemonic, passphrase);
}
