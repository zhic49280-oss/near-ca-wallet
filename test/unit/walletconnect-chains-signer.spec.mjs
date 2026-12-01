// WalletConnect Chains 层签名适配真实行为测试（已知答案对照）。
// 用固定私钥/种子算出固定签名，断言签名器只在 Chains 内读密钥、返回值只有签名不含密钥。
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { signWcPersonalMessage, signWcTypedData } from '../../src/chains/evm/wc-signer.mjs';
import {
  signWcSolanaMessage,
  signWcSolanaTransaction,
  signWcSolanaTransactions,
  sendWcSolanaTransaction
} from '../../src/chains/solana/wc-signer.mjs';
import { signWcNearMessage } from '../../src/chains/near/wc-signer.mjs';
import { decodeBase58 } from '../../src/chains/utils/bytes.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const EVM_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const EVM_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const EVM_WALLET = { evmPrivateKey: EVM_KEY, mpcEvmAddress: EVM_ADDRESS };

// 已知答案（用公开私钥 #1 离线算出的固定签名，任何实现变化都会让这组断言失败）
const EXPECTED_PERSONAL_SIGN =
  '0x1f5ab21532719eaea8a32815e885be00e936fc1ba7d686b7c6e257f08d6f497273f8a0f8852df118d831b2a6a17f5a19d0f6ab9d445f3a0ffa7b7c439be682851c';
const EXPECTED_TYPED_DATA_SIGN =
  '0x40b4027b440b66eb2a1b16c433b38016f06f6be50d86d77a71219460f79727607ec32bc5d165d875cfc8a1fb18cc460e79a58e70bcf253ed0875356ba91ac6351c';
const TYPED_DATA = {
  domain: { name: 'Nexus Test', version: '1', chainId: 1, verifyingContract: `0x${'11'.repeat(20)}` },
  types: { Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }] },
  value: { name: 'Alice', wallet: `0x${'22'.repeat(20)}` }
};

const SOL_SEED = '11'.repeat(32);
const SOL_ADDRESS = 'F25s3DdjXdCxYBhh2z8FBusVEMT4b9bGNFVKJi3wFoF4';
const EXPECTED_SOL_SIGNATURE =
  '2QnfEWnrLSYYNEuBkKGxkrHH8AKvL7jDNin9UcCtMN65n1iuZKqDA7PxoxcXwdmEkYzU46DJaGqr2P98j2sHDEyh';

const NEAR_SEED = '22'.repeat(32);
const EXPECTED_NEAR_SIGNATURE =
  'QFRTpSACALmzAAUUgZXKVOW6sWRI0AhgbV6ksqYwdjohfqerpFwVazdAhRH10DJvinFGROrj3+u3AkgWTHCGAA==';

function keysOf(obj) {
  return Object.keys(obj || {}).sort();
}

describe('EVM personal_sign / eth_sign（私钥只在 Chains 内使用）', () => {
  it('本地私钥签名 = 已知答案，且返回值只有 signature/address/mode', async () => {
    const res = await signWcPersonalMessage({ ethers, wallet: EVM_WALLET, message: 'Hello WalletConnect!' });
    expect(res.signature).toBe(EXPECTED_PERSONAL_SIGN);
    expect(res.address).toBe(EVM_ADDRESS);
    expect(res.mode).toBe('local');
    expect(keysOf(res)).toEqual(['address', 'mode', 'signature']);
  });

  it('0x 十六进制消息按字节签，文本消息按 UTF-8 签，结果与已知答案一致', async () => {
    const hexMessage = `0x${Buffer.from('Hello WalletConnect!', 'utf8').toString('hex')}`;
    const res = await signWcPersonalMessage({ ethers, wallet: EVM_WALLET, message: hexMessage });
    expect(res.signature).toBe(EXPECTED_PERSONAL_SIGN);
  });

  it('MPC 路径：只提交 32 字节摘要，且必须复原出钱包地址才返回签名', async () => {
    const digest = ethers.hashMessage('Hello WalletConnect!');
    const localSig = ethers.Signature.from(EXPECTED_PERSONAL_SIGN);
    const mpcCalls = [];
    const res = await signWcPersonalMessage({
      ethers,
      wallet: { mpcEvmAddress: EVM_ADDRESS },
      message: 'Hello WalletConnect!',
      requestMpcSignature: async (args) => {
        mpcCalls.push(args);
        return {
          mpcSignature: {
            big_r: { affine_point: `04${localSig.r.slice(2)}` },
            s: { scalar: localSig.s.slice(2) },
            recovery_id: localSig.yParity
          }
        };
      }
    });
    expect(res.signature).toBe(EXPECTED_PERSONAL_SIGN);
    expect(res.mode).toBe('mpc');
    expect(mpcCalls).toHaveLength(1);
    expect(mpcCalls[0].payloadHash32Bytes).toHaveLength(32);
    expect(mpcCalls[0].payloadHash32Bytes).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(mpcCalls[0].payloadHash32Bytes).toString('hex')).toBe(digest.slice(2));
    expect(mpcCalls[0].path).toBe('ethereum-1');
    // 回调参数里绝不能带私钥/助记词
    expect(JSON.stringify(mpcCalls[0])).not.toMatch(/private|mnemonic/i);
  });

  it('MPC 返回的签名复原不出钱包地址 → 直接报错（绝不伪造签名）', async () => {
    await expect(signWcPersonalMessage({
      ethers,
      wallet: { mpcEvmAddress: '0x2222222222222222222222222222222222222222' },
      message: 'Hello WalletConnect!',
      requestMpcSignature: async () => ({
        mpcSignature: {
          big_r: { affine_point: `04${EXPECTED_PERSONAL_SIGN.slice(2, 66)}` },
          s: { scalar: EXPECTED_PERSONAL_SIGN.slice(66, 130) },
          recovery_id: 1
        }
      })
    })).rejects.toMatchObject({ code: 'EVM_SIGNER_MISMATCH' });
  });

  it('既没有本地私钥也没有 MPC 地址 → 明确报错', async () => {
    await expect(signWcPersonalMessage({ ethers, wallet: {}, message: 'hi' }))
      .rejects.toMatchObject({ code: 'EVM_FROM_INVALID' });
  });
});

