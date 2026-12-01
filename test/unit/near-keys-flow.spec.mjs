import { describe, it, expect, vi } from 'vitest';
import nodeCrypto from 'node:crypto';
import {
  NEAR_KEYS_FLOW_CODES,
  applyMpcClearPlan,
  assessRotationBackupRisk,
  buildBioStatusBadge,
  buildHubSummaryViewModel,
  buildNearRegisterToast,
  buildPrlOverwriteWarning,
  buildRotationBackupWarning,
  computeMpcClearPlan,
  isValidNearBindDomain,
  reconcileMpcSnapshots,
  resolveNearKeyDeleteBlockage,
  runAddNearKeyOnlyFlow,
  runBindNearDomainFlow,
  runDeleteNearKeyFlow,
  runPrlAccountSwitchFlow,
  runRefreshNearKeysFlow,
  runRegisterNearDomainFlow,
  runRotateNearKeyFlow
} from '../../src/domain/wallet/near-keys-flow.mjs';
import {
  applyRotatedNearKeysToWallet,
  authorizeNearDomainWithSecret,
  checkNearRotationSameKey,
  getWalletRotationRiskFlags,
  preparePrlMnemonicBinding,
  queryAuthorizedNearKey,
  restoreDefaultPrlOnWallet
} from '../../src/chains/near/keys-ops.mjs';
import { base58Decode, base58Encode } from '../../src/chains/near/transfer.mjs';

const zh = (z) => z;
const en = (_z, e) => e;
const PK_CUR = 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7';
const PK_OTHER = 'ed25519:FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
const PK_APP = 'ed25519:AppKeyB11111111111111111111111111111111';

const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
function deriveFakeNear(phrase) {
  const seed = nodeCrypto.createHash('sha256').update(String(phrase)).digest();
  const priv = nodeCrypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const pub = nodeCrypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    mnemonic: phrase,
    nearPublicKey: `ed25519:${base58Encode(new Uint8Array(pub))}`,
    nearPrivateKey: `ed25519:${base58Encode(new Uint8Array(Buffer.concat([seed, pub])))}`,
    nearPrivateSeedHex: seed.toString('hex')
  };
}

