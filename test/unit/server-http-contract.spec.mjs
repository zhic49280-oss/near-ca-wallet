// Infra · 静态服务 HTTP 契约（真实起服务 + 真实请求，无源码文本断言）。
//
// 取代原先三处「读 server.js 源码再 includes」：
//   - test/03-v2.1-v3.3.test.js · Cache-Control no-store / immutable
//   - test/07-v6.11-plus.test.js · /nearcom-proxy 路由与目标域
//   - test/09-dapp-browser.test.js · image/webp / image/jpeg 的 Content-Type
//   - test/27-full-audit-remediation.test.js · /solana-rpc 路由
// 这里把服务端挂到 127.0.0.1:0，断言响应状态/头，行为即目标。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** @type {import('node:http').Server} */
let server;
let port;

function request(pathname, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          })
        );
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

beforeAll(async () => {
  server = require('../../server.js');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('静态资源缓存策略', () => {
  it('未带 ?v= 的入口 HTML 必须 no-store', async () => {
    const res = await request('/');
    expect(res.status).toBe(200);
    expect(String(res.headers['cache-control'])).toContain('no-store');
    expect(String(res.headers['content-type'])).toContain('text/html');
  });

  it('带 ?v= 的静态资源必须一年 immutable', async () => {
    const res = await request('/style.css?v=9.9.9');
    expect(res.status).toBe(200);
    expect(String(res.headers['cache-control'])).toBe('public, max-age=31536000, immutable');
  });

  it('不带 ?v= 的同一资源不得被长期缓存', async () => {
    const res = await request('/style.css');
    expect(res.status).toBe(200);
    expect(String(res.headers['cache-control'])).not.toContain('immutable');
  });
});

describe('图片 MIME', () => {
  it('webp / jpg / png 返回正确 Content-Type', async () => {
    const webp = await request('/assets/icons/CBBTC.webp');
    expect(webp.status).toBe(200);
    expect(webp.headers['content-type']).toBe('image/webp');

    const jpg = await request('/assets/icons/HYPE.jpg');
    expect(jpg.status).toBe(200);
    expect(jpg.headers['content-type']).toBe('image/jpeg');

    const png = await request('/assets/icons/AAVE.png');
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
  });
});

describe('代理路由存在且先于静态兜底', () => {
  it('/solana-rpc 只接受 POST：GET 得到 405 而不是静态 404', async () => {
    const res = await request('/solana-rpc', { method: 'GET' });
    expect(res.status).toBe(405);
  });

  it('/nearcom-proxy 对非法 path 返回 400（SSRF 防护生效，路由已挂载）', async () => {
    const res = await request('/nearcom-proxy?path=//evil.com');
    expect(res.status).toBe(400);
  });

  it('/pearl-proxy 对 SSRF path 返回 400', async () => {
    const res = await request('/pearl-proxy?path=//evil.com');
    expect(res.status).toBe(400);
  });
});
