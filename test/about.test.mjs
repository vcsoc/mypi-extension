import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAbout } from '../about.mjs';

test('distinguishes declared repository from actual installation provenance', () => {
  const report = formatAbout({ author: { name: 'vcsoc', email: 'vcsoc@outlook.com' }, version: '1.1.0', repository: { url: 'https://example.org/upstream' } }, { origin: 'package', source: 'git:https://token@example.org/fork', path: '/cache/fork/index.ts', baseDir: '/cache/fork' });
  assert.match(report, /Author: vcsoc <vcsoc@outlook.com>/);
  assert.match(report, /Version: 1\.1\.0/);
  assert.match(report, /Source repository: https:\/\/example.org\/upstream/);
  assert.match(report, /Install\/update source: git:https:\/\/example.org\/fork/);
  assert.match(report, /Installed at: \/cache\/fork\n/);
  assert.doesNotMatch(report, /token/);
});

test('marks undeclared metadata and manual discovery explicitly', () => {
  assert.match(formatAbout({}, { source: 'auto', path: '/extensions/mypi/index.ts' }), /Author: Not declared[\s\S]+Install\/update source: Manual \(auto-discovered\)/);
});
