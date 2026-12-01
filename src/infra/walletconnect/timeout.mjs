// Infra · WalletConnect SDK 调用的超时原语。
// 只负责「ms 内没完成就 reject」；错误文案由调用方注入（Infra 不做国际化，见 docs/DEVELOPMENT_GUIDE.md §3）。
export function wcWithTimeout(promise, ms, message = 'WalletConnect operation timed out') {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(String(message))), ms);
      if (timer && typeof timer.unref === 'function') timer.unref();
    })
  ]);
}
