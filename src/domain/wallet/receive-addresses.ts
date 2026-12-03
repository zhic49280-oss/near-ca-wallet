// Domain 层 · 收款地址视图模型（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；只接受 wallet 快照与 i18n 标签。

export const QTC_DEPOSIT_TTL_MS = 20 * 60 * 1000;

export const EVM_RECEIVE_ALIASES: readonly string[] = Object.freeze([
  'arc',
  'eth',
  'base',
  'arb',
  'op',
  'pol',
  'bsc',
  'hype',
  'hood',
  'avax'
]);

const EVM_ALIAS_SET: ReadonlySet<string> = new Set(EVM_RECEIVE_ALIASES);

/** 收款面板读取的钱包字段（只声明本模块用到的字段，其余字段由调用方原样持有）。 */
export interface ReceiveWalletLike {
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  evmPrivateKey?: string | null;
  evmAddress?: string | null;
  mpcEvmAddress?: string | null;
  solAddress?: string | null;
  btcAddress?: string | null;
  address?: string | null;
  qtcDepositAddress?: string | null;
  qtcDepositAddressAt?: number | string | null;
}

/** 已翻译的收款网络标签（Domain 不持有词典）。 */
export interface ReceiveNetworkLabels {
  btc?: string;
  prl?: string;
  qtc?: string;
}

/** 收款面板网络选项。 */
export interface ReceiveNetworkOption {
  key: string;
  label: string;
  addr: string;
}

/**
 * 把入口传入的网络 key 归一化成收款面板的 6 个网络。
 * EVM 家族（eth/base/arb/...）统一落到 evm。
 */
export function normalizeReceiveNetwork(rawKey: string | null | undefined = 'near'): string {
  const key = String(rawKey || 'near').trim().toLowerCase();
  return EVM_ALIAS_SET.has(key) ? 'evm' : key;
}

/** QTC 跨链收款地址是否过期；无地址或时间戳缺失都视为过期。 */
export function isQtcDepositExpired(wallet: ReceiveWalletLike | null | undefined, now: number = Date.now()): boolean {
  if (!wallet || !wallet.qtcDepositAddress) return true;
  const ts = Number(wallet.qtcDepositAddressAt || 0);
  return !ts || (Number(now) - ts) > QTC_DEPOSIT_TTL_MS;
}

function resolveEvmReceiveAddress(wallet: ReceiveWalletLike | null | undefined): string {
  if (!wallet) return '';
  return wallet.evmPrivateKey
    ? (wallet.evmAddress || wallet.mpcEvmAddress || '')
    : (wallet.mpcEvmAddress || wallet.evmAddress || '');
}

/**
 * 生成收款面板的网络选项。
 * labels 由调用方传入已翻译的 BTC/QTC 文案，Domain 不依赖 i18n 字典。
 */
export function resolveReceiveNetworkOptions(
  wallet: ReceiveWalletLike | null | undefined,
  { now = Date.now(), labels = {} }: { now?: number; labels?: ReceiveNetworkLabels } = {}
): ReceiveNetworkOption[] {
  if (!wallet) return [];
  return [
    {
      key: 'near',
      label: 'NEAR (.near)',
      addr: wallet.nearNamedAccount || wallet.nearAddress || ''
    },
    {
      key: 'evm',
      label: 'EVM (ETH / Base / ARB / OP / POL / BSC / Arc)',
      addr: resolveEvmReceiveAddress(wallet)
    },
    {
      key: 'sol',
      label: 'Solana (SOL)',
      addr: wallet.solAddress || ''
    },
    {
      key: 'btc',
      label: labels.btc || 'Bitcoin (BTC 主网)',
      addr: wallet.btcAddress || ''
    },
    {
      key: 'prl',
      label: labels.prl || 'Pearl (PRL 主网)',
      addr: wallet.address || ''
    },
    {
      key: 'qtc',
      label: labels.qtc || 'QTC (Quantus 跨链收款)',
      addr: isQtcDepositExpired(wallet, now) ? '' : (wallet.qtcDepositAddress || '')
    }
  ];
}

/** 当前选中的网络；找不到时回落到第一个选项。 */
export function getActiveReceiveOption(
  options: readonly ReceiveNetworkOption[] | null | undefined,
  selectedNetwork: string | null | undefined
): ReceiveNetworkOption | null {
  if (!Array.isArray(options) || options.length === 0) return null;
  return options.find((option) => option.key === selectedNetwork) || options[0];
}

/** 当前选项是否可以复制（空地址与过期 QTC 都不可复制）。 */
export function canCopyReceiveAddress(
  option: ReceiveNetworkOption | null | undefined,
  wallet: ReceiveWalletLike | null | undefined,
  now: number = Date.now()
): boolean {
  if (!option) return false;
  const addr = String(option.addr || '').trim();
  if (!addr || addr === '--') return false;
  if (option.key === 'qtc' && isQtcDepositExpired(wallet, now)) return false;
  return true;
}
