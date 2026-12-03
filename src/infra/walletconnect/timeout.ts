// Infra · WalletConnect SDK 调用的超时原语。
// 只负责「ms 内没完成就 reject」；错误文案由调用方注入（Infra 不做国际化，见 docs/DEVELOPMENT_GUIDE.md §3）。
//
// 类型口径：仅把 promise/ms/message 收窄成泛型；清定时器与 unref 的时机与迁移前一致。

/** 定时器 unref 端口（Node 的 Timeout 有 unref，浏览器返回 number）。 */
function unrefTimer(handle: unknown): void {
  if (handle && typeof (handle as { unref?: unknown }).unref === 'function') {
    (handle as { unref(): void }).unref();
  }
}

export function wcWithTimeout<T>(
  promise: Promise<T> | T,
  ms: number,
  message: unknown = 'WalletConnect operation timed out'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(String(message))), ms);
      unrefTimer(timer);
    })
  ]);
}
