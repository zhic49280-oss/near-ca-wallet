import { JUPITER_BASE_URL } from '../../shared/endpoints.ts';
// Chains 层 · Solana Jupiter Trigger V1 限价单（lite-api.jup.ag/trigger/v1）。
//
// 职责：代币可挂单资格、createOrder/cancelOrder、签名与广播、签名状态轮询与确认、挂单读取。
// 私钥只在这里交给链签名器（contracts 宿主）；HTTP 走注入的 requestJson（Infra），文案走注入的 errors。
export const SOL_LIMIT_MIN_USD = 5;
export const SOL_LIMIT_RENT_SOL = 0.0025;
export const SOL_LIMIT_GAS_RESERVE = 0.005;
import { SOL_NATIVE_MINT, SPL_TOKEN_2022_PROGRAM_ID } from '../../shared/assets.ts';
export { SOL_NATIVE_MINT, SPL_TOKEN_2022_PROGRAM_ID };

const JUPITER_BASE_URL_RESOLVED = (typeof globalThis !== 'undefined' && (globalThis as unknown as { NEXUS_JUPITER_BASE_URL?: string }).NEXUS_JUPITER_BASE_URL) || JUPITER_BASE_URL;
export const JUPITER_TRIGGER_URL = `${JUPITER_BASE_URL_RESOLVED}/trigger/v1`;

/** 注入的 HTTP 响应（Infra requestJson 的形状）。 */
export interface SolanaTriggerResponse {
  ok?: boolean;
  status?: number;
  data?: SolanaTriggerData | null;
  error?: unknown;
  [field: string]: unknown;
}

/** Jupiter Trigger 响应体（只声明本模块读取的字段）。 */
export interface SolanaTriggerData {
  transaction?: string;
  requestId?: string;
  order?: string;
  orders?: unknown[];
  status?: unknown;
  error?: unknown;
  message?: unknown;
  signature?: string;
  txid?: string;
  [field: string]: unknown;
}

/** 注入的 HTTP 端口。 */
export type SolanaTriggerRequestJson = (
  url: string,
  options: Record<string, unknown>,
  timeoutMs?: number
) => Promise<SolanaTriggerResponse | null>;