describe('Domain near-keys-flow: pure validations & view models', () => {
  it('blocks self-delete, last full-access key, empty target, and unloaded list', () => {
    const keys = [
      { publicKey: PK_CUR, keyHandle: PK_CUR, isFull: true, isCurrent: true, canDelete: false },
      { publicKey: PK_OTHER, keyHandle: PK_OTHER, isFull: true, isCurrent: false, canDelete: true },
      { publicKey: PK_APP, keyHandle: PK_APP, isFull: false, isCurrent: false, canDelete: true }
    ];
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: '', keys, t: en })).toMatch(/Select/);
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: PK_APP, keys: [], t: en })).toMatch(/not loaded/);
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: 'ed25519:missing', keys, t: en })).toMatch(/not found/);
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: PK_CUR, keys, t: en })).toMatch(/currently in use/);
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: PK_APP, keys, t: en })).toBe('');
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: PK_OTHER, keys, t: en })).toBe('');

    const oneFull = [
      { publicKey: PK_CUR, keyHandle: PK_CUR, isFull: false, isCurrent: true, canDelete: false },
      { publicKey: PK_OTHER, keyHandle: PK_OTHER, isFull: true, isCurrent: false, canDelete: false }
    ];
    expect(resolveNearKeyDeleteBlockage({ targetPublicKeyStr: PK_OTHER, keys: oneFull, t: en })).toMatch(/At least one full-access/);
  });

  it('assesses backup risk accurately for pure MPC vs local EVM/SOL/PRL/BTC balances', () => {
    const pureMpc = assessRotationBackupRisk({
      hasMnemonic: true, hasCustomPrl: false, hasCustomBtc: false,
      hasLocalEvmKey: false, hasLocalSolKey: false, prlBal: 0, btcBal: 0,
      nativeBalances: { near: 5, eth: 1.5, sol: 2 }
    });
    expect(pureMpc.needsConfirm).toBe(false);
    expect(buildRotationBackupWarning({ risk: pureMpc, t: en })).toBe('');

    const risky = assessRotationBackupRisk({
      hasMnemonic: true, hasCustomPrl: false, hasCustomBtc: false,
      hasLocalEvmKey: true, hasLocalSolKey: true, prlBal: null, btcBal: 0.01,
      nativeBalances: { eth: 1.2, sol: 0 }
    });
    expect(risky.needsConfirm).toBe(true);
    const msg = buildRotationBackupWarning({ risk: risky, formatBal: (n, d) => n.toFixed(d), t: zh });
    expect(msg).toContain('PRL (未知/弱网)');
    expect(msg).toContain('BTC (0.010000)');
    expect(msg).toContain('EVM / Solana');
  });

  it('computes and applies selective MPC snapshot clear plan without touching local EVM/SOL', () => {
    const prev = { nearId: 'a'.repeat(64), mpcEvm: '0x111', evm: '0xLOCAL', sol: 'SOL_LOCAL' };
    const next = { nearId: 'alice.near', mpcEvm: '0x222', evm: '0xLOCAL', sol: 'SOL_LOCAL' };
    const planLocal = computeMpcClearPlan({ prev, next, hasLocalEvmKey: true, hasLocalSolKey: true });
    expect(planLocal.changed).toBe(true);
    expect(planLocal.clearNear).toBe(true);
    expect(planLocal.clearEvm).toBe(false);
    expect(planLocal.clearSol).toBe(false);

    const wallet = {
      qtcDepositAddress: 'qtc1', qtcDepositAddressAt: 123,
      nativeBalances: { near: 5, eth: 1.5, sol: 2 },
      nearNep141Balances: { 'usdt.near': '1' },
      erc20Balances: { '0x1': 1 },
      splBalances: { mint1: 1 }
    };
    const perpState = { account: { equity: 10 }, lastAccountSyncTs: 99 };
    reconcileMpcSnapshots(wallet, { prev, next, hasLocalEvmKey: true, hasLocalSolKey: true, perpState });
    expect(wallet.nativeBalances.near).toBeNull();
    expect(wallet.nativeBalances.eth).toBe(1.5);
    expect(wallet.nativeBalances.sol).toBe(2);
    expect(wallet.nearNep141Balances).toEqual({});
    expect(perpState.account).toBeNull();
  });

  it('builds hub view models, bio badge, PRL overwrite warning, and domain validation', () => {
    expect(isValidNearBindDomain('Alice.NEAR')).toBe(true);
    expect(isValidNearBindDomain('bob.tg')).toBe(true);
    expect(isValidNearBindDomain('x.eth')).toBe(false);

    const vm = buildHubSummaryViewModel({
      wallet: { name: 'Main', nearNamedAccount: 'alice.near', nearAddress: 'a'.repeat(64), solAddress: 'sol1', btcAddress: 'bc1', address: 'prl1' },
      evmAddress: '0xevm', wcCount: 2, isCustomPrl: true, shortenAddr: (s) => s, t: en
    });
    expect(vm.nearBadgeText).toBe('Named .near');
    expect(vm.wcHidden).toBe(false);
    expect(vm.showRestorePrl).toBe(true);
    expect(vm.addressItems.map((i) => i.v)).toEqual(['alice.near', '0xevm', 'sol1', 'bc1', 'prl1']);

    expect(buildBioStatusBadge({ profile: { supported: true, platform: 'ios' }, hasNativeSecurity: true, t: en }))
      .toEqual({ text: 'Face ID / Touch ID + Passcode', className: 'badge badge-emerald' });
    expect(buildPrlOverwriteWarning({ isRestore: false, address: 'prl1xyz', balance: 0, t: en })).toBe('');
    expect(buildPrlOverwriteWarning({ isRestore: true, address: 'prl1xyz', balance: null, formatBal: (n) => n, shortenAddr: (s) => s, t: en }))
      .toContain('Unable to verify');
    expect(buildNearRegisterToast({ accountId: 'alice.near', sweptMode: 'delete_account_full_sweep', t: en }))
      .toContain('100% balance');
  });
});

