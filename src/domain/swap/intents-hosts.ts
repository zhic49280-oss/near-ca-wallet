// Domain 层 · 旧分片 near-intents 的全量宿主编排（同步装配全部 8 个宿主）。
import { createBootIntentsHosts } from './intents-hosts-boot.ts';
import { attachSwapIntentsHosts } from './intents-hosts-swap.ts';

export { createBootIntentsHosts } from './intents-hosts-boot.ts';

export function createIntentsHosts(opts: { consts?: Record<string, unknown>; [field: string]: unknown } = {}): Record<string, unknown> {
  const hosts = createBootIntentsHosts(opts);
  return attachSwapIntentsHosts(hosts, opts.consts || {}) as Record<string, unknown>;
}
