// 真实行为测试：密码学层（src/infra/crypto/）公开标准向量对照 + API 表面等价。
// 向量来源：RFC 8032 §7.1、BIP-32 官方测试向量 1、BIP-39 官方测试向量 1、SLIP-0010 ed25519、
// Keccak-256 / SHA-2 / SHA3 NIST 已知答案、EIP-55 规范示例地址、NEAR v1.signer MPC 实际派生值。
// 断言全部基于真实函数返回值，不做「读源码找文字」。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const infra = require('../../src/app-bundle.js').infra;
const legacyEngine = require('../../src/app-bundle.js').crypto;
const crypto = infra.crypto;

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const utf8 = (s) => new TextEncoder().encode(s);
const fromHex = (s) => new Uint8Array(Buffer.from(s, 'hex'));

// 迁移前 `Object.keys(globalThis.NearCACrypto)` 的完整清单（60 项，顺序即历史顺序）。
const EXPECTED_SURFACE = [
  'getBip39Wordlist',
  'getBip39WordSet',
  'generateMnemonic',
  'validateMnemonic',
  'cryptoPbkdf2Async',
  'cryptoPbkdf2Sync',
  'cryptoHmacSha512Async',
  'cryptoHmacSha512Sync',
  'sha256Bytes',
  'sha256BytesAsync',
  'sha512Bytes',
  'sha512BytesAsync',
  'keccak256Bytes',
  'sha3_256Bytes',
  'base58Encode',
  'base58Decode',
  'base58CheckDecode',
  'encodeBech32m',
  'decodeBech32',
  'decodeBech32m',
  'validatePearlAddress',
  'eip55ChecksumAddress',
  'validateChainAddress',
  'detectAddressNetwork',
  'bytesToHex',
  'hexToBytes',
  'bytesToBase64',
  'base64ToBytes',
  'deriveNearFromSeedAsync',
  'deriveNearFromSeed',
  'deriveSolanaFromSeedAsync',
  'deriveEvmFromSeedAsync',
  'derivePearlFromSeedAsync',
  'derivePearlFromSeed',
  'deriveBitcoinFromSeedAsync',
  'deriveBitcoinFromSeed',
  'deriveCandidatePearlAddressesAsync',
  'deriveAllChainKeysAsync',
  'taggedHash',
  'signSchnorrBip340',
  'verifySchnorrBip340',
  'ed25519PublicKeyFromSeedAsync',
  'ed25519SignAsync',
  'ed25519VerifyAsync',
  'encodeBorshString',
  'encodeU32LE',
  'encodeU64LE',
  'encodeU128LE',
  'concatUint8Arrays',
  'signNep413IntentMessageAsync',
  'NEAR_MPC_MAINNET_ROOT_KEY',
  'NEAR_MPC_TESTNET_ROOT_KEY',
  'NEAR_MPC_MAINNET_ED25519_ROOT_KEY',
  'secpPointAdd',
  'secpPointMultiply',
  'deriveNearMpcEvmAddress',
  'deriveNearMpcSolanaAddress',
  'deriveNearMpcPearlAddress',
  'deriveNearMpcBitcoinAddress',
  'deriveNearMpcAllAddresses'
];

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BIP39_SEED_TREZOR =
  'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04';

describe('API 表面等价（NearCAInfra.crypto === 旧 NearCACrypto）', () => {
  it('键集合与迁移前完全一致（同名同序，60 个，一个不少）', () => {
    expect(Object.keys(crypto)).toEqual(EXPECTED_SURFACE);
  });

  it('每个键的类型与迁移前一致（函数/常量字符串）', () => {
    const expectedTypes = EXPECTED_SURFACE.map((k) =>
      k.startsWith('NEAR_MPC_') ? 'string' : 'function'
    );
    expect(EXPECTED_SURFACE.map((k) => typeof crypto[k])).toEqual(expectedTypes);
  });

  it('旧全局 NearCACrypto 就是 NearCAInfra.crypto（薄 shim 不再自带实现）', () => {
    expect(legacyEngine).toBe(crypto);
    expect(globalThis.NearCACrypto).toBe(crypto);
  });

  it('旧分片依赖的 __clearPbkdf2Cache 仍指向同一个缓存清理函数', () => {
    expect(typeof globalThis.__clearPbkdf2Cache).toBe('function');
    expect(globalThis.__clearPbkdf2Cache).toBe(infra.clearPbkdf2Cache);
  });
});