describe('EVM eth_signTypedData', () => {
  it('本地私钥签名 = 已知答案', async () => {
    const res = await signWcTypedData({ ethers, wallet: EVM_WALLET, ...TYPED_DATA });
    expect(res.signature).toBe(EXPECTED_TYPED_DATA_SIGN);
    expect(res.address).toBe(EVM_ADDRESS);
    expect(res.mode).toBe('local');
    expect(keysOf(res)).toEqual(['address', 'mode', 'signature']);
  });

  it('EIP712Domain 重复声明不会导致签名失败（内部去重）', async () => {
    const res = await signWcTypedData({
      ethers,
      wallet: EVM_WALLET,
      ...TYPED_DATA,
      types: { EIP712Domain: [{ name: 'name', type: 'string' }], ...TYPED_DATA.types }
    });
    expect(res.signature).toBe(EXPECTED_TYPED_DATA_SIGN);
  });
});

describe('Solana 签名适配', () => {
  const wallet = { solAddress: SOL_ADDRESS, solPrivateSeedHex: SOL_SEED };

  it('solana_signMessage = 已知答案（64 字节 Ed25519 签名 base58）', async () => {
    const res = await signWcSolanaMessage({ wallet, message: 'Login to Nexus' });
    expect(res.signature).toBe(EXPECTED_SOL_SIGNATURE);
    expect(decodeBase58(res.signature)).toHaveLength(64);
    expect(keysOf(res)).toEqual(['signature']);
  });

  it('签名结果不含 seed / 私钥字段', async () => {
    const res = await signWcSolanaMessage({ wallet, message: 'Login to Nexus' });
    expect(JSON.stringify(res)).not.toMatch(/seed|private/i);
  });

  it('没有 seed 且没有 MPC 回调 → 明确报错', async () => {
    await expect(signWcSolanaMessage({ wallet: { solAddress: SOL_ADDRESS }, message: 'hi' }))
      .rejects.toMatchObject({ code: 'SOLANA_SIGNER_REQUIRED' });
  });

  it('非法 base64 交易 → 明确报错，不返回半成品', async () => {
    await expect(signWcSolanaTransaction({ wallet, base64Tx: 'not-a-real-tx' }))
      .rejects.toBeTruthy();
  });

  it('solana_signAndSendTransaction 缺 RPC 端口 → 明确报错（不静默签完不广播）', async () => {
    await expect(sendWcSolanaTransaction({ wallet, base64Tx: 'AQIDBA==' }))
      .rejects.toMatchObject({ code: 'SOLANA_RPC_REQUIRED' });
  });

  it('批量签名空列表 → 拒绝执行', async () => {
    await expect(signWcSolanaTransactions({ wallet, base64Txs: [] }))
      .rejects.toMatchObject({ code: 'SOLANA_TX_FORMAT_INVALID' });
  });
});

describe('NEAR NEP-413 消息签名', () => {
  it('固定 nonce = 已知答案（DApp 期望 base64 签名）', async () => {
    const res = await signWcNearMessage({
      wallet: { nearPrivateSeedHex: NEAR_SEED },
      message: 'Nexus login',
      recipient: 'intents.near',
      nonce: new Uint8Array(32),
      signerCredentials: { accountId: 'alice.near', publicKeyStr: 'ed25519:Bow1CGKGDB9mNxeWdw85E2aCthQ1oZX4oFEe7fYT17ew' }
    });
    expect(res.signature).toBe(EXPECTED_NEAR_SIGNATURE);
    expect(res.accountId).toBe('alice.near');
    expect(res.publicKey).toBe('ed25519:Bow1CGKGDB9mNxeWdw85E2aCthQ1oZX4oFEe7fYT17ew');
    expect(res.nonceBase64).toBe('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
    expect(JSON.stringify(res)).not.toMatch(/seed|private/i);
  });

  it('缺 NEAR 签名密钥 → 明确报错', async () => {
    await expect(signWcNearMessage({ wallet: {}, message: 'hi' }))
      .rejects.toMatchObject({ code: 'NEAR_PRIVATE_KEY_REQUIRED' });
  });
});
