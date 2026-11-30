import { describe, it, expect } from 'vitest';
import {
  base58Decode,
  base58Encode,
  buildSignedNearTransferTx,
  createNearTransferAdapter,
  encodeBorshString,
  encodeU64LE,
  encodeU128LE,
  parseNearAmountToYocto,
  sha256Bytes
} from '../../src/chains/near/transfer.mjs';

const ZERO_HASH = base58Encode(new Uint8Array(32).fill(7));

function bytesToBase64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
function base64ToBytes(text) {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function makeEd25519Key() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { seed: pkcs8.slice(-32), publicKey: `ed25519:${base58Encode(rawPub)}`, rawPub, pair };
}

describe('NEAR transfer primitives', () => {
  it('round-trips base58 and preserves leading zero bytes', () => {
    const bytes = new Uint8Array([0, 0, 1, 2, 3, 255]);
    expect(base58Encode(bytes)).toBeTruthy();
    expect([...base58Decode(base58Encode(bytes))]).toEqual([...bytes]);
    expect(base58Encode(new Uint8Array(32))).toBe('11111111111111111111111111111111');
    expect(base58Decode('11111111111111111111111111111111')).toEqual(new Uint8Array(32));
  });

  it('encodes borsh integers and strings deterministically', () => {
    expect([...encodeU64LE(0x0102030405060708n)]).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect([...encodeU128LE(1n)]).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...encodeBorshString('ab')]).toEqual([2, 0, 0, 0, 97, 98]);
  });

  it('parses NEAR amounts exactly without floating point loss', () => {
    expect(parseNearAmountToYocto('1')).toBe(10n ** 24n);
    expect(parseNearAmountToYocto('0.000000000000000000000001')).toBe(1n);
    expect(parseNearAmountToYocto('1.5')).toBe(15n * 10n ** 23n);
    expect(() => parseNearAmountToYocto('0')).toThrow(/too small|amount/i);
    expect(() => parseNearAmountToYocto('0.0000000000000000000000001')).toThrow(/precision|decimals/i);
    expect(() => parseNearAmountToYocto('abc')).toThrow(/valid/i);
  });

  it('builds a deterministic transfer tx, hashes it, and signs it verifiably', async () => {
    const { seed, publicKey, rawPub, pair } = await makeEd25519Key();
    const built = await buildSignedNearTransferTx({
      accountId: 'alice.near',
      publicKeyStr: publicKey,
      privateKeyStr: `ed25519:${base58Encode(seed)}`,
      receiverId: 'bob.near',
      nonce: 41,
      blockHash: ZERO_HASH,
      amountYocto: parseNearAmountToYocto('1.25')
    });
    expect(built.txHash).toBe(base58Encode(await sha256Bytes(built.txBytes)));
    const signed = base64ToBytes(built.signedTxBase64);
    expect(signed.length).toBe(built.txBytes.length + 65);
    expect(signed[built.txBytes.length]).toBe(0);
    const signature = signed.slice(built.txBytes.length + 1);
    const verifyKey = await crypto.subtle.importKey('raw', rawPub, { name: 'Ed25519' }, false, ['verify']);
    // sign() over the tx hash must verify against the public key from the same seed.
    const ok = await crypto.subtle.verify('Ed25519', verifyKey, signature, built.txHashBytes);
    expect(ok).toBe(true);
    expect(pair.publicKey).toBeTruthy();
  });
});

describe('NEAR transfer adapter lifecycle', () => {
  async function fixture(mode = 'success') {
    const key = await makeEd25519Key();
    const calls = [];
    const rpcPost = async (payload, timeoutMs) => {
      calls.push({ method: payload.method, payload, timeoutMs });
      if (payload.method === 'query') {
        return { result: { nonce: 9, block_hash: ZERO_HASH } };
      }
      if (payload.method === 'broadcast_tx_commit') {
        if (mode === 'timeout') throw Object.assign(new Error('timeout'), { name: 'AbortError' });
        if (mode === 'receipt-failure') {
          return { result: { transaction: { hash: 'FAILHASH' }, status: { Failure: 'boom' }, receipts_outcome: [] } };
        }
        return { result: { transaction: { hash: 'OKHASH' }, status: { SuccessValue: '' }, receipts_outcome: [] } };
      }
      if (payload.method === 'EXPERIMENTAL_tx_status') {
        return { result: { transaction: { hash: 'TIMEOUTHASH' }, status: { SuccessValue: '' }, receipts_outcome: [] } };
      }
      throw new Error(`unexpected ${payload.method}`);
    };
    return {
      key,
      calls,
      adapter: createNearTransferAdapter({ rpcPost })
    };
  }

  it('queries access key, broadcasts, and returns tx hash/explorer url', async () => {
    const { key, calls, adapter } = await fixture();
    const out = await adapter.sendTransfer({
      accountId: 'alice.near',
      publicKeyStr: key.publicKey,
      privateKeyStr: `ed25519:${base58Encode(key.seed)}`,
      receiverId: 'bob.near',
      amountNear: '2'
    });
    expect(out.txHash).toBe('OKHASH');
    expect(out.explorerUrl).toBe('https://nearblocks.io/txns/OKHASH');
    expect(calls.map((c) => c.method)).toEqual(['query', 'broadcast_tx_commit']);
  });

  it('rejects missing access keys before signing', async () => {
    const { key, adapter } = await fixture();
    const missing = createNearTransferAdapter({
      rpcPost: async () => ({ error: { message: 'UNKNOWN_ACCOUNT' } })
    });
    await expect(missing.sendTransfer({
      accountId: 'alice.near', publicKeyStr: key.publicKey,
      privateKeyStr: `ed25519:${base58Encode(key.seed)}`, receiverId: 'bob.near', amountNear: '1'
    })).rejects.toThrow(/UNKNOWN_ACCOUNT|access key|activated/i);
  });

  it('throws on receipt failure instead of reporting success', async () => {
    const { key, adapter } = await fixture('receipt-failure');
    await expect(adapter.sendTransfer({
      accountId: 'alice.near', publicKeyStr: key.publicKey,
      privateKeyStr: `ed25519:${base58Encode(key.seed)}`, receiverId: 'bob.near', amountNear: '1'
    })).rejects.toThrow(/boom/);
  });

  it('recovers a timed-out broadcast via EXPERIMENTAL_tx_status', async () => {
    const { key, calls, adapter } = await fixture('timeout');
    const out = await adapter.sendTransfer({
      accountId: 'alice.near', publicKeyStr: key.publicKey,
      privateKeyStr: `ed25519:${base58Encode(key.seed)}`, receiverId: 'bob.near', amountNear: '1'
    });
    expect(out.txHash).toBe('TIMEOUTHASH');
    expect(calls.map((c) => c.method)).toEqual(['query', 'broadcast_tx_commit', 'EXPERIMENTAL_tx_status']);
  });

  it('rejects invalid amounts before any RPC call', async () => {
    const key = await makeEd25519Key();
    let called = false;
    const adapter = createNearTransferAdapter({ rpcPost: async () => { called = true; } });
    await expect(adapter.sendTransfer({
      accountId: 'alice.near', publicKeyStr: key.publicKey,
      privateKeyStr: `ed25519:${base58Encode(key.seed)}`, receiverId: 'bob.near', amountNear: '0'
    })).rejects.toThrow(/small|amount/i);
    expect(called).toBe(false);
  });
});