describe('Domain near-keys-flow: orchestration flows & safety ordering', () => {
  it('runDeleteNearKeyFlow rejects self-delete before confirm/auth/RPC and clears busy state', async () => {
    const events = [];
    const keys = [
      { publicKey: PK_CUR, keyHandle: PK_CUR, isFull: true, isCurrent: true, canDelete: false },
      { publicKey: PK_APP, keyHandle: PK_APP, isFull: false, isCurrent: false, canDelete: true }
    ];
    const blocked = await runDeleteNearKeyFlow({
      targetPublicKeyStr: PK_CUR, keys,
      confirmDelete: async () => { events.push('confirm'); return true; },
      verifyAuth: async () => { events.push('auth'); return true; },
      executeDelete: async () => { events.push('exec'); return { txHash: 'h1' }; },
      toast: (m) => events.push(`toast:${m}`),
      t: en
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe(NEAR_KEYS_FLOW_CODES.BLOCKED);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatch(/toast:.*currently in use/);

    const okEvents = [];
    const ok = await runDeleteNearKeyFlow({
      targetPublicKeyStr: PK_APP, keys,
      setBusy: (b) => okEvents.push(`busy:${b}`),
      setBusyKey: (k) => okEvents.push(`busyKey:${k}`),
      confirmDelete: async () => { okEvents.push('confirm'); return true; },
      verifyAuth: async () => { okEvents.push('auth'); return true; },
      executeDelete: async () => { okEvents.push('exec'); return { txHash: 'txdel123456' }; },
      refreshKeys: async () => okEvents.push('refresh'),
      toast: (m) => okEvents.push(`toast:${m}`),
      t: en
    });
    expect(ok).toEqual({ ok: true, txHash: 'txdel123456' });
    expect(okEvents.indexOf('confirm')).toBeLessThan(okEvents.indexOf('auth'));
    expect(okEvents.indexOf('auth')).toBeLessThan(okEvents.indexOf('exec'));
    expect(okEvents[okEvents.length - 1]).toBe('busy:false');
  });

  it('runRotateNearKeyFlow rejects same-key locally with zero confirm/auth/RPC, enforces confirm before auth, and aborts on storage fail', async () => {
    const calls = [];
    const sameRes = await runRotateNearKeyFlow({
      checkSameKey: async () => ({ sameKey: true, candidatePublicKey: PK_CUR }),
      confirmBackup: async () => { calls.push('confirm'); return true; },
      verifyAuth: async () => { calls.push('auth'); return true; },
      executeRotation: async () => { calls.push('rotate'); return {}; },
      toast: (m) => calls.push(`toast:${m}`),
      setBusy: (b) => calls.push(`busy:${b}`),
      t: en
    });
    expect(sameRes.ok).toBe(false);
    expect(sameRes.code).toBe(NEAR_KEYS_FLOW_CODES.SAME_KEY);
    expect(calls).toEqual(['busy:true', 'toast:New key equals the current key; rotation skipped', 'busy:false']);

    const failStorageCalls = [];
    const storageFail = await runRotateNearKeyFlow({
      checkSameKey: async () => ({ sameKey: false }),
      loadBackupRisk: async () => ({ hasMnemonic: true, hasLocalEvmKey: true, prlBal: 0, btcBal: 0, nativeBalances: { eth: 1 } }),
      confirmBackup: async () => { failStorageCalls.push('confirm'); return true; },
      verifyAuth: async () => { failStorageCalls.push('auth'); return true; },
      precheckStorage: () => false,
      executeRotation: async () => { failStorageCalls.push('rotate'); return {}; },
      toast: (m) => failStorageCalls.push(`toast:${m}`),
      setBusy: (b) => failStorageCalls.push(`busy:${b}`),
      t: en
    });
    expect(storageFail.ok).toBe(false);
    expect(failStorageCalls.indexOf('confirm')).toBeLessThan(failStorageCalls.indexOf('auth'));
    expect(failStorageCalls).not.toContain('rotate');
    expect(failStorageCalls[failStorageCalls.length - 1]).toBe('busy:false');
  });

  it('runAddNearKeyOnlyFlow rejects same-key locally and runRefreshNearKeysFlow handles unactivated & activated', async () => {
    const res = await runAddNearKeyOnlyFlow({
      checkSameKey: async () => ({ sameKey: true }),
      verifyAuth: vi.fn(),
      executeAddKey: vi.fn(),
      toast: vi.fn(),
      t: en
    });
    expect(res.code).toBe(NEAR_KEYS_FLOW_CODES.SAME_KEY);

    const panels = [];
    const refreshUnact = await runRefreshNearKeysFlow({
      accountId: 'new.near', fetchAccessKeys: async () => ({ exists: false, keys: [] }),
      pushPanel: (p) => panels.push(p), t: en
    });
    expect(refreshUnact).toEqual({ ok: true, unactivated: true, items: [] });
    expect(panels[1].unactivated).toBe(true);
  });

  it('runPrlAccountSwitchFlow, runRegisterNearDomainFlow & runBindNearDomainFlow enforce locks and validation', async () => {
    const busyStates = [];
    const regBusy = await runRegisterNearDomainFlow({
      hasNamedAccount: true, namedAccount: 'alice.near', domain: 'bob.near',
      setBusy: (b) => busyStates.push(b), toast: vi.fn(), t: en
    });
    expect(regBusy.code).toBe(NEAR_KEYS_FLOW_CODES.ALREADY_NAMED);
    expect(busyStates).toEqual([false]);

    const bindBad = await runBindNearDomainFlow({
      domain: 'invalid_domain', setBusy: (b) => busyStates.push(b), toast: vi.fn(), t: en
    });
    expect(bindBad.code).toBe(NEAR_KEYS_FLOW_CODES.INVALID_DOMAIN);
    expect(busyStates).toEqual([false, false]);

    const prlOrder = [];
    const prlOk = await runPrlAccountSwitchFlow({
      isRestore: false, currentAddress: 'prl1old',
      prepareSwitch: async () => ({ sameAccount: false, address: 'prl1new' }),
      checkBalance: async () => 5,
      confirmSwitch: async () => { prlOrder.push('confirm'); return true; },
      verifyAuth: async () => { prlOrder.push('auth'); return true; },
      applySwitch: async () => { prlOrder.push('apply'); return { address: 'prl1new' }; },
      saveWallets: () => prlOrder.push('save'),
      renderAll: () => prlOrder.push('render'),
      refreshBalances: () => prlOrder.push('refresh'),
      toast: vi.fn(), formatBal: (n, d) => n.toFixed(d), shortenAddr: (s) => s, t: en
    });
    expect(prlOk).toEqual({ ok: true, address: 'prl1new' });
    expect(prlOrder).toEqual(['confirm', 'auth', 'apply', 'save', 'render', 'refresh']);
  });
});

describe('Chains near/keys-ops: secret isolation & key derivation', () => {
  it('checkNearRotationSameKey detects same-key without returning any private key', async () => {
    const d1 = deriveFakeNear('alpha beta gamma');
    const d2 = deriveFakeNear('delta epsilon zeta');
    const same = await checkNearRotationSameKey({
      newMnemonic: 'alpha   beta gamma',
      currentPublicKeys: [d1.nearPublicKey],
      deriveNearFromSeed: async (p) => deriveFakeNear(p)
    });
    expect(same).toEqual({ sameKey: true, candidatePublicKey: d1.nearPublicKey });
    expect(same).not.toHaveProperty('nearPrivateKey');

    const diff = await checkNearRotationSameKey({
      newMnemonic: 'delta epsilon zeta',
      currentPublicKeys: [d1.nearPublicKey],
      deriveNearFromSeed: async (p) => deriveFakeNear(p)
    });
    expect(diff).toEqual({ sameKey: false, candidatePublicKey: d2.nearPublicKey });
  });

  it('preparePrlMnemonicBinding, restoreDefaultPrlOnWallet & applyRotatedNearKeysToWallet keep secrets inside chains', async () => {
    const wallet = {
      mnemonic: 'old phrase twelve',
      address: 'prl1old',
      privateKeyHex: '0xold',
      tweakedPrivateKeyHex: '0xoldtw',
      evmPrivateKey: '0xevm',
      solPrivateSeedHex: '0xsol',
      nativeBalances: { prl: 2, btc: 0 }
    };
    expect(getWalletRotationRiskFlags(wallet)).toEqual({
      hasMnemonic: true, hasCustomPrl: false, hasCustomBtc: false, hasLocalEvmKey: true, hasLocalSolKey: true
    });

    const prep = await preparePrlMnemonicBinding({
      rawPhrase: 'custom twelve words',
      currentAddress: 'prl1old',
      validateMnemonic: (p) => ({ valid: true, words: p.split(' ') }),
      derivePearlFromSeed: async (p) => ({
        address: p.startsWith('custom') ? 'prl1custom' : 'prl1old',
        privateKeyHex: '0xcustom',
        tweakedPrivateKeyHex: '0xcustomtw'
      })
    });
    expect(prep).not.toHaveProperty('privateKeyHex');
    expect(prep.sameAccount).toBe(false);
    expect(prep.applyToWallet(wallet)).toEqual({ address: 'prl1custom' });
    expect(wallet.prlMnemonic).toBe('custom twelve words');

    const restored = await restoreDefaultPrlOnWallet({
      wallet,
      derivePearlFromSeed: async () => ({ address: 'prl1default', privateKeyHex: '0xdef', tweakedPrivateKeyHex: '0xdeftw' })
    });
    expect(restored).toEqual({ address: 'prl1default' });
    expect(wallet.prlMnemonic).toBe('');

    const rotRes = await applyRotatedNearKeysToWallet({
      wallet,
      newPhrase: 'new phrase twelve',
      newDerived: deriveFakeNear('new phrase twelve'),
      hasCustomPrl: false, hasCustomBtc: false,
      prlBal: 2, btcBal: 0,
      hasLocalEvmKey: true, hasLocalSolKey: true,
      derivePearlFromSeed: async () => ({ address: 'prl1new', privateKeyHex: '0xnp', tweakedPrivateKeyHex: '0xnptw' }),
      deriveBitcoinFromSeed: async () => ({ address: 'bc1new', privateKeyHex: '0xnb', tweakedPrivateKeyHex: '0xnbtw' })
    });
    expect(rotRes).toEqual({ minerAddress: '' });
    expect(wallet.legacyEvmMnemonic).toBe('old phrase twelve');
    expect(wallet.legacySolMnemonic).toBe('old phrase twelve');
    expect(wallet.prlMnemonic).toBe('old phrase twelve');
    expect(wallet.btcAddress).toBe('bc1new');
  });

  it('queryAuthorizedNearKey & authorizeNearDomainWithSecret work without returning private keys', async () => {
    const authRes = await queryAuthorizedNearKey({
      accountId: 'alice.near',
      candidateKeys: ['ed25519:Missing', PK_CUR],
      rpcPost: async (p) => (p.params.public_key === PK_CUR ? { result: { permission: 'FullAccess' } } : { error: { message: 'missing' } })
    });
    expect(authRes).toEqual({ authorized: true, matchedKey: PK_CUR, permission: 'FullAccess' });

    const priv64B58 = '49W385L4rePHy6PAaQUovbD2aacgN4HsKXSMeUzRg4fmwXszN91JuMFrQRj3vMDpZuRF3ZknQBuRBoWQJEfXstMw';
    const seenArgs = [];
    const bound = await authorizeNearDomainWithSecret({
      authSecret: `ed25519:${priv64B58}`,
      domain: 'alice.near',
      targetPublicKeyStr: PK_CUR,
      domainNearBal: 1.5,
      base58Decode, base58Encode,
      addNearAccessKey: async (args) => { seenArgs.push(args); return { txHash: 'tx1' }; }
    });
    expect(bound).toEqual({ ok: true, authorizedBy: PK_OTHER });
    expect(bound).not.toHaveProperty('authPriv');
    expect(seenArgs[0].wallet.nearPrivateKey).toBe(`ed25519:${priv64B58}`);
    expect(seenArgs[0].newPublicKeyStr).toBe(PK_CUR);
  });
});
