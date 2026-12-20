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
test('compareSeeded reports an added duplicate grant as widened', () => {
  const grant = { class: 'push', scope: 'repo' };
  const before = { [GRANTS_KEY]: JSON.stringify({ grants: [grant] }) };
  const after = { [GRANTS_KEY]: JSON.stringify({ grants: [grant, grant] }) };
  assert.deepEqual(compareSeeded(before, after), {
    ok: false,
    problems: [`${GRANTS_KEY} permissions widened`],
  });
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

const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.js');

for (const mode of ['switch', 'retain', 'drift']) {
  test(`rollout with a fake CLI in ${mode} mode`, (t) => {
    const dir = tempDir(t);
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(require.resolve('../scripts/rollout-check.js'), path.join(dir, 'scripts/rollout-check.js'));
    fs.writeFileSync(path.join(dir, 'git'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('clone')) {
  const plugin = args.at(-1) + '/plugins/aether';
  fs.mkdirSync(plugin + '/.claude-plugin', { recursive: true });
  fs.writeFileSync(plugin + '/.claude-plugin/plugin.json', '{"version":"1.0.0"}');
} else {
  fs.writeFileSync('plugins/aether/artifact', args.at(-1));
}
`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const config = process.env.CLAUDE_CONFIG_DIR;
const settings = config + '/settings.json';
const source = config + '/source';
const registry = config + '/plugins/installed_plugins.json';
const key = 'aether@aether-plugin';
const args = process.argv.slice(2);
if (args[1] === 'marketplace') {
  fs.writeFileSync(source, args[3]);
} else {
  const installed = fs.existsSync(registry);
  const cache = config + '/cache';
  if (installed && args[1] === 'install') process.exit(0);
  if (args[1] === 'update' && !installed) process.exit(3);
  if (!installed || process.env.MODE !== 'retain') {
    fs.cpSync(fs.readFileSync(source, 'utf8') + '/plugins/aether', cache, { recursive: true });
  }
  const state = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings)) : { original: true };
  if (installed && (!state.original || state.pluginConfigs?.[key]?.options?.ops !== true)) process.exit(2);
  state.unrelated = fs.readFileSync(source, 'utf8');
  fs.writeFileSync(settings, JSON.stringify(state));
  if (installed && process.env.MODE === 'drift') {
    fs.writeFileSync(${JSON.stringify(GRANTS_KEY)}, '{"grants":[{"class":"push"}]}');
  }
  fs.mkdirSync(config + '/plugins', { recursive: true });
  fs.writeFileSync(registry, JSON.stringify({ plugins: { [key]: [{ installPath: cache }] } }));
}
`, { mode: 0o755 });
    const result = spawnSync(process.execPath, ['scripts/rollout-check.js'], {
      cwd: dir, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, MODE: mode, PATH: dir + path.delimiter + process.env.PATH },
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^ok clean install$/m);
    assert.equal(result.status, mode === 'switch' ? 0 : 1, result.stdout);
    if (mode === 'retain') {
      assert.match(result.stdout, /^FAIL update install: .*artifact/m);
    } else {
      assert.match(result.stdout, /^ok rollback install$/m);
      if (mode === 'switch') assert.match(result.stdout, /^ok rollback seeded state$/m);
      else assert.match(result.stdout, /^FAIL update seeded state: .*permissions widened/m);
    }
    assert.deepEqual(fs.readdirSync(path.join(dir, '.aether/tmp')), []);
  });
}
