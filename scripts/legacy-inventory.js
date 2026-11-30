'use strict';

/**
 * Legacy inventory：把 src/parts 的 43+ 个分片盘成可排序的矩阵。
 * 目的：迁移前知道“哪个符号被谁用、哪个 DOM id / storage key / 全局变量属于哪个功能”，
 * 避免靠人读 5 万行猜依赖。
 *
 * 运行：node scripts/legacy-inventory.js
 * 输出：docs/legacy-inventory.json、docs/LEGACY_INVENTORY.md
 * 说明：这是静态近似分析（正则 + 标识符计数），不是 AST 编译器；用于排期和风险评估，不用于证明正确性。
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PARTS_DIR = path.join(ROOT_DIR, 'src', 'parts');
const DOCS_DIR = path.join(ROOT_DIR, 'docs');

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.part.js')) out.push(full);
  }
  return out;
}

function uniq(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function matchAll(content, regex) {
  const out = [];
  let match;
  regex.lastIndex = 0;
  while ((match = regex.exec(content)) !== null) {
    out.push(match[1]);
    if (match.index === regex.lastIndex) regex.lastIndex += 1;
  }
  return out;
}

function countMatches(content, regex) {
  const matches = content.match(regex);
  return matches ? matches.length : 0;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toRel(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

function isUsefulDomId(value) {
  const id = String(value || '').trim();
  if (!id || id.length < 2 || id.length > 80) return false;
  if (id.includes('${') || /[\s<>"'`]/.test(id)) return false;
  if (/^paint\d+_linear/i.test(id)) return false;
  return true;
}

function collectDefinitions(content) {
  const defs = [];
  const functionRe = /^\s{2}(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm;
  const varRe = /^\s{2}(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm;
  for (const name of matchAll(content, functionRe)) defs.push({ name, kind: 'function' });
  for (const name of matchAll(content, varRe)) defs.push({ name, kind: 'var' });
  return defs;
}

function collectTokens(content) {
  const tokens = new Map();
  const re = /[A-Za-z_$][\w$]*/g;
  let match;
  while ((match = re.exec(content)) !== null) {
    const token = match[0];
    tokens.set(token, (tokens.get(token) || 0) + 1);
  }
  return tokens;
}

