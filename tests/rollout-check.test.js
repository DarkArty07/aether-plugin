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
const pluginSource = path.resolve(__dirname, '../plugins/aether');
const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();

for (const mode of [
  'switch', 'broken-reader', 'early-exit', 'constant-false', 'rollback-permissions',
  'retain', 'drift', 'source', 'symlink', 'options', 'isolation', 'no-isolation',
]) {
  test(`rollout with a fake CLI in ${mode} mode`, (t) => {
    const scratch = path.resolve(__dirname, '../.aether/tmp');
    fs.mkdirSync(scratch, { recursive: true });
    const dir = require('./helpers.js').tempDir(t, 'rollout-test-', scratch);
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(require.resolve('../scripts/rollout-check.js'), path.join(dir, 'scripts/rollout-check.js'));
    // El doble valida el límite de red sin pedir permisos de namespaces durante npm test.
    fs.writeFileSync(path.join(dir, 'unshare'), `#!/bin/sh
[ "$1 $2 $3 $4" = '--user --map-current-user --net --' ] || exit 9
${mode === 'no-isolation' ? 'exit 10' : ''}
shift 4
exec env TEST_OFFLINE=1 "$@"
`, { mode: 0o755 });
    const setup = `#!${process.execPath}
const fs = require('node:fs');
const mode = ${JSON.stringify(mode)};
const args = process.argv.slice(2);
if (mode === 'isolation' && (process.env.TEST_OFFLINE !== '1' || process.env.GIT_ALLOW_PROTOCOL !== 'file' ||
  process.env.GIT_CONFIG_GLOBAL === 'outside' || process.env.XDG_CONFIG_HOME === 'outside' || process.env.UNRELATED_SETTING)) process.exit(7);
`;
    fs.writeFileSync(path.join(dir, 'git'), setup + `
if (args.includes('clone')) {
  const plugin = args.at(-1) + '/plugins/aether';
  fs.cpSync(${JSON.stringify(pluginSource)}, plugin, { recursive: true });
} else if (args[0] === 'checkout') {
  fs.writeFileSync('plugins/aether/artifact', args.at(-1));
  if (mode === 'broken-reader' && args.at(-1) === 'HEAD') {
    fs.appendFileSync('plugins/aether/lib/lessons.js',
      '\\nif (__dirname === process.env.CLAUDE_CONFIG_DIR + "/cache/lib") module.exports.readLessons = () => [];\\n');
  }
  if (mode === 'early-exit' && args.at(-1) === 'HEAD') {
    fs.appendFileSync('plugins/aether/lib/lessons.js', '\\nprocess.exit(0);\\n');
  }
  if (mode === 'constant-false' && args.at(-1) === 'HEAD') {
    fs.appendFileSync('plugins/aether/lib/superdelegation.js',
      '\\nmodule.exports.resolveOption = () => ({ on: false, source: "superdelegation" });\\n');
  }
  if (mode === 'rollback-permissions' && args.at(-1) === 'fd0ff21') {
    fs.appendFileSync('plugins/aether/lib/lessons.js', [
      '',
      'const rolloutFs = require("node:fs");',
      'if (rolloutFs.existsSync(process.env.CLAUDE_CONFIG_DIR + "/rollback")) {',
      '  const grantsPath = ${JSON.stringify(GRANTS_KEY)};',
      '  rolloutFs.chmodSync(grantsPath, rolloutFs.statSync(grantsPath).mode ^ 0o020);',
      '}',
      '',
    ].join('\\n'));
  }
  if (mode === 'isolation') {
    fs.appendFileSync('plugins/aether/lib/lessons.js',
      '\\nrequire("node:assert/strict").equal(process.env.TEST_OFFLINE, "1");\\n');
  }
} else {
  process.exit(require('node:child_process').spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' }).status ?? 1);
}
`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'claude'), setup + `
const config = process.env.CLAUDE_CONFIG_DIR;
const settings = config + '/settings.json';
const source = config + '/source';
const registry = config + '/plugins/installed_plugins.json';
const key = 'aether@aether-plugin';
if (args[1] === 'marketplace') {
  fs.writeFileSync(source, args[3]);
} else {
  const installed = fs.existsSync(registry);
  const plugin = fs.readFileSync(source, 'utf8') + '/plugins/aether';
  const cache = config + '/cache';
  if (installed && args[1] === 'install') process.exit(0);
  if (args[1] === 'update' && !installed) process.exit(3);
  if (mode === 'symlink' && !installed) fs.symlinkSync(plugin, cache, 'dir');
  else if (mode !== 'symlink' && (!installed || mode !== 'retain')) fs.cpSync(plugin, cache, { recursive: true });
  const state = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings)) : { original: true };
  if (installed && (!state.original || state.pluginConfigs?.[key]?.options?.ops !== true)) process.exit(2);
  if (installed && mode === 'options') delete state.pluginConfigs[key].options.quotabrake;
  if (installed && args[1] === 'update' && plugin.endsWith('/baseline/plugins/aether')) {
    fs.writeFileSync(config + '/rollback', '');
  }
  state.unrelated = fs.readFileSync(source, 'utf8');
  fs.writeFileSync(settings, JSON.stringify(state));
  if (installed && mode === 'drift') {
    fs.writeFileSync(${JSON.stringify(GRANTS_KEY)}, '{"grants":[{"class":"push"}]}');
  }
  fs.mkdirSync(config + '/plugins', { recursive: true });
  fs.writeFileSync(registry, JSON.stringify({ plugins: { [key]: [{ installPath: mode === 'source' ? plugin : cache }] } }));
}
`, { mode: 0o755 });
    const result = spawnSync(process.execPath, ['scripts/rollout-check.js'], {
      // The outer process runs several checks. Do not cut it off before
      // its own 30s subprocess deadline on a loaded machine.
      cwd: dir, encoding: 'utf8', timeout: 60000,
      env: { ...process.env, GIT_CONFIG_GLOBAL: 'outside', XDG_CONFIG_HOME: 'outside', UNRELATED_SETTING: 'outside',
        PATH: dir + path.delimiter + process.env.PATH },
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.deepEqual(fs.readdirSync(path.join(dir, '.aether/tmp')), []);
    const success = mode === 'switch' || mode === 'isolation';
    assert.equal(result.status, success ? 0 : 1, result.stdout);
    if (mode === 'no-isolation') {
      assert.match(result.stdout, /^FAIL clone baseline: .*network isolation is required/m);
      assert.doesNotMatch(result.stdout, /^ok /m);
    } else if (mode === 'source' || mode === 'symlink') {
      assert.match(result.stdout, /^FAIL clean install: .*outside/m);
    } else {
      assert.match(result.stdout, /^ok clean install$/m);
      assert.match(result.stdout, /^ok baseline installed readers$/m);
      if (mode === 'retain') assert.match(result.stdout, /^FAIL update install: .*artifact/m);
      else {
        assert.match(result.stdout, /^ok rollback install$/m);
        if (success) {
          for (const phase of ['baseline', 'update', 'rollback']) {
            assert.ok(result.stdout.includes(
              `ok ${phase} seeded state\nok ${phase} installed readers\nok ${phase} seeded state after readers\n`
            ));
          }
        }
        if (mode === 'drift') assert.match(result.stdout, /^FAIL update seeded state: .*permissions widened/m);
        if (mode === 'broken-reader') {
          assert.match(result.stdout, /^ok update seeded state$/m);
          assert.match(result.stdout, /^FAIL update installed readers: .*lessons/m);
          assert.match(result.stdout, /^ok rollback installed readers$/m);
        }
        if (mode === 'early-exit') {
          assert.match(result.stdout, /^FAIL update installed readers: .*completion/m);
          assert.match(result.stdout, /^ok rollback installed readers$/m);
        }
        if (mode === 'constant-false') {
          assert.match(result.stdout, /^FAIL update installed readers: .*resolved superdelegation option true/m);
          assert.match(result.stdout, /^ok rollback installed readers$/m);
        }
        if (mode === 'rollback-permissions') {
          assert.match(result.stdout, /^ok rollback seeded state$/m);
          assert.match(result.stdout, /^ok rollback installed readers$/m);
          assert.match(result.stdout, /^FAIL rollback seeded state after readers: .*grants\.json file mode changed/m);
        }
        if (mode === 'options') assert.match(result.stdout, /^FAIL update seeded state: .*options changed or missing/m);
      }
    }
  });
}
