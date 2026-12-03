/**
 * Chains · Hyperliquid 链适配器（唯一对外接口）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra；所有外部能力（ethers / typed-data 签名器 / HTTP）
 * 由构造参数注入，缺省读宿主全局（过渡期浏览器契约）。
 */
import * as constants from './constants.ts';
import { msgpackEncode } from './msgpack.ts';
import { createHyperliquidSigning } from './signing.ts';
import { createHyperliquidTransport } from './transport.ts';
import type { HlRequestJson, HlTranslate } from './transport.ts';
import type { HlContractsPort, HlEthersLike } from './signing.ts';

/** 适配器构造参数：所有外部能力都可注入（缺省读宿主全局 / 同层 Infra）。 */
export interface HyperliquidAdapterOptions {
  requestJson?: HlRequestJson | null;
  getEthers?: (() => HlEthersLike | null) | undefined;
  getContracts?: (() => HlContractsPort | null) | undefined;
  translate?: HlTranslate | undefined;
}

export function createHyperliquidChainAdapter({
  requestJson = null,
  getEthers = undefined,
  getContracts = undefined,
  translate = undefined
}: HyperliquidAdapterOptions = {}) {
  const signing = createHyperliquidSigning({ getEthers, getContracts, translate });
  const transport = createHyperliquidTransport({ requestJson });

  return {
    ...constants,
    msgpackEncode,
    ...signing,
    ...transport
  };
}
