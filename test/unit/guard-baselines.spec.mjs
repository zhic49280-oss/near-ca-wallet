import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const depBoundary = require('../../scripts/check-dep-boundary.js');
const fileSize = require('../../scripts/check-file-size.js');

const APPROVED_EDGE = {
  rule: 'parts-inward-only',
  file: 'src/parts/legacy/x.part.js',
  line: 12,
  target: 'src/app/main.jsx',
  reason: 'historical edge used by the lock tests'
};

describe('dep boundary baseline lock', () => {
  it('rejects any baseline edge while the approved set is empty', () => {
    const { errors, map } = depBoundary.validateBaseline({ entries: [APPROVED_EDGE] });
    expect(depBoundary.APPROVED_LEGACY_EDGES).toHaveLength(0);
    expect(map.size).toBe(0);
    expect(errors.join('\n')).toMatch(/NOT in the approved legacy edge set/);
  });

  it('rejects a baseline entry with a missing line', () => {
    const entry = { ...APPROVED_EDGE };
    delete entry.line;
    const { errors } = depBoundary.validateBaseline({ entries: [entry] }, [APPROVED_EDGE]);
    expect(errors.join('\n')).toMatch(/line must be a positive integer/);
  });

  it.each([0, -3, 1.5, '12'])('rejects invalid line value %p', (line) => {
    const { errors } = depBoundary.validateBaseline(
      { entries: [{ ...APPROVED_EDGE, line }] },
      [APPROVED_EDGE]
    );
    expect(errors.join('\n')).toMatch(/line must be a positive integer/);
  });

  it('rejects a rule outside the legacy baseline whitelist', () => {
    const entry = { ...APPROVED_EDGE, rule: 'ui-no-chains-or-infra' };
    const { errors } = depBoundary.validateBaseline({ entries: [entry] }, [entry]);
    expect(errors.join('\n')).toMatch(/rule must be one of/);
  });

  it('accepts an edge that is explicitly present in the approved set', () => {
    const { errors, map } = depBoundary.validateBaseline({ entries: [APPROVED_EDGE] }, [APPROVED_EDGE]);
    expect(errors).toEqual([]);
    expect([...map.keys()]).toEqual([depBoundary.entryKey(APPROVED_EDGE)]);
  });

  it('rejects duplicate approved entries', () => {
    const { errors } = depBoundary.validateBaseline(
      { entries: [APPROVED_EDGE, { ...APPROVED_EDGE }] },
      [APPROVED_EDGE]
    );
    expect(errors.join('\n')).toMatch(/duplicate baseline entry/);
  });

  it('requires an entries array', () => {
    const { errors } = depBoundary.validateBaseline({});
    expect(errors.join('\n')).toMatch(/entries/);
  });
});

describe('file size baseline lock', () => {
  const approved = fileSize.APPROVED_GRANDFATHERED;

  it('ships exactly the two grandfathered files from the gate landing', () => {
    expect([...approved.keys()].sort()).toEqual([
      'src/app/sheets/ToolsAndChainSheets.jsx',
      'src/app/views/PerpsView.jsx'
    ]);
  });

  it('rejects a brand new oversized file added to the baseline', () => {
    const { errors, map } = fileSize.validateBaselineEntries({
      entries: [{ file: 'src/domain/swap/brand-new.mjs', lines: 700, reason: 'nope' }]
    });
    expect(map.size).toBe(0);
    expect(errors.join('\n')).toMatch(/NOT an approved grandfathered file/);
  });

  it('rejects raising an approved cap above the frozen value', () => {
    const { errors } = fileSize.validateBaselineEntries({
      entries: [{ file: 'src/app/sheets/ToolsAndChainSheets.jsx', lines: 666, reason: 'grow' }]
    });
    expect(errors.join('\n')).toMatch(/exceeds the approved cap 665/);
  });

  it('allows shrinking an approved entry', () => {
    const { errors, map } = fileSize.validateBaselineEntries({
      entries: [{ file: 'src/app/views/PerpsView.jsx', lines: 602, reason: 'shrunk while splitting' }]
    });
    expect(errors).toEqual([]);
    expect(map.get('src/app/views/PerpsView.jsx').lines).toBe(602);
  });

  it.each([undefined, 0, 12.5, '604'])('rejects invalid lines value %p', (lines) => {
    const { errors } = fileSize.validateBaselineEntries({
      entries: [{ file: 'src/app/views/PerpsView.jsx', lines, reason: 'bad' }]
    });
    expect(errors.join('\n')).toMatch(/lines must be a positive integer/);
  });
});

describe('file size scanner covers real sources', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'near-ca-file-size-'));

  function write(rel, content) {
    const abs = path.join(tmpRoot, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }

  function lines(n) {
    // 无末尾换行，countLines 得到的行数正好是 n。
    return Array.from({ length: n }, () => 'const x = 1;').join('\n');
  }

  write('src/app/Huge.ts', lines(1300));
  write('src/app/Huge.tsx', lines(1250));
  write('src/domain/Warn.ts', lines(700));
  write('src/domain/small.mts', lines(20));
  write('src/chains/small.cts', lines(20));
  write('src/parts/big.part.js', 'x'.repeat(61 * 1024));
  write('src/parts/ok.part.js', 'x'.repeat(1024));

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('scans TypeScript sources in the new layers', () => {
    const { files } = fileSize.scanLayers({ rootDir: tmpRoot });
    expect(files.sort()).toEqual(
      [
        'src/app/Huge.ts',
        'src/app/Huge.tsx',
        'src/chains/small.cts',
        'src/domain/Warn.ts',
        'src/domain/small.mts'
      ].sort()
    );
  });

  it('fails over-limit .ts and .tsx files', () => {
    const { errors } = fileSize.scanLayers({ rootDir: tmpRoot });
    const errs = errors.join('\n');
    expect(errs).toMatch(/src\/app\/Huge\.ts: 1300 lines exceeds the 1200-line hard limit/);
    expect(errs).toMatch(/src\/app\/Huge\.tsx: 1250 lines exceeds the 1200-line hard limit/);
    expect(errors).toHaveLength(2);
  });

  it('only warns for TypeScript files above the 600-line target', () => {
    const { warnings } = fileSize.scanLayers({ rootDir: tmpRoot });
    expect(warnings.join('\n')).toMatch(/src\/domain\/Warn\.ts: 700 lines/);
  });

  it('fails legacy shards over 60KB and keeps smaller ones', () => {
    const { files, errors } = fileSize.scanParts({ rootDir: tmpRoot });
    expect(files).toEqual(['src/parts/big.part.js', 'src/parts/ok.part.js']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/src\/parts\/big\.part\.js: 61\.0KB exceeds 60KB/);
  });
});
