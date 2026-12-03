// Domain 层 · Send 失败文案的唯一口径（纯函数；i18n 函数与数字格式化由调用方注入）。
// 依赖规则：不 import UI / Chains / Infra；这里只把稳定 code + 参数翻译成用户可读文案。
// 余额不足必须带上「当前可用」，让用户知道差多少；绝不回落到只写“余额不足”。
//
// 类型口径：入参是外部注入的失败结果与格式化端口，只声明本函数真正读取的字段；
// 返回仍是同一段字符串，判定顺序与文案完全不变。

import { resolveSendGasSymbol } from './preflight.ts';

/** i18n 文案函数（en 可选，缺省时回落中文）。 */
export type Translate = (zh: string, en?: string) => string;

/** 失败结果里的参数包（各 code 只读取自己的键；其余键原样忽略）。 */
export interface SendFailureParams {
  gasSymbol?: string | null;
  symbol?: string | null;
  chain?: string | null;
  detail?: string | null;
  decimals?: number | string | null;
  count?: number | string | null;
  available?: number | string | null;
  gasReserve?: number | string | null;
  maxSpendableStr?: string | number | null;
  nativeBalance?: number | string | null;
  required?: number | string | null;
  [field: string]: unknown;
}

/** 失败结果（Domain 校验结果 / UI 执行守卫结果共用）。 */
export interface SendFailureResult {
  code?: string | null;
  params?: SendFailureParams | null;
  chain?: string | null;
  [field: string]: unknown;
}

/** 文案端口（i18n 与金额/手续费格式化；缺失时用默认实现）。 */
export interface SendFailurePorts {
  t?: Translate;
  formatBalance?: (value: unknown, decimals?: number) => string;
  formatGas?: (value: unknown, decimals?: number) => string;
  [field: string]: unknown;
}

const defaultTranslate: Translate = (zh) => zh;
const defaultFormatBalance = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(4) : '0.0000';
};
const defaultFormatGas = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(6) : '0.000000';
};

/**
 * 稳定错误码 → 用户文案。code 集合同时覆盖 Domain 校验结果与 UI 执行守卫结果。
 * ports: { t(zh,en), formatBalance(value,decimals?), formatGas(value,decimals?) }
 */
