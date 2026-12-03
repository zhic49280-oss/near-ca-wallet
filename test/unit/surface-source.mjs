// 测试辅助：F4 之后 src/parts 已删除，原分片文本整体并入 src/app/legacy/surface/<name>.mjs。
// 这些模块头部是迁移生成的 import（+ `const root = globalThis;`）、末尾是一行 export；
// 需要「在注入上下文中执行分片源码」的老测试用本函数去掉这两类模块语法，其余文本逐字保留。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
export const SURFACE_DIR = path.join(ROOT, 'src', 'app', 'legacy', 'surface');
// 已从 surface 层上提到 store 的出口面：测试仍按原分片文本执行（去 import/export），
// 因此这里把名字映射到新位置，断言与执行上下文完全不变。
const SURFACE_OVERRIDES = {
  state: path.join(ROOT, 'src', 'app', 'store', 'state-surface.mjs')
};
const EOL = new RegExp(String.fromCharCode(92) + 'r?' + String.fromCharCode(92) + 'n');
const BLOCK_MARKER = new RegExp('^' + String.fromCharCode(92) + 's*' + String.fromCharCode(92) + 's*' + String.fromCharCode(92) + '/{2} =+ .+ =+' + String.fromCharCode(92) + 's*$');

export function readSurfaceSource(name) {
  const src = fs.readFileSync(SURFACE_OVERRIDES[name] || path.join(SURFACE_DIR, name + '.mjs'), 'utf8');
  return src
    .split(EOL)
    .filter((line) => !/^import\s/.test(line))
    .filter((line) => !/^export\s*\{/.test(line))
    .join(String.fromCharCode(10));
}

// 按「分片块注释」切出一段：surface 模块按原分片顺序合并，块注释逐字保留。
export function readSurfaceSlice(name, marker) {
  const lines = readSurfaceSource(name).split(EOL);
  const start = lines.findIndex((line) => line.includes(marker));
  if (start < 0) throw new Error('surface slice marker not found: ' + name + ' / ' + marker);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (BLOCK_MARKER.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join(String.fromCharCode(10));
}
