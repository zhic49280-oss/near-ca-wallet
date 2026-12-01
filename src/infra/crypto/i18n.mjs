// Infra 层 · 密码学错误文案的中英双语桥。
// 说明：这是历史遗留的「读取 UI 语言」桥接（globalThis.state.currentLang），只为保持旧文案逐字不变；
// 与密码学计算无关，删除 src/parts 后应改为由调用方注入 translate(zh, en)。

export function isEnglishLocale() {
  return (
    typeof globalThis !== 'undefined' &&
    globalThis.state &&
    globalThis.state.currentLang === 'en'
  );
}

export function msg(zh, en) {
  return isEnglishLocale() ? en : zh;
}
