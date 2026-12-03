// Infra 层 · 密码学错误文案的中英双语桥。
// 说明：这是历史遗留的「读取 UI 语言」桥接（globalThis.state.currentLang），只为保持旧文案逐字不变；
// 与密码学计算无关，删除 src/parts 后应改为由调用方注入 translate(zh, en)。
//
// 类型口径：`globalThis.state` 是运行期宿主注入的旧 UI 全局，这里只声明读取所需的最小形状；
// 返回值保持迁移前的原表达式（未注入 state 时仍是 falsy 的 undefined，而不是被强转成 false）。

interface LangStateLike {
  currentLang?: unknown;
}

export function isEnglishLocale(): boolean | undefined {
  const host = globalThis as unknown as { state?: LangStateLike };
  return typeof globalThis !== 'undefined' && host.state && host.state.currentLang === 'en';
}

export function msg(zh: string, en: string): string {
  return isEnglishLocale() ? en : zh;
}
