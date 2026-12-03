// Domain 层 · 旧分片 near-intents 的全量宿主编排（同步装配全部 8 个宿主）。
import { createBootIntentsHosts } from './intents-hosts-boot.mjs';
import { attachSwapIntentsHosts } from './intents-hosts-swap.mjs';

export { createBootIntentsHosts } from './intents-hosts-boot.mjs';

export function createIntentsHosts(opts = {}) {
  const hosts = createBootIntentsHosts(opts);
  return attachSwapIntentsHosts(hosts, opts.consts || {});
}