function collectUrls(content) {
  return uniq(matchAll(content, /https?:\/\/[^\s'"`)\]}]+/g));
}

function main() {
  const files = walk(PARTS_DIR).sort();
  if (files.length === 0) {
    console.error('No src/parts/*.part.js files found.');
    process.exit(1);
  }

  const fileData = files.map((absPath) => {
    const relPath = toRel(absPath);
    const content = fs.readFileSync(absPath, 'utf8');
    const group = relPath.split('/')[2] || 'unknown';
    const definitions = collectDefinitions(content);
    return {
      path: relPath,
      group,
      bytes: Buffer.byteLength(content, 'utf8'),
      lines: content.split(/\r?\n/).length,
      definitions,
      defNames: uniq(definitions.map((d) => d.name)),
      domIds: uniq([
        ...matchAll(content, /id=["']([^"']+)["']/g),
        ...matchAll(content, /getElementById\(\s*['"]([^'"]+)['"]/g),
        ...matchAll(content, /(?:^|[^A-Za-z0-9_$])\$\(\s*['"]([^'"]+)['"]/g),
        ...matchAll(content, /querySelector(?:All)?\(\s*['"]#([^'"\s>]+)['"]/g)
      ]).filter(isUsefulDomId),
      storageKeys: uniq([
        ...matchAll(content, /localStorage\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g),
        ...matchAll(content, /^\s{2}(?:const|let|var)\s+([A-Z0-9_]*STORAGE_KEY[A-Z0-9_]*)\s*=\s*['"]([^'"]+)['"]/gm)
      ].flatMap((item) => (Array.isArray(item) ? item : [item]))),
      declaredStorageConstants: uniq(matchAll(content, /^\s{2}(?:const|let|var)\s+[A-Z0-9_]*STORAGE_KEY[A-Z0-9_]*\s*=\s*['"]([^'"]+)['"]/gm)),
      globals: uniq([
        ...matchAll(content, /window\.([A-Za-z_$][\w$]*)/g),
        ...matchAll(content, /globalThis\.([A-Za-z_$][\w$]*)/g)
      ]),
      urls: collectUrls(content),
      fetchCalls: countMatches(content, /\bfetch\s*\(/g),
      websockets: countMatches(content, /new\s+WebSocket\s*\(/g),
      innerHtmlWrites: countMatches(content, /\.innerHTML\s*=|insertAdjacentHTML\s*\(/g),
      evalCalls: countMatches(content, /\beval\s*\(|new\s+Function\s*\(/g),
      tokens: collectTokens(content)
    };
  });

  const defsByName = new Map();
  for (const file of fileData) {
    for (const name of file.defNames) {
      if (!defsByName.has(name)) defsByName.set(name, []);
      defsByName.get(name).push(file.path);
    }
  }

  const sharedSymbols = [];
  for (const [name, definedIn] of defsByName.entries()) {
    if (name.length < 3) continue;
    let count = 0;
    const referencingFiles = new Set();
    for (const file of fileData) {
      if (definedIn.includes(file.path)) continue;
      const hit = file.tokens.get(name) || 0;
      if (hit > 0) {
        count += hit;
        referencingFiles.add(file.path);
      }
    }
    if (count > 0) {
      sharedSymbols.push({
        name,
        definedIn,
        referenceCount: count,
        referencingFileCount: referencingFiles.size,
        referencingFiles: Array.from(referencingFiles).sort()
      });
    }
  }
  sharedSymbols.sort((a, b) => b.referencingFileCount - a.referencingFileCount || b.referenceCount - a.referenceCount);

  const domIdUsage = new Map();
  const storageKeyUsage = new Map();
  const globalUsage = new Map();
  for (const file of fileData) {
    for (const id of file.domIds) {
      if (!domIdUsage.has(id)) domIdUsage.set(id, new Set());
      domIdUsage.get(id).add(file.path);
    }
    for (const key of file.declaredStorageConstants) {
      if (!storageKeyUsage.has(key)) storageKeyUsage.set(key, new Set());
      storageKeyUsage.get(key).add(file.path);
    }
    for (const name of file.globals) {
      if (!globalUsage.has(name)) globalUsage.set(name, new Set());
      globalUsage.get(name).add(file.path);
    }
  }

  const topShared = sharedSymbols.slice(0, 40).map((item) => ({
    ...item,
    definedIn: item.definedIn.slice(0, 4)
  }));

  const topDomIds = Array.from(domIdUsage.entries())
    .map(([id, set]) => ({ id, fileCount: set.size, files: Array.from(set).sort().slice(0, 4) }))
    .sort((a, b) => b.fileCount - a.fileCount || a.id.localeCompare(b.id))
    .slice(0, 40);

  const topStorageKeys = Array.from(storageKeyUsage.entries())
    .map(([key, set]) => ({ key, fileCount: set.size, files: Array.from(set).sort().slice(0, 4) }))
    .sort((a, b) => b.fileCount - a.fileCount || a.key.localeCompare(b.key))
    .slice(0, 30);

  const topGlobals = Array.from(globalUsage.entries())
    .map(([name, set]) => ({ name, fileCount: set.size, files: Array.from(set).sort().slice(0, 4) }))
    .sort((a, b) => b.fileCount - a.fileCount || a.name.localeCompare(b.name))
    .slice(0, 30);

  const groupSummary = new Map();
  for (const file of fileData) {
    if (!groupSummary.has(file.group)) {
      groupSummary.set(file.group, {
        group: file.group,
        files: 0,
        lines: 0,
        definitions: 0,
        domIds: 0,
        storageKeys: 0,
        innerHtmlWrites: 0,
        fetchCalls: 0,
        websockets: 0
      });
    }
    const g = groupSummary.get(file.group);
    g.files += 1;
    g.lines += file.lines;
    g.definitions += file.defNames.length;
    g.domIds += file.domIds.length;
    g.storageKeys += file.declaredStorageConstants.length;
    g.innerHtmlWrites += file.innerHtmlWrites;
    g.fetchCalls += file.fetchCalls;
    g.websockets += file.websockets;
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    root: 'src/parts',
    totalFiles: fileData.length,
    totalLines: fileData.reduce((sum, f) => sum + f.lines, 0),
    totalBytes: fileData.reduce((sum, f) => sum + f.bytes, 0),
    totalDefinitions: fileData.reduce((sum, f) => sum + f.defNames.length, 0),
    totalDomIds: fileData.reduce((sum, f) => sum + f.domIds.length, 0),
    totalStorageKeys: fileData.reduce((sum, f) => sum + f.declaredStorageConstants.length, 0),
    totalInnerHtmlWrites: fileData.reduce((sum, f) => sum + f.innerHtmlWrites, 0),
    totalFetchCalls: fileData.reduce((sum, f) => sum + f.fetchCalls, 0),
    totalWebsockets: fileData.reduce((sum, f) => sum + f.websockets, 0),
    groups: Array.from(groupSummary.values()).sort((a, b) => b.lines - a.lines),
    topSharedSymbols: topShared,
    topDomIds,
    topStorageKeys,
    topGlobals,
    files: fileData.map(({ tokens, ...rest }) => rest)
  };

  fs.mkdirSync(DOCS_DIR, { recursive: true });
  const jsonPath = path.join(DOCS_DIR, 'legacy-inventory.json');
  const mdPath = path.join(DOCS_DIR, 'LEGACY_INVENTORY.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  const md = [];
  md.push('# Legacy Inventory（静态盘点）');
  md.push('');
  md.push(`> 生成时间：${summary.generatedAt}`);
  md.push('> 命令：`node scripts/legacy-inventory.js`');
  md.push('> 说明：正则 + 标识符计数的静态近似，用于排期/风险评估；不是 AST 级证明。');
  md.push('');
  md.push('## 总量');
  md.push('');
  md.push('| 指标 | 数值 |');
  md.push('| --- | ---: |');
  md.push(`| 分片文件 | ${summary.totalFiles} |`);
  md.push(`| 总行数 | ${summary.totalLines.toLocaleString('en-US')} |`);
  md.push(`| 顶层定义 | ${summary.totalDefinitions} |`);
  md.push(`| DOM id 引用 | ${summary.totalDomIds} |`);
  md.push(`| storage key 常量 | ${summary.totalStorageKeys} |`);
  md.push(`| innerHTML / insertAdjacentHTML | ${summary.totalInnerHtmlWrites} |`);
  md.push(`| fetch 调用 | ${summary.totalFetchCalls} |`);
  md.push(`| new WebSocket | ${summary.totalWebsockets} |`);
  md.push('');
  md.push('## 按分片组');
  md.push('');
  md.push('| 组 | 文件 | 行数 | 定义 | DOM id | storage key | innerHTML | fetch | WebSocket |');
  md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const g of summary.groups) {
    md.push(`| ${g.group} | ${g.files} | ${g.lines.toLocaleString('en-US')} | ${g.definitions} | ${g.domIds} | ${g.storageKeys} | ${g.innerHtmlWrites} | ${g.fetchCalls} | ${g.websockets} |`);
  }
  md.push('');
  md.push('## 被引用最多的共享符号（迁移切片的耦合点）');
  md.push('');
  md.push('| 符号 | 定义文件数 | 引用文件数 | 引用次数 | 定义位置（前 4） |');
  md.push('| --- | ---: | ---: | ---: | --- |');
  for (const item of topShared) {
    md.push(`| \`${item.name}\` | ${item.definedIn.length} | ${item.referencingFileCount} | ${item.referenceCount} | ${item.definedIn.map((p) => `\`${p}\``).join('<br>')} |`);
  }
  md.push('');
  md.push('## 被多个文件引用的 DOM id');
  md.push('');
  md.push('| DOM id | 文件数 | 文件（前 4） |');
  md.push('| --- | ---: | --- |');
  for (const item of topDomIds) {
    md.push(`| \`${item.id}\` | ${item.fileCount} | ${item.files.map((p) => `\`${p}\``).join('<br>')} |`);
  }
  md.push('');
  md.push('## storage key 常量');
  md.push('');
  md.push('| Key | 文件数 | 文件（前 4） |');
  md.push('| --- | ---: | --- |');
  for (const item of topStorageKeys) {
    md.push(`| \`${item.key}\` | ${item.fileCount} | ${item.files.map((p) => `\`${p}\``).join('<br>')} |`);
  }
  md.push('');
  md.push('## 全局对象使用（window.* / globalThis.*）');
  md.push('');
  md.push('| 名称 | 文件数 | 文件（前 4） |');
  md.push('| --- | ---: | --- |');
  for (const item of topGlobals) {
    md.push(`| \`${item.name}\` | ${item.fileCount} | ${item.files.map((p) => `\`${p}\``).join('<br>')} |`);
  }
  md.push('');
  md.push('## 完整数据');
  md.push('');
  md.push('逐文件明细见 `docs/legacy-inventory.json`。');
  md.push('');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  console.log(`Legacy inventory: ${summary.totalFiles} files, ${summary.totalLines} lines, ${summary.totalDefinitions} definitions`);
  console.log(`Wrote ${toRel(jsonPath)} and ${toRel(mdPath)}`);
  console.log(`API usage: ${summary.totalFetchCalls} fetch, ${summary.totalWebsockets} WebSocket, ${summary.totalInnerHtmlWrites} innerHTML writes`);
}

main();
