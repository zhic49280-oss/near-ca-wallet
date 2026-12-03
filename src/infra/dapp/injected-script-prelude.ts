// Infra 层 · 注入脚本片段 1/4：IIFE 头、near-selector manifest 的 4s fetch 兜底、桥接调用骨架。
// 逐字迁移自 src/dapp-browser.js 的 buildInjectedProviderScript 模板（已删除）。
const INJECTED_PRELUDE: string =
  `  if (typeof window === 'undefined') return;
  try { if (window.self !== window.top) return; } catch (_) { return; }
  if (window.__NEXUS_INJECTED__) return;
  window.__NEXUS_INJECTED__ = true;

  // Guard slow raw.githubusercontent.com manifest fetches so near-connect falls back to jsDelivr quickly
  try {
    if (typeof window.fetch === 'function' && typeof AbortController === 'function') {
      var _origWindowFetch = window.fetch;
      window.fetch = function (input, init) {
        var reqUrl = '';
        try {
          reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        } catch (_) {}
        var lowerUrl = String(reqUrl || '').toLowerCase();
        var isNearManifestSlowUrl = lowerUrl.indexOf('raw.githubusercontent.com/hot-dao/near-selector/') !== -1 &&
          lowerUrl.indexOf('manifest.json') !== -1;
        if (!isNearManifestSlowUrl) {
          return _origWindowFetch.apply(this, arguments);
        }
        var ctrl = new AbortController();
        var callerSignal = init && init.signal;
        var onCallerAbort = null;
        if (callerSignal) {
          if (callerSignal.aborted) {
            try { ctrl.abort(); } catch (_) {}
          } else if (typeof callerSignal.addEventListener === 'function') {
            onCallerAbort = function () {
              try { ctrl.abort(); } catch (_) {}
            };
            try { callerSignal.addEventListener('abort', onCallerAbort, { once: true }); } catch (_) {}
          }
        }
        var timerId = setTimeout(function () {
          try { ctrl.abort(new Error('Manifest fetch timeout')); } catch (_) {
            try { ctrl.abort(); } catch (__) {}
          }
        }, 4000);
        var nextInit = Object.assign({}, init || {}, { signal: ctrl.signal });
        var detachCaller = function () {
          clearTimeout(timerId);
          if (callerSignal && onCallerAbort && typeof callerSignal.removeEventListener === 'function') {
            try { callerSignal.removeEventListener('abort', onCallerAbort); } catch (_) {}
          }
        };
        try {
          return Promise.resolve(_origWindowFetch.call(this, input, nextInit)).then(function (res) {
            detachCaller();
            return res;
          }, function (err) {
            detachCaller();
            throw err;
          });
        } catch (syncErr) {
          detachCaller();
          return Promise.reject(syncErr);
        }
      };
    }
  } catch (_) {}`;

export default INJECTED_PRELUDE;