export function describeSendFailure(res: SendFailureResult = {}, ports: SendFailurePorts = {}): string {
  const t: Translate = typeof ports.t === 'function' ? ports.t : defaultTranslate;
  const formatBalance = typeof ports.formatBalance === 'function' ? ports.formatBalance : defaultFormatBalance;
  const formatGas = typeof ports.formatGas === 'function' ? ports.formatGas : defaultFormatGas;
  const p = (res && res.params) || {};
  const gasSym = p.gasSymbol || resolveSendGasSymbol(p.chain || res.chain || '');
  const symbol = p.symbol || '';

  switch (res && res.code) {
    case 'SEND_AMOUNT_INVALID':
    case 'SEND_AMOUNT_EMPTY':
    case 'SEND_AMOUNT_NON_POSITIVE':
      return t('请输入大于 0 的转账数量', 'Enter a positive amount');
    case 'SEND_AMOUNT_TOO_PRECISE':
      return t(`超出该代币精度（最多 ${p.decimals} 位小数）`, `Too many decimal places (max ${p.decimals})`);
    case 'SEND_RECIPIENT_EMPTY':
      return t('请输入收款地址', 'Enter recipient address');
    case 'SEND_RECIPIENT_UNRECOGNIZED':
      return t('无法识别地址格式，请核对', 'Unrecognized address format');
    case 'SEND_RECIPIENT_INVALID':
      return p.detail || t('地址校验和无效，请仔细核对大小写或字符', 'Address checksum invalid, please verify');
    case 'SEND_RECIPIENT_MULTIPLE':
      return t(
        `一次只能发送给一个收款地址（已识别 ${Number(p.count) || 0} 个）`,
        `Send to a single recipient (detected ${Number(p.count) || 0})`
      );
    case 'SEND_BALANCE_INSUFFICIENT':
      return `${symbol} ${t('余额不足', 'balance insufficient')} (${t('当前可用', 'available')}: ${formatBalance(p.available)}${symbol ? ` ${symbol}` : ''})`.trim();
    case 'SEND_GAS_INSUFFICIENT':
      return `${gasSym} ${t('网络手续费余额不足', 'network fee insufficient')}`;
    case 'SEND_NATIVE_GAS_INSUFFICIENT':
      return `${gasSym} ${t('网络手续费余额不足', 'network fee balance insufficient')} (${Number(p.nativeBalance || 0).toFixed(5)} < ${Number(p.required || 0)})`;
    case 'SEND_SOL_RENT_EXEMPT':
      return t(
        'Solana 账户剩余 SOL 低于免租阈值 (0.000891 SOL)，请点击「全部」或减少发送金额',
        'Remaining SOL would fall below rent-exempt minimum (0.000891 SOL). Tap Max or send less.'
      );
    case 'SEND_GAS_SPIKE':
      return String(p.maxSpendableStr || '0') === '0'
        ? t(
          `当前 ${gasSym} Gas 暴涨（需约 ${formatGas(p.gasReserve)} ${gasSym}），余额已不足支付手续费`,
          `${gasSym} gas spiked (~${formatGas(p.gasReserve)} ${gasSym}); balance cannot cover fee`
        )
        : t(
          `当前 ${gasSym} Gas 突然大幅上涨（需约 ${formatGas(p.gasReserve)} ${gasSym}），已超出自动微调范围，请重新确认金额`,
          `${gasSym} gas spiked sharply (~${formatGas(p.gasReserve)} ${gasSym}), exceeding safe auto-trim limit. Please re-confirm amount.`
        );
    case 'SEND_DUPLICATE_SUBMIT':
      return t('该笔转账刚刚已提交，请勿重复发送', 'This transfer was just submitted; please do not resend.');
    case 'SEND_IN_FLIGHT':
      return '';
    case 'SEND_MULTI_STAGE_BLOCKED':
      return t(
        '当前有一笔多段闪兑正在执行，请等待完成后再发起跨链发送',
        'A multi-step swap is in progress. Please wait for it to finish before sending cross-chain.'
      );
    case 'SEND_CROSS_ORIGIN_UNSUPPORTED':
    case 'SEND_CROSS_TOKEN_UNSUPPORTED':
      return t(
        '所选源链或代币暂不支持跨链直转，请使用闪兑',
        'Cross-chain send is unavailable for this source chain/token; please use Swap'
      );
    case 'SEND_CROSS_DEST_UNSUPPORTED':
      return t(
        '该代币暂不支持跨链直转到目标网络，请使用闪兑',
        'This token cannot be sent directly to the target network; please use Swap'
      );
    default:
      return '';
  }
}

/** Gas 预留提示条的入参（容器显隐仍由旧层负责）。 */
export interface SendGasFixTextParams {
  gasReserve?: number | string | null;
  gasSymbol?: string | null;
  maxSpendableStr?: string | number | null;
  symbol?: string | null;
  t?: Translate;
  formatBalance?: (value: unknown) => string;
  [field: string]: unknown;
}

/** Gas 预留提示条正文（容器显隐仍由旧层负责）。 */
export function formatSendGasFixText({
  gasReserve = 0,
  gasSymbol = '',
  maxSpendableStr = '0',
  symbol = '',
  t = defaultTranslate,
  formatBalance = defaultFormatGas
}: SendGasFixTextParams = {}): string {
  const tr: Translate = typeof t === 'function' ? t : defaultTranslate;
  const fmt = typeof formatBalance === 'function' ? formatBalance : defaultFormatGas;
  const gasText = fmt(gasReserve);
  const maxText = String(maxSpendableStr || '0');
  return tr(
    `需预留约 ${gasText} ${gasSymbol} Gas，最大可转 ${maxText} ${symbol}`,
    `Reserve ~${gasText} ${gasSymbol} for gas. Max: ${maxText} ${symbol}`
  );
}