describe('哈希已知答案（NIST / 以太坊公开向量）', () => {
  it('keccak256("") 为以太坊空哈希', () => {
    expect(hex(crypto.keccak256Bytes(new Uint8Array()))).toBe(
      'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
    );
  });

  it('keccak256("abc") 与已知答案一致', () => {
    expect(hex(crypto.keccak256Bytes(utf8('abc')))).toBe(
      '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45'
    );
  });

  it('sha256("abc") 与 NIST 向量一致', () => {
    expect(hex(crypto.sha256Bytes(utf8('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('sha512("abc") 与 NIST 向量一致', () => {
    expect(hex(crypto.sha512Bytes(utf8('abc')))).toBe(
      'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'
    );
  });

  it('sha3-256("") 与 NIST 向量一致（与 keccak256 后缀不同，必须区分）', () => {
    expect(hex(crypto.sha3_256Bytes(new Uint8Array()))).toBe(
      'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a'
    );
  });

  it('异步路径与同步路径结果一致', async () => {
    const data = utf8('near chain abstraction');
    expect(hex(await crypto.sha256BytesAsync(data))).toBe(hex(crypto.sha256Bytes(data)));
    expect(hex(await crypto.sha512BytesAsync(data))).toBe(hex(crypto.sha512Bytes(data)));
  });
});

describe('EIP-55 校验和地址（规范示例）', () => {
  const vectors = [
    ['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'],
    ['0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'],
    ['0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'],
    ['0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb']
  ];
  it.each(vectors)('%s → %s', (lower, checksummed) => {
    expect(crypto.eip55ChecksumAddress(lower)).toBe(checksummed);
  });

  it('大小写混用且校验和不匹配的地址必须被拒绝', () => {
    const bad = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
    expect(crypto.validateChainAddress('evm', bad).valid).toBe(false);
    expect(crypto.validateChainAddress('evm', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed').valid).toBe(true);
  });
});

describe('BIP-39 官方向量（助记词 → seed）', () => {
  const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

  it('官方测试助记词通过词库 + 校验和验证', () => {
    const res = crypto.validateMnemonic(mnemonic);
    expect(res.valid).toBe(true);
    expect(res.checksumValid).toBe(true);
    expect(crypto.getBip39Wordlist().length).toBe(2048);
  });

  it('passphrase="TREZOR" 时 PBKDF2 种子与官方向量一致（同步 + 异步）', async () => {
    expect(hex(crypto.cryptoPbkdf2Sync(mnemonic, 'TREZOR'))).toBe(BIP39_SEED_TREZOR);
    expect(hex(await crypto.cryptoPbkdf2Async(mnemonic, 'TREZOR'))).toBe(BIP39_SEED_TREZOR);
  });

  it('无 passphrase 时种子与官方向量一致', () => {
    expect(hex(crypto.cryptoPbkdf2Sync(mnemonic, ''))).toBe(
      '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4'
    );
  });

  it('最后一个词改错必须被拒绝（校验和拦截）', () => {
    expect(crypto.validateMnemonic(mnemonic.replace(/about$/, 'abandon')).valid).toBe(false);
    expect(crypto.validateMnemonic(mnemonic.replace(/about$/, 'abuot')).valid).toBe(false);
  });

  it('生成的 12 词助记词自身可通过校验，且两次不同', () => {
    const a = crypto.generateMnemonic(12).join(' ');
    const b = crypto.generateMnemonic(12).join(' ');
    expect(crypto.validateMnemonic(a).valid).toBe(true);
    expect(crypto.validateMnemonic(b).valid).toBe(true);
    expect(a).not.toBe(b);
  });
});

describe('BIP-32 官方测试向量 1（seed 000102…0f）', () => {
  const seed = fromHex('000102030405060708090a0b0c0d0e0f');
  const bip32 = require('../../src/infra/crypto/bip32.mjs');

  it('主密钥私钥与链码与官方向量一致', () => {
    const master = bip32.bip32DeriveMasterKey(seed);
    expect(hex(master.privateKey)).toBe('e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35');
    expect(hex(master.chainCode)).toBe('873dff81c02f525623fd1fe5167eac3a55a049de3d314bb42ee227ffed37d508');
  });

  it("m/0' 私钥与链码与官方向量一致", () => {
    const child = bip32.bip32DerivePath(bip32.bip32DeriveMasterKey(seed), "m/0'");
    expect(hex(child.privateKey)).toBe('edb2e14f9ee77d26dd93b4ecede8d16ed408ce149b6cd80b0715a2d911a0afea');
    expect(hex(child.chainCode)).toBe('47fdacbd0f1097043b78c63c20c34ef4ed9a111d980047ad16282c7ae6236141');
  });

  it("异步派生 m/0'/1 与官方向量一致", async () => {
    const child = await bip32.bip32DerivePathAsync(
      await bip32.bip32DeriveMasterKeyAsync(seed),
      "m/0'/1"
    );
    expect(hex(child.privateKey)).toBe('3c6cb8d0f6a264c91ea8b5030fadaa8e538b020f0a387421a12de9319dc93368');
    expect(hex(child.chainCode)).toBe('2a7857631386ba23dacac34180dd1983734e444fdbf774041578e9b6adb37c19');
  });

  it('非法路径必须抛错（不得静默回退到主密钥）', () => {
    const master = bip32.bip32DeriveMasterKey(seed);
    expect(() => bip32.bip32DerivePath(master, 'm//0')).toThrow();
    expect(() => bip32.bip32DerivePath(master, 'n/0')).toThrow();
    expect(() => bip32.bip32DerivePath(master, "m/2147483648")).toThrow();
  });
});

describe('SLIP-0010 ed25519 官方向量（seed 000102…0f）', () => {
  const { slip0010Ed25519DeriveFromSeedBytesSync } = require('../../src/infra/crypto/ed25519.mjs');
  const seed = fromHex('000102030405060708090a0b0c0d0e0f');

  it('m：私钥与公钥与官方向量一致', () => {
    const node = slip0010Ed25519DeriveFromSeedBytesSync(seed, []);
    expect(hex(node.key)).toBe('2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7');
    expect(hex(node.pubBytes)).toBe('a4b2856bfec510abab89753fac1ac0e1112364e7d250545963f135f2a33188ed');
  });

  it("m/0'：私钥与公钥与官方向量一致", () => {
    const node = slip0010Ed25519DeriveFromSeedBytesSync(seed, [0]);
    expect(hex(node.key)).toBe('68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3');
    expect(hex(node.pubBytes)).toBe('8c8a13df77a28f3445213a0f432fde644acaa215fc72dcdf300d5efaa85d350c');
  });
});

describe('RFC 8032 Ed25519 测试向量', () => {
  const vector1 = {
    seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    pub: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    msg: '',
    sig: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'
  };
  const vector2 = {
    seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    pub: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    msg: '72',
    sig: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00'
  };

  it.each([vector1, vector2])('seed $seed 的公钥与签名与 RFC 一致', async (v) => {
    const pub = await crypto.ed25519PublicKeyFromSeedAsync(v.seed);
    expect(hex(pub)).toBe(v.pub);
    const msg = v.msg ? fromHex(v.msg) : new Uint8Array(0);
    const sig = await crypto.ed25519SignAsync(msg, v.seed);
    expect(hex(sig)).toBe(v.sig);
    expect(await crypto.ed25519VerifyAsync(sig, msg, pub)).toBe(true);
    expect(await crypto.ed25519VerifyAsync(sig, utf8('tampered'), pub)).toBe(false);
  });
});

describe('多链派生与 EIP-55 地址（业内公认向量）', () => {
  it('EVM m/44\'/60\'/0\'/0/0 → 0x9858EfFD…EcaEda94', async () => {
    const evm = await crypto.deriveEvmFromSeedAsync(MNEMONIC);
    expect(evm.address).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  });

  it("Solana m/44'/501'/0'/0' → HAgk14Jp…DKpqk", async () => {
    const sol = await crypto.deriveSolanaFromSeedAsync(MNEMONIC, 0);
    expect(sol.solAddress).toBe('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
  });

  it('Bitcoin Taproot 与 BIP-86 官方测试向量一致', async () => {
    const all = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    expect(all.btc.path).toBe("m/86'/0'/0'/0/0");
    expect(all.btc.address).toBe('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr');
  });

  it('同一助记词重复派生结果确定一致', async () => {
    const a = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    const b = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    expect(a.near.nearAddress).toBe(b.near.nearAddress);
    expect(a.mpc.evmAddress).toBe(b.mpc.evmAddress);
    expect(a.mpc.solAddress).toBe(b.mpc.solAddress);
  });
});

describe('NEAR v1.signer MPC 地址派生（迁移前后逐字节一致）', () => {
  it('alice.near 的 EVM / Solana MPC 地址保持历史值', () => {
    const evm = crypto.deriveNearMpcEvmAddress('alice.near', 'ethereum-1');
    expect(evm.mpcEvmAddress).toBe('0xa2869D3977DEa9afc9B9c069491ac08F06F9e458');
    expect(evm.domainId).toBe(0);
    expect(evm.signerContract).toBe('v1.signer');

    const sol = crypto.deriveNearMpcSolanaAddress('alice.near', 'solana-1');
    expect(sol.mpcSolAddress).toBe('HQmZYaq41vBMykpmg7Y8gHyuARUmRBeokPakEBpWvx2A');
    expect(sol.domainId).toBe(1);
  });

  it('不同派生路径得到不同地址（路径参与 tweak）', () => {
    const a = crypto.deriveNearMpcEvmAddress('alice.near', 'ethereum-1').mpcEvmAddress;
    const b = crypto.deriveNearMpcEvmAddress('alice.near', 'base-1').mpcEvmAddress;
    expect(a).not.toBe(b);
  });

  it('测试网默认 signer 合约是 v1.signer-prod.testnet，根公钥不同', () => {
    const res = crypto.deriveNearMpcEvmAddress('alice.near', 'ethereum-1', { network: 'testnet' });
    expect(res.signerContract).toBe('v1.signer-prod.testnet');
    expect(res.mpcEvmAddress).not.toBe('0xa2869D3977DEa9afc9B9c069491ac08F06F9e458');
    expect(crypto.NEAR_MPC_TESTNET_ROOT_KEY).not.toBe(crypto.NEAR_MPC_MAINNET_ROOT_KEY);
  });

  it('账户为空必须抛错（绝不返回占位地址）', () => {
    expect(() => crypto.deriveNearMpcEvmAddress('', 'ethereum-1')).toThrow(/nearAccountId is required/);
  });
});

describe('Chains 层 NEAR MPC 适配器（src/chains/near/mpc.mjs）', () => {
  const mpc = require('../../src/chains/near/mpc.mjs');

  it('地址聚合与 Infra 派生结果一致（同一份公式，无第二实现）', () => {
    const viaChains = mpc.deriveNearMpcAddresses('alice.near');
    const viaInfra = crypto.deriveNearMpcAllAddresses('alice.near');
    expect(viaChains).toEqual(viaInfra);
    expect(viaChains.evmAddress).toBe('0xa2869D3977DEa9afc9B9c069491ac08F06F9e458');
  });

  it('domain_id 语义唯一来源：Solana 走 ed25519 域（1），EVM 走 secp256k1 域（0）', () => {
    expect(mpc.NEAR_MPC_SOLANA_DOMAIN).toBe(1);
    expect(mpc.NEAR_MPC_DOMAINS).toEqual({ secp256k1: 0, ed25519: 1 });
    expect(mpc.NEAR_MPC_SOLANA_PATH).toBe('solana-1');
  });

  it('非法账户 / 未知网络 / 未知链必须显式抛 NearMpcError', () => {
    expect(() => mpc.deriveNearMpcAddresses('Bad Account')).toThrow(mpc.NearMpcError);
    expect(() => mpc.deriveNearMpcAddresses('alice.near', { network: 'devnet' })).toThrow(
      /Unsupported NEAR network/
    );
    expect(() => mpc.deriveNearMpcChainAddress('doge', 'alice.near')).toThrow(/Unsupported MPC chain/);
  });
});

describe('新分层不读全局 NearCACrypto（Chains 的 Ed25519 引擎来自 Infra）', () => {
  it('删除全局 NearCACrypto 后 Solana 本地签名仍可用（64 字节真实签名）', async () => {
    const { createLocalSolanaSigner } = require('../../src/chains/solana/transfer.mjs');
    const saved = globalThis.NearCACrypto;
    delete globalThis.NearCACrypto;
    try {
      const seedHex = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
      const pub = await crypto.ed25519PublicKeyFromSeedAsync(seedHex);
      const address = crypto.base58Encode(pub);
      const signer = createLocalSolanaSigner({ seedHex, address });
      const msg = utf8('solana-transfer-without-global');
      const sig = await signer.signMessage(msg);
      expect(sig.length).toBe(64);
      expect(await crypto.ed25519VerifyAsync(sig, msg, pub)).toBe(true);
    } finally {
      globalThis.NearCACrypto = saved;
    }
  });

  it('Domain 的 Solana 处理器不再依赖全局引擎（无全局也返回处理器）', () => {
    const { createSolanaTransferHandlers } = require('../../src/domain/send/solana-transfer.mjs');
    const saved = globalThis.NearCACrypto;
    delete globalThis.NearCACrypto;
    try {
      const handlers = createSolanaTransferHandlers({ contracts: { callSolanaRpc: async () => ({}) } });
      expect(typeof handlers.executeNativeTransfer).toBe('function');
      expect(createSolanaTransferHandlers({ contracts: {} })).toBe(null);
    } finally {
      globalThis.NearCACrypto = saved;
    }
  });
});
