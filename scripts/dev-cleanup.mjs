#!/usr/bin/env node
/**
 * 开发环境清理：回收磁盘（并行子代理/构建最容易吃满 C 盘）。
 *
 * 背景：每批并行子代理都会在各自 worktree 里 `npm ci` / `vite build` / 起 headless Chrome，
 * 临时目录叠加能一次吃掉 10–20 GB，曾导致磁盘写满、会话保存失败。
 *
 * 用法：
 *   node scripts/dev-cleanup.mjs            # 只清理已合并的陈旧 worktree
 *   node scripts/dev-cleanup.mjs --dry-run  # 只报告，不动手
 *   node scripts/dev-cleanup.mjs --keep ed316573 5c6ce342   # 保留指定 worktree（按目录名片段匹配）
 *
 * 安全措施：
 * 1. worktree 里的 node_modules 若是指向主仓的 junction/symlink，**先 rmdir 解除再删目录**，
 *    否则递归删除会穿透把主仓 node_modules 清空。
 * 2. 只删除已合入当前分支（或已无未提交改动）的 worktree；有脏改动的默认跳过并报告。
 * 3. 不动 main 工作树本身。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const keepIdx = argv.indexOf('--keep');
const keep = keepIdx >= 0 ? argv.slice(keepIdx + 1).filter((a) => !a.startsWith('--')) : [];

function git(args, cwd = ROOT) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function isJunctionOrLink(p) {
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return true;
  } catch {
    return false;
  }
  // Windows junction 在 lstat 里表现为目录，用 realpath 比对父路径判断
  try {
    const real = fs.realpathSync(p);
    return !real.toLowerCase().startsWith(path.dirname(p).toLowerCase());
  } catch {
    return false;
  }
}

function unlinkNodeModules(wt) {
  const nm = path.join(wt, 'node_modules');
  if (!fs.existsSync(nm)) return false;
  if (!isJunctionOrLink(nm)) return false; // 真实安装目录随 worktree 一起删
  if (dryRun) return true;
  // Windows: rmdir 只删链接本身，不动目标
  spawnSync('cmd', ['/c', 'rmdir', nm], { stdio: 'ignore' });
  return !fs.existsSync(nm);
}

function main() {
  const list = git(['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length).trim())
    .filter((p) => path.resolve(p) !== path.resolve(ROOT));

  const head = git(['rev-parse', 'HEAD']);
  const mergedBranches = new Set(
    git(['branch', '--merged', 'HEAD', '--format=%(refname:short)'])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  let removed = 0;
  let kept = 0;
  for (const wt of list) {
    const name = path.basename(wt);
    if (keep.some((k) => name.includes(k))) {
      console.log(`KEEP   ${name}  (--keep)`);
      kept += 1;
      continue;
    }
    const dirty = git(['status', '--porcelain'], wt).split('\n').filter(Boolean).length;
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
    const atHead = git(['rev-parse', 'HEAD'], wt) === head;
    const merged = mergedBranches.has(branch) || atHead;

    if (dirty > 0) {
      console.log(`SKIP   ${name}  未提交改动 ${dirty} 项（先确认是否还要救）`);
      kept += 1;
      continue;
    }
    if (!merged) {
      console.log(`SKIP   ${name}  分支未合入 (${branch})`);
      kept += 1;
      continue;
    }

    const unlinked = unlinkNodeModules(wt);
    if (dryRun) {
      console.log(`DRY    ${name}  ${unlinked ? '[node_modules 是链接，会先解除]' : ''}`);
      continue;
    }
    spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd: ROOT, stdio: 'ignore' });
    if (!fs.existsSync(wt)) {
      console.log(`REMOVE ${name}${unlinked ? '  (已解除 node_modules 链接)' : ''}`);
      removed += 1;
    } else {
      console.log(`FAIL   ${name}  删除失败（可能被进程占用）`);
    }
  }

  // E2E 会为每次 Chrome 启动建一个 user-data-dir（nexus-e2e*），Windows 上进程未退干净时删不掉，
  // 长跑会堆到几个 GB。这里兜底清扫超过 10 分钟的残留。
  const tmp = process.env.TEMP || process.env.TMP || '';
  if (tmp && fs.existsSync(tmp)) {
    const cutoff = Date.now() - 10 * 60 * 1000;
    let swept = 0;
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith('nexus-e2e')) continue;
      const full = path.join(tmp, name);
      try {
        if (fs.statSync(full).mtimeMs > cutoff) continue;
      } catch { continue; }
      if (dryRun) { swept += 1; continue; }
      try { fs.rmSync(full, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); swept += 1; } catch {}
    }
    console.log(`E2E 临时 profile：清理 ${swept} 个（${dryRun ? 'dry-run' : '已删除'}）`);
  }

  if (!dryRun) {
    spawnSync('git', ['worktree', 'prune'], { cwd: ROOT, stdio: 'ignore' });
  }
  console.log(`\n完成：删除 ${removed}，保留 ${kept}，${dryRun ? '（dry-run，未实际删除）' : ''}`);
}

main();