/** 注入的钱包对象（只声明本模块读写的字段）。 */
export interface SolanaLimitWallet {
  solAddress?: string;
  solPrivateSeedHex?: string | null;
  splBalances?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** 注入的链宿主端口（签名 / 广播 / 确认 / 余额）。 */
export interface SolanaLimitContracts {
  fromBaseUnits?(base: unknown, decimals: unknown): string;
  signSolanaBase64Tx(
    base64Tx: string,
    seedHex: string | null,
    wallet: SolanaLimitWallet,
    path: string
  ): Promise<{ txBytes: Uint8Array; signedBase64: string }>;
  waitForSolanaTxConfirmation?(txSig: string, timeoutMs: number): Promise<unknown>;
  callSolanaRpc(method: string, params: unknown[], timeoutMs?: number): Promise<unknown>;
  ensureWalletSigningKeysAsync(wallet: SolanaLimitWallet): Promise<SolanaLimitWallet>;
  resolveWalletChainBalance(wallet: SolanaLimitWallet, chain: string): unknown;
  [field: string]: unknown;
}

/** 注入的错误工厂（Domain 侧 LIMIT_* 文案）。 */
export interface SolanaLimitErrors {
  create(code: string, params?: Record<string, unknown>): Error;
}

/** 注入的 crypto 引擎（提取首签 base58 用）。 */
export interface SolanaLimitCryptoEngine {
  base58Encode?(bytes: Uint8Array): string;
  [field: string]: unknown;
}

/** 代币注册表条目（只声明本模块判定字段）。 */
export interface SolanaLimitToken {
  blockchain?: unknown;
  contractAddress?: unknown;
  hasTransferFee?: unknown;
  extensions?: { transferFeeConfig?: unknown } | null;
  tags?: unknown[];
  tokenProgram?: unknown;
  verified?: unknown;
  [field: string]: unknown;
}

/** `createSolanaLimitOrders` 依赖。 */
export interface SolanaLimitOrdersDeps {
  getContracts?: () => SolanaLimitContracts | null;
  requestJson?: SolanaTriggerRequestJson | null;
  getCryptoEngine?: () => SolanaLimitCryptoEngine | null;
  errors?: SolanaLimitErrors | null;
}

/** 已签名执行的返回。 */
export interface SolanaTriggerExecResult {
  ok: boolean;
  txHash: unknown;
  explorerUrl: string;
}

export function createSolanaLimitOrders(deps: SolanaLimitOrdersDeps = {}) {
  const getContracts = () => (typeof deps.getContracts === 'function' ? deps.getContracts() : null) || null;
  const requestJson = typeof deps.requestJson === 'function' ? deps.requestJson : null;
  const getCryptoEngine = typeof deps.getCryptoEngine === 'function' ? deps.getCryptoEngine : () => null;
  const errors = deps.errors || null;

  function fail(code: string, params?: Record<string, unknown>): Error {
    if (!errors || typeof errors.create !== 'function') throw new Error(`LIMIT_ERRORS_UNAVAILABLE:${code}`);
    return errors.create(code, params);
  }

  function fromBaseUnits(baseStr: unknown, decimals: unknown): string {
    const contracts = getContracts();
    if (contracts && typeof contracts.fromBaseUnits === 'function') return contracts.fromBaseUnits(baseStr, decimals);
    const dec = Number(decimals) || 0;
    const raw = String(baseStr || '0').trim();
    if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
    if (dec === 0) return raw.replace(/^0+/, '') || '0';
    const padded = raw.padStart(dec + 1, '0');
    const idx = padded.length - dec;
    const whole = padded.slice(0, idx).replace(/^0+/, '') || '0';
    const frac = padded.slice(idx).replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole;
  }

  function fetchJson(url: string, options: Record<string, unknown> = {}, timeoutMs?: number): Promise<SolanaTriggerResponse | null> {
    if (!requestJson) return Promise.reject(new Error('fetch API unavailable'));
    return requestJson(url, options, timeoutMs);
  }

  function isSolanaTokenEligibleForLimit(token: SolanaLimitToken | null | undefined): boolean {
    if (!token || String(token.blockchain || '').toLowerCase() !== 'sol') return false;
    const mint = String(token.contractAddress || '').trim();
    if (!mint || mint.length < 32) return false;
    if (token.hasTransferFee === true || (token.extensions && token.extensions.transferFeeConfig)) return false;
    if (Array.isArray(token.tags) && token.tags.some((tg) => /transfer-?fee|tax/i.test(String(tg)))) return false;
    if (token.tokenProgram === SPL_TOKEN_2022_PROGRAM_ID && !token.verified) return false;
    return true;
  }

  async function executeSignedJupiterTriggerTx({
    wallet,
    base64Tx,
    requestId
  }: { wallet: SolanaLimitWallet; base64Tx: string; requestId: string }): Promise<SolanaTriggerExecResult> {
    const contracts = getContracts() as SolanaLimitContracts;
    const { txBytes, signedBase64 } = await contracts.signSolanaBase64Tx(
      base64Tx,
      wallet.solPrivateSeedHex || null,
      wallet,
      'solana-1'
    );
    let candidateSig = '';
    try {
      const cryptoEngine = getCryptoEngine();
      if (txBytes && txBytes.length > 65 && cryptoEngine && typeof cryptoEngine.base58Encode === 'function') {
        const lenBytes = txBytes[0] < 0x80 ? 1 : 2;
        const sig0 = txBytes.slice(lenBytes, lenBytes + 64);
        if (sig0.some((b) => b !== 0)) candidateSig = cryptoEngine.base58Encode(sig0);
      }
    } catch (_) { /* 签名提取失败不影响主流程 */ }

    const execRes = await fetchJson(`${JUPITER_TRIGGER_URL}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, signedTransaction: signedBase64 })
    }, 15_000).catch((err) => ({ ok: false, status: 0, data: null, error: err && (err as { message?: unknown }).message }));

    if (execRes && execRes.ok && execRes.data) {
      const statusLower = String(execRes.data.status || '').toLowerCase();
      if (statusLower === 'failed' || (execRes.data.error && statusLower !== 'success')) {
        throw new Error((execRes.data.error as string) || (execRes.data.message as string) || 'Jupiter Trigger execution failed');
      }
      if (statusLower === 'success' || (!execRes.data.error && execRes.data.signature)) {
        const txHash = execRes.data.signature || execRes.data.txid || '';
        return { ok: true, txHash, explorerUrl: txHash ? `https://solscan.io/tx/${txHash}` : '' };
      }
    }

    if (execRes && Number(execRes.status) >= 400 && Number(execRes.status) < 500) {
      const msg = (execRes.data && (execRes.data.error || execRes.data.message)) || `Jupiter Trigger execute HTTP ${execRes.status}`;
      throw new Error(String(msg));
    }

    const confirmSolTxOrThrow = async (txSig: string, timeoutMs = 45_000) => {
      if (typeof contracts.waitForSolanaTxConfirmation === 'function') {
        const st = await contracts.waitForSolanaTxConfirmation(txSig, timeoutMs) as { err?: unknown; meta?: { err?: unknown } | null } | null;
        if (!st || st.err || (st.meta && st.meta.err)) {
          throw fail(!st ? 'SOL_CONFIRM_TIMEOUT' : 'SOL_TX_FAILED', { tx: txSig });
        }
        return st;
      }
      const stRes = await contracts.callSolanaRpc('getSignatureStatuses', [[txSig], { searchTransactionHistory: true }], 5000).catch(() => null);
      const stVal = stRes ? (stRes as { value?: Array<{ err?: unknown; confirmationStatus?: unknown } | null> }).value : null;
      const stFirst = stVal && stVal[0];
      if (stFirst && stFirst.err) throw fail('SOL_TX_FAILED', { tx: txSig });
      if (!stFirst || (stFirst.confirmationStatus !== 'confirmed' && stFirst.confirmationStatus !== 'finalized')) {
        throw fail('SOL_TX_UNCONFIRMED', { tx: txSig });
      }
      return stFirst;
    };

    if (candidateSig) {
      const stRes = await contracts.callSolanaRpc('getSignatureStatuses', [[candidateSig], { searchTransactionHistory: true }], 5000).catch(() => null);
      const stVal = stRes ? (stRes as { value?: Array<{ err?: unknown; confirmationStatus?: unknown } | null> }).value : null;
      const stFirst = stVal && stVal[0];
      if (stFirst && stFirst.err) throw fail('SOL_TX_FAILED', { tx: candidateSig });
      if (stFirst && !stFirst.err && (stFirst.confirmationStatus === 'confirmed' || stFirst.confirmationStatus === 'finalized')) {
        return { ok: true, txHash: candidateSig, explorerUrl: `https://solscan.io/tx/${candidateSig}` };
      }
    }

    try {
      const txHash = await contracts.callSolanaRpc(
        'sendTransaction',
        [signedBase64, { encoding: 'base64', skipPreflight: false, maxRetries: 3 }],
        15_000
      );
      await confirmSolTxOrThrow(String(txHash), 45_000);
      return { ok: true, txHash, explorerUrl: `https://solscan.io/tx/${txHash}` };
    } catch (rpcErr) {
      if (candidateSig && /already\s*processed/i.test(String((rpcErr as { message?: unknown } | null)?.message || ''))) {
        const stRes = await contracts.callSolanaRpc('getSignatureStatuses', [[candidateSig], { searchTransactionHistory: true }], 5000).catch(() => null);
        const stVal = stRes ? (stRes as { value?: Array<{ err?: unknown; confirmationStatus?: unknown } | null> }).value : null;
        const stFirst = stVal && stVal[0];
        if (stFirst && stFirst.err) throw fail('SOL_TX_FAILED', { tx: candidateSig });
        if (stFirst && !stFirst.err) {
          if (stFirst.confirmationStatus === 'processed') await confirmSolTxOrThrow(candidateSig, 15_000);
          return { ok: true, txHash: candidateSig, explorerUrl: `https://solscan.io/tx/${candidateSig}` };
        }
      }
      throw rpcErr;
    }
  }

