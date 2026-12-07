import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFeatureComparison, formatComparisonTable, scanConfig } from '../core.mjs';

test('selected extension and skill details use their own metadata and Pi provenance', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mypi-details-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pkg = join(root, 'cache', 'example');
  const skill = join(pkg, 'skills', 'guide');
  const local = join(root, 'project', 'extensions', 'example');
  await Promise.all([mkdir(skill, { recursive: true }), mkdir(local, { recursive: true })]);
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ version: '1.2.3', author: { name: 'Extension Author', email: 'author@example.com' }, repository: 'https://example.com/upstream' }));
  await writeFile(join(pkg, 'index.ts'), 'pi.registerCommand("example", {});');
  await writeFile(join(local, 'index.ts'), 'pi.registerCommand("example", {});');
  await writeFile(join(skill, 'SKILL.md'), '---\nname: guide\nauthor: Skill Author\nversion: "2.0.0"\n---\n# Guide\n');
  const info = { origin: 'package', scope: 'user', baseDir: pkg, source: 'https://secret@example.com/fork' };
  const report = await scanConfig(join(root, 'project'), join(root, 'agent'), [
    { kind: 'extension', info: { ...info, path: join(pkg, 'index.ts') } },
    { kind: 'skill', info: { ...info, path: join(skill, 'SKILL.md') } },
  ]);
  const ext = buildFeatureComparison(report, 'example', 'extension');
  const selected = formatComparisonTable(ext, { selectedPath: pkg });
  assert.match(selected, /Version: 1\.2\.3\nAuthor: Extension Author <author@example.com>/);
  assert.match(selected, /Install\/update source: https:\/\/example.com\/fork/);
  assert.match(selected, /Source repository: https:\/\/example.com\/upstream/);
  assert.doesNotMatch(selected, /secret|Author: Not declared/);
  assert.match(formatComparisonTable(ext, { selectedPath: local }), /Author: Not declared.*\nInstall\/update source: Local file/);
  assert.match(formatComparisonTable(buildFeatureComparison(report, 'guide', 'skill'), { selectedPath: skill }), /Version: 2\.0\.0\nAuthor: Skill Author/);
});
