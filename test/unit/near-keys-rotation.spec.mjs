// Chains · NEAR 换钥与删除密钥的本地安全边界（真实签名 + mocked rpcPost 字节级断言）。
// 关键不变量：删自己 / 删最后一把完全权限密钥必须在任何 RPC 之前被拒；
// 换钥必须先确认新密钥上链可见，才允许用新密钥删旧钥匙。
import { describe, it, expect, vi } from 'vitest';
import nodeCrypto from 'node:crypto';

import {
  assertNearKeyRemovalSafe,
  buildAddKeyAction,
  buildDeleteKeyAction,
  deleteNearAccessKey,
  rotateNearAccessKey
} from '../../src/chains/near/keys.mjs';
import { base58Encode } from '../../src/chains/near/transfer.mjs';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const BLOCK_HASH = base58Encode(new Uint8Array(32).fill(7));

function keypair(seedByte) {
  const seed = Buffer.alloc(32, seedByte);
  const privateKey = nodeCrypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const rawPub = nodeCrypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    seedHex: seed.toString('hex'),
    privateKeyStr: `ed25519:${base58Encode(new Uint8Array(Buffer.concat([seed, rawPub])))}`,
    publicKeyStr: `ed25519:${base58Encode(new Uint8Array(rawPub))}`
  };
}

const OLD_KEY = keypair(11);
const NEW_KEY = keypair(22);

function decodeActions(signedBase64) {
  const tx = Buffer.from(signedBase64, 'base64').slice(0, -65); // 去掉 1B keyType + 64B 签名
  return tx;
}

/**
 * 构造一个 mock rpcPost：
 * - view_access_key：非ce + block_hash（签名密钥不同，nonce 略不同便于断言）
 * - view_access_key_list：给定的链上密钥清单
 * - broadcast_tx_commit：记录签名交易并返回 hash
 */
function makeRpc({ visibleKeys = [], listKeys = [] } = {}) {
  const broadcasts = [];
  const calls = [];
  const rpcPost = vi.fn(async (payload) => {
    calls.push(payload);
    if (payload.method === 'query' && payload.params.request_type === 'view_access_key') {
      const known = [OLD_KEY.publicKeyStr, NEW_KEY.publicKeyStr];
      if (!known.includes(payload.params.public_key)) {
        return { jsonrpc: '2.0', id: payload.id, result: { nonce: 0, block_hash: BLOCK_HASH } };
      }
      return { jsonrpc: '2.0', id: payload.id, result: { nonce: 99, block_hash: BLOCK_HASH, permission: 'FullAccess' } };
    }
    if (payload.method === 'query' && payload.params.request_type === 'view_access_key_list') {
      return { jsonrpc: '2.0', id: payload.id, result: { keys: listKeys } };
    }
    if (payload.method === 'broadcast_tx_commit') {
      broadcasts.push(payload.params[0]);
      return { jsonrpc: '2.0', id: payload.id, result: { transaction: { hash: `tx_${broadcasts.length}` }, status: { SuccessValue: '' } } };
    }
    return { jsonrpc: '2.0', id: payload.id, error: { message: `unexpected ${payload.method}` } };
  });
  return { rpcPost, broadcasts, calls };
}

const noSleep = async () => {};