  async function placeSolanaLimitOrder({
    wallet,
    inputMint,
    outputMint,
    makingAmount,
    takingAmount,
    expiredAt = null,
    inputUsdValue = null,
    sellBalance = null,
    sellDecimals = 9,
    sellSymbol = 'TOKEN'
  }: {
    wallet?: SolanaLimitWallet | null;
    inputMint?: unknown;
    outputMint?: unknown;
    makingAmount?: unknown;
    takingAmount?: unknown;
    expiredAt?: unknown;
    inputUsdValue?: unknown;
    sellBalance?: unknown;
    sellDecimals?: number;
    sellSymbol?: string;
  } = {}) {
    const contracts = getContracts();
    if (!contracts) throw new Error('Chain contracts module unavailable');
    if (!wallet) throw fail('WALLET_REQUIRED');
    if (!inputMint || !outputMint || inputMint === outputMint) throw fail('SOL_DISTINCT_TOKENS');
    const makeStr = String(makingAmount || '0').trim();
    const takeStr = String(takingAmount || '0').trim();
    if (!/^\d+$/.test(makeStr) || BigInt(makeStr) <= 0n || !/^\d+$/.test(takeStr) || BigInt(takeStr) <= 0n) {
      throw fail('LIMIT_AMOUNT_INVALID');
    }

    if (inputUsdValue !== null && inputUsdValue !== undefined && Number(inputUsdValue) < SOL_LIMIT_MIN_USD) {
      throw fail('SOL_BELOW_MIN_USD', { minUsd: SOL_LIMIT_MIN_USD });
    }

    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const maker = resolvedWallet.solAddress;
    if (!maker) throw fail('SOL_ADDRESS_UNAVAILABLE');

    const humanSell = Number(fromBaseUnits(makeStr, sellDecimals));
    const isNativeSol = inputMint === SOL_NATIVE_MINT;
    if (isNativeSol) {
      const solAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'sol') || 0);
      if (solAvail + 1e-9 < humanSell + SOL_LIMIT_GAS_RESERVE) {
        throw fail('SOL_NATIVE_INSUFFICIENT', { reserve: SOL_LIMIT_GAS_RESERVE, available: solAvail.toFixed(4) });
      }
    } else {
      const tokBal = sellBalance !== null && sellBalance !== undefined
        ? Number(sellBalance)
        : Number((resolvedWallet.splBalances && resolvedWallet.splBalances[String(inputMint)]) || 0);
      if (!Number.isFinite(tokBal) || tokBal < humanSell) {
        throw fail('SELL_BALANCE_INSUFFICIENT', { symbol: sellSymbol, available: tokBal.toFixed(6) });
      }
      const solAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'sol') || 0);
      if (solAvail < SOL_LIMIT_GAS_RESERVE) {
        throw fail('SOL_RENT_INSUFFICIENT', { reserve: SOL_LIMIT_GAS_RESERVE, available: solAvail.toFixed(4) });
      }
    }

    const params: Record<string, unknown> = { makingAmount: makeStr, takingAmount: takeStr };
    if (expiredAt && Number(expiredAt) > Math.floor(Date.now() / 1000)) {
      params.expiredAt = String(Math.floor(Number(expiredAt)));
    }

    const createRes = await fetchJson(`${JUPITER_TRIGGER_URL}/createOrder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inputMint,
        outputMint,
        maker,
        payer: maker,
        params,
        computeUnitPrice: 'auto'
      })
    }, 12_000) as SolanaTriggerResponse;

    if (!createRes.ok || !createRes.data || !createRes.data.transaction || !createRes.data.requestId) {
      const errMsg = (createRes.data && (createRes.data.error || createRes.data.message)) || `Jupiter Trigger HTTP ${createRes.status}`;
      throw new Error(String(errMsg));
    }

    const execOut = await executeSignedJupiterTriggerTx({
      wallet: resolvedWallet,
      base64Tx: createRes.data.transaction,
      requestId: createRes.data.requestId
    });
    return {
      ok: true,
      chain: 'sol',
      orderPubkey: createRes.data.order || '',
      txHash: execOut.txHash,
      explorerUrl: execOut.explorerUrl
    };
  }

  async function fetchSolanaLimitOrders(owner: unknown) {
    const addr = String(owner || '').trim();
    if (!addr) return { active: [], history: [] };
    const [actRes, histRes] = await Promise.all([
      fetchJson(`${JUPITER_TRIGGER_URL}/getTriggerOrders?user=${encodeURIComponent(addr)}&orderStatus=active`, {}, 8000).catch(() => null),
      fetchJson(`${JUPITER_TRIGGER_URL}/getTriggerOrders?user=${encodeURIComponent(addr)}&orderStatus=history`, {}, 8000).catch(() => null)
    ]);
    const actBad = !actRes || !actRes.ok;
    const histBad = !histRes || !histRes.ok;
    if (actBad && histBad) {
      return {
        active: [],
        history: [],
        unavailable: true,
        error: fail('SOL_UPSTREAM_UNAVAILABLE').message
      };
    }
    const actOrders = actRes && actRes.data && actRes.data.orders;
    const histOrders = histRes && histRes.data && histRes.data.orders;
    return {
      active: Array.isArray(actOrders) ? actOrders : [],
      history: Array.isArray(histOrders) ? histOrders : []
    };
  }

  async function cancelSolanaLimitOrder({ wallet, orderPubkey }: { wallet?: SolanaLimitWallet | null; orderPubkey?: unknown } = {}) {
    const contracts = getContracts();
    if (!contracts || !wallet) throw fail('WALLET_REQUIRED');
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const maker = resolvedWallet.solAddress;
    if (!maker || !orderPubkey) throw fail('CANCEL_PARAMS_INVALID');
    const solAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'sol') || 0);
    if (solAvail < 0.001) throw fail('SOL_GAS_INSUFFICIENT');

    const cancelRes = await fetchJson(`${JUPITER_TRIGGER_URL}/cancelOrder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maker, order: String(orderPubkey), computeUnitPrice: 'auto' })
    }, 12_000) as SolanaTriggerResponse;

    if (!cancelRes.ok || !cancelRes.data || !cancelRes.data.transaction || !cancelRes.data.requestId) {
      const errMsg = (cancelRes.data && (cancelRes.data.error || cancelRes.data.message)) || `Jupiter Cancel HTTP ${cancelRes.status}`;
      throw new Error(String(errMsg));
    }

    return executeSignedJupiterTriggerTx({
      wallet: resolvedWallet,
      base64Tx: cancelRes.data.transaction,
      requestId: cancelRes.data.requestId
    });
  }

  return {
    JUPITER_TRIGGER_URL,
    SOL_LIMIT_MIN_USD,
    SOL_LIMIT_RENT_SOL,
    SOL_LIMIT_GAS_RESERVE,
    SOL_NATIVE_MINT,
    isSolanaTokenEligibleForLimit,
    placeSolanaLimitOrder,
    fetchSolanaLimitOrders,
    cancelSolanaLimitOrder
  };
}
