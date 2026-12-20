'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { compareSeeded, buildPlan, GRANTS_KEY } = require('../scripts/rollout-check.js');
test('compareSeeded accepts identical state', () => {
  assert.deepEqual(compareSeeded({ 'a.json': '{}' }, { 'a.json': '{}' }), { ok: true, problems: [] });
});
test('compareSeeded reports changed, missing and widened state', () => {
  const r = compareSeeded({ 'a.json': '1', 'b.json': '2', [GRANTS_KEY]: '{"grants":[],"revoked":[]}' }, { 'a.json': '9', [GRANTS_KEY]: '{"grants":[{"class":"push","scope":"repo"}],"revoked":[]}' });
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 3);
  assert.match(r.problems.join(' '), /widened/);
});
test('buildPlan lists environments in order without a release tag', () => {
  const plan = buildPlan({ candidate: 'abc1234' });
  assert.deepEqual(plan.map((s) => s.env), ['clean', 'update', 'rollback']);
  assert.ok(!JSON.stringify(plan).includes('aether--v1.0.0'));
});
test('requiring the script runs nothing and prints nothing', () => {
  const r = spawnSync(process.execPath, ['-e', "require('./scripts/rollout-check.js')"], { cwd: require('node:path').join(__dirname, '..'), encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});