describe('NEAR 换钥：add → 等待可见 → 用新密钥删旧钥匙', () => {
  it('正常换钥：先加新密钥再用新私钥删旧密钥，返回两条真实 txHash', async () => {
    const { rpcPost, broadcasts, calls } = makeRpc();
    const res = await rotateNearAccessKey({
      rpcPost,
      accountId: 'alice.near',
      publicKeyStr: OLD_KEY.publicKeyStr,
      privateKeyStr: OLD_KEY.privateKeyStr,
      newPublicKeyStr: NEW_KEY.publicKeyStr,
      newPrivateKeyStr: NEW_KEY.privateKeyStr,
      sleep: noSleep
    });

    expect(res.addTxHash).toBe('tx_1');
    expect(res.deleteTxHash).toBe('tx_2');
    expect(res.explorerUrl).toContain('tx_2');
    expect(broadcasts).toHaveLength(2);

    // 第一笔交易末尾必须是 AddKey 动作（含新公钥）
    const addAction = Buffer.from(buildAddKeyAction({ newPublicKeyStr: NEW_KEY.publicKeyStr }));
    const first = decodeActions(broadcasts[0]);
    expect(first.subarray(first.length - addAction.length).equals(addAction)).toBe(true);

    // 第二笔交易末尾必须是 DeleteKey(旧公钥)
    const delAction = Buffer.from(buildDeleteKeyAction({ targetPublicKeyStr: OLD_KEY.publicKeyStr }));
    const second = decodeActions(broadcasts[1]);
    expect(second.subarray(second.length - delAction.length).equals(delAction)).toBe(true);

    // 顺序：加钥匙 → 查询新钥匙可见 → 删旧钥匙
    const viewIdx = calls.findIndex((c) => c.method === 'query' && c.params.request_type === 'view_access_key' && c.params.public_key === NEW_KEY.publicKeyStr);
    expect(viewIdx).toBeGreaterThan(0);
    const firstBroadcastIdx = calls.findIndex((c) => c.method === 'broadcast_tx_commit');
    expect(viewIdx).toBeGreaterThan(firstBroadcastIdx);
  });

  it('新密钥未在链上可见时中止删除，只广播一次（绝不先删旧钥匙）', async () => {
    const { rpcPost, broadcasts } = makeRpc();
    const inert = vi.fn(async (payload) => {
      if (payload.method === 'query' && payload.params.request_type === 'view_access_key') {
        if (payload.params.public_key === NEW_KEY.publicKeyStr) {
          return { jsonrpc: '2.0', id: payload.id, error: { message: 'access key not found' } };
        }
        return { jsonrpc: '2.0', id: payload.id, result: { nonce: 5, block_hash: BLOCK_HASH } };
      }
      if (payload.method === 'broadcast_tx_commit') {
        broadcasts.push(payload.params[0]);
        return { jsonrpc: '2.0', id: payload.id, result: { transaction: { hash: 'only_add' }, status: { SuccessValue: '' } } };
      }
      return { jsonrpc: '2.0', id: payload.id, error: { message: 'unexpected' } };
    });

    await expect(
      rotateNearAccessKey({
        rpcPost: inert,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        newPublicKeyStr: NEW_KEY.publicKeyStr,
        newPrivateKeyStr: NEW_KEY.privateKeyStr,
        attempts: 2,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'NEAR_KEYS_ROTATE_UNCONFIRMED', addTxHash: 'only_add' });
    expect(broadcasts).toHaveLength(1);
  });

  it('余额预检（assertFunds）失败时零 RPC 零广播', async () => {
    const { rpcPost, broadcasts, calls } = makeRpc();
    await expect(
      rotateNearAccessKey({
        rpcPost,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        newPublicKeyStr: NEW_KEY.publicKeyStr,
        newPrivateKeyStr: NEW_KEY.privateKeyStr,
        assertFunds: () => { throw new Error('NEAR 余额不足'); },
        sleep: noSleep
      })
    ).rejects.toThrow(/余额不足/);
    expect(calls).toHaveLength(0);
    expect(broadcasts).toHaveLength(0);
  });

  it('新私钥缺失或与旧钥匙相同时本地拒绝，零 RPC', async () => {
    const { rpcPost, calls } = makeRpc();
    await expect(
      rotateNearAccessKey({
        rpcPost,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        newPublicKeyStr: NEW_KEY.publicKeyStr,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'NEAR_KEYS_NEW_KEY_REQUIRED' });
    await expect(
      rotateNearAccessKey({
        rpcPost,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        newPublicKeyStr: OLD_KEY.publicKeyStr,
        newPrivateKeyStr: OLD_KEY.privateKeyStr,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'NEAR_KEYS_ROTATE_SAME_KEY' });
    expect(calls).toHaveLength(0);
  });
});

describe('删除密钥的本地防误操作（必须在任何 RPC 之前）', () => {
  it('删自己：纯函数直接拦截', () => {
    expect(() => assertNearKeyRemovalSafe({
      targetPublicKeyStr: OLD_KEY.publicKeyStr,
      currentPublicKeys: [OLD_KEY.publicKeyStr, 'ed25519:other']
    })).toThrowError(/安全拦截|Safety block/);
  });

  it('删自己：deleteNearAccessKey 零 RPC', async () => {
    const { rpcPost, calls } = makeRpc();
    await expect(
      deleteNearAccessKey({
        rpcPost,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        targetPublicKeyStr: OLD_KEY.publicKeyStr
      })
    ).rejects.toMatchObject({ code: 'NEAR_KEYS_SELF_DELETE_BLOCKED' });
    expect(calls).toHaveLength(0);
  });

  it('删最后一把完全权限密钥：只读一次密钥清单，绝不广播', async () => {
    const { rpcPost, broadcasts, calls } = makeRpc({
      listKeys: [
        {
          public_key: NEW_KEY.publicKeyStr,
          access_key: { nonce: 1, permission: 'FullAccess' }
        }
      ]
    });
    await expect(
      deleteNearAccessKey({
        rpcPost,
        accountId: 'alice.near',
        publicKeyStr: OLD_KEY.publicKeyStr,
        privateKeyStr: OLD_KEY.privateKeyStr,
        targetPublicKeyStr: NEW_KEY.publicKeyStr,
        currentPublicKeys: [OLD_KEY.publicKeyStr]
      })
    ).rejects.toMatchObject({ code: 'NEAR_KEYS_LAST_FULL_KEY_BLOCKED' });
    expect(broadcasts).toHaveLength(0);
    // 只有一次查询（密钥清单），没有签名广播
    expect(calls.filter((c) => c.method === 'broadcast_tx_commit')).toHaveLength(0);
  });

  it('非最后一把时可以正常删除（广播 DeleteKey 且目标正确）', async () => {
    const { rpcPost, broadcasts } = makeRpc({
      listKeys: [
        { public_key: NEW_KEY.publicKeyStr, access_key: { nonce: 1, permission: 'FullAccess' } },
        { public_key: OLD_KEY.publicKeyStr, access_key: { nonce: 2, permission: 'FullAccess' } }
      ]
    });
    const res = await deleteNearAccessKey({
      rpcPost,
      accountId: 'alice.near',
      publicKeyStr: OLD_KEY.publicKeyStr,
      privateKeyStr: OLD_KEY.privateKeyStr,
      targetPublicKeyStr: NEW_KEY.publicKeyStr,
      currentPublicKeys: [OLD_KEY.publicKeyStr]
    });
    expect(res.txHash).toBe('tx_1');
    const delAction = Buffer.from(buildDeleteKeyAction({ targetPublicKeyStr: NEW_KEY.publicKeyStr }));
    const tx = decodeActions(broadcasts[0]);
    expect(tx.subarray(tx.length - delAction.length).equals(delAction)).toBe(true);
  });
});
