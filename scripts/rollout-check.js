'use strict';

const { isDeepStrictEqual } = require('node:util');

const GRANTS_KEY = '.aether/autonomy/grants.json';

function compareSeeded(before, after) {
  const problems = [];
  for (const [key, value] of Object.entries(before)) {
    if (!Object.hasOwn(after, key)) problems.push(`${key} missing`);
    else if (!isDeepStrictEqual(after[key], value)) {
      let widened = false;
      if (key === GRANTS_KEY) {
        try {
          const oldGrants = JSON.parse(value).grants;
          const newGrants = JSON.parse(after[key]).grants;
          if (Array.isArray(oldGrants) && Array.isArray(newGrants)) {
            widened = newGrants.some((grant) => {
              const index = oldGrants.findIndex((old) => isDeepStrictEqual(old, grant));
              if (index < 0) return true;
              oldGrants.splice(index, 1);
              return false;
            });
          }
        } catch { /* A changed invalid registry is still a change. */ }
      }
      problems.push(`${key} ${widened ? 'permissions widened' : 'changed'}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

function buildPlan({ candidate, baseline = 'fd0ff21' }) {
  return [
    { name: `install ${candidate}`, env: 'clean' },
    { name: `update ${baseline} to ${candidate}`, env: 'update' },
    { name: `rollback to ${baseline}`, env: 'rollback' },
  ];
}

// Se ejecuta en otro proceso, con el directorio y el perfil del proyecto sintético.
function checkInstalledReaders() {
  const assert = require('node:assert/strict');
  const path = require('node:path');
  const [installPath, payload, completion] = process.argv.slice(1);
  const expected = JSON.parse(payload);
  const fromInstall = (name) => require(path.join(installPath, 'lib', name + '.js'));
  const cwd = process.cwd();

  assert.deepEqual(fromInstall('autonomy').readGrants(cwd), expected.grants, 'autonomy grants');
  assert.deepEqual(fromInstall('lessons').readLessons(cwd), [expected.lesson], 'project lessons');
  assert.equal(fromInstall('memory').readSharedMemory().owner.content, expected.memory, 'shared owner memory');
  const continuity = fromInstall('continuity-store');
  const noteDir = continuity.continuityDir({ cwd });
  assert.equal(noteDir, path.join(cwd, '.aether', 'continuity'), 'continuity directory');
  assert.deepEqual(continuity.readNote(noteDir, expected.note.session), expected.note, 'continuity note');

  const plan = fromInstall('plan-compile');
  let output = '';
  const stdout = { write: (chunk) => { output += chunk; } };
  const planPath = 'specs/rollout/tasks.md';
  assert.equal(plan.load(planPath, stdout).parsed.tasks[0]?.title, 'Read rollout witness', 'loaded plan task');
  plan.check(planPath, { cwd, stdout });
  const checked = JSON.parse(output);
  assert.equal(checked.ok, true, 'plan check');
  assert.equal(checked.tasks, 1, 'checked plan task count');
  assert.deepEqual(checked.waves, [['task-1']], 'checked plan waves');

  const settings = fromInstall('common').readJson(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'));
  const options = settings.pluginConfigs?.['aether@aether-plugin']?.options;
  assert.deepEqual(options, expected.options, 'installed Aether options');
  const { resolveOption } = fromInstall('superdelegation');
  for (const on of [options.superdelegation, !options.superdelegation]) {
    const resolved = resolveOption({ CLAUDE_PLUGIN_OPTION_SUPERDELEGATION: String(on) });
    assert.deepEqual(resolved, { on, source: 'superdelegation' }, `resolved superdelegation option ${on}`);
  }
  process.stdout.write(completion + '\n');
}

module.exports = { compareSeeded, buildPlan, GRANTS_KEY };

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const pluginKey = 'aether@aether-plugin';
  const settingsKey = 'claude/settings.json';
  const { spawnSync } = require('node:child_process');
  const { randomUUID } = require('node:crypto');
  const root = path.resolve(__dirname, '..');
  const args = process.argv.slice(2);
  const candidate = args.length === 0 ? 'HEAD' : args.length === 2 && args[0] === '--candidate' ? args[1] : null;
  const scratch = path.join(root, '.aether', 'tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(scratch, 'aether-rollout-'));
  const clean = () => fs.rmSync(tmp, { recursive: true, force: true });
  for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.once(signal, () => { clean(); process.exit(status); });
  }
  let failed = false;
  function check(name, fn) {
    try { fn(); console.log(`ok ${name}`); return true; }
    catch (e) { failed = true; console.log(`FAIL ${name}: ${e.message.replace(/\s+/g, ' ')}`); return false; }
  }
  function run(cmd, argv, cwd, env) {
    // Si no se puede aislar la red, la comprobación falla sin ejecutar el comando fuera del aislamiento.
    const r = spawnSync('unshare', ['--user', '--map-current-user', '--net', '--', cmd, ...argv], {
      cwd, env, encoding: 'utf8', timeout: 30000,
    });
    if (r.error || r.status !== 0) {
      const detail = r.error?.message || (r.stderr || r.stdout || `exit ${r.status}`).trim();
      throw new Error(`${cmd} under unshare --user --net failed (network isolation is required). ${detail}`);
    }
    return r.stdout;
  }
  function clone(name, revision) {
    const dest = path.join(tmp, name);
    const { env } = environment('git');
    run('git', ['clone', '--local', '--no-hardlinks', '--no-checkout', root, dest], tmp, env);
    run('git', ['checkout', '--detach', revision], dest, env);
    return dest;
  }
  function environment(name) {
    const dir = path.join(tmp, name);
    const home = path.join(dir, 'home');
    const config = path.join(dir, 'claude');
    const data = path.join(dir, 'data');
    const temp = path.join(dir, 'tmp');
    for (const p of [home, config, data, temp]) fs.mkdirSync(p, { recursive: true });
    return { dir, env: {
      PATH: process.env.PATH, HOME: home, TMPDIR: temp, CLAUDE_CONFIG_DIR: config, AETHER_DATA_DIR: data,
      GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    } };
  }
  function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
      throw error;
    }
  }
  function verifyArtifact(expected, actual, relative = '') {
    const entries = fs.readdirSync(path.join(expected, relative), { withFileTypes: true });
    const mismatch = (key) => new Error(
      `installed artifact at ${actual} differs from local source ${expected} at ${key}`
    );
    const installedDir = path.join(actual, relative);
    if (!fs.lstatSync(installedDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw mismatch(relative || '.');
    }
    const expectedNames = new Set(entries.map((entry) => entry.name));
    for (const name of fs.readdirSync(installedDir)) {
      if (!expectedNames.has(name)) throw mismatch(path.join(relative, name));
    }
    for (const entry of entries) {
      const key = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        verifyArtifact(expected, actual, key);
        continue;
      }
      const source = path.join(expected, key);
      const installed = path.join(actual, key);
      const stat = fs.lstatSync(installed, { throwIfNoEntry: false });
      const matches = entry.isSymbolicLink()
        ? stat?.isSymbolicLink() && fs.readlinkSync(source) === fs.readlinkSync(installed)
        : stat?.isFile() && fs.readFileSync(source).equals(fs.readFileSync(installed));
      if (!matches) throw mismatch(key);
    }
  }
  function install(e, source, { switchSource = false } = {}) {
    run('claude', ['plugin', 'marketplace', 'add', source], e.dir, e.env);
    run('claude', ['plugin', 'install', pluginKey], e.dir, e.env);
    // Installing an already registered plugin can leave its cached artifact in place.
    if (switchSource) run('claude', ['plugin', 'update', pluginKey], e.dir, e.env);
    const registry = readJson(path.join(e.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'));
    const installs = registry.plugins?.[pluginKey];
    const installPath = Array.isArray(installs) && installs.at(-1)?.installPath;
    if (typeof installPath !== 'string' || !path.isAbsolute(installPath)) {
      throw new Error('installed artifact has no absolute installPath in installed_plugins.json');
    }
    const actual = fs.realpathSync(installPath);
    const config = path.join(fs.realpathSync(e.dir), 'claude');
    if (!actual.startsWith(config + path.sep)) throw new Error('installed artifact outside the disposable profile');
    verifyArtifact(path.join(source, 'plugins', 'aether'), actual);
    return actual;
  }
  function seed(e) {
    const settingsPath = path.join(e.dir, settingsKey);
    const settings = readJson(settingsPath, {});
    const config = (settings.pluginConfigs ??= {});
    const plugin = (config[pluginKey] ??= {});
    const options = (plugin.options ??= {});
    Object.assign(options, { ops: true, superdelegation: false, quotabrake: '93' });
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
    run('git', ['init', '--quiet'], e.dir, e.env);
    const time = '2026-10-09T19:32:31.611Z';
    const grants = {
      grants: [{
        class: 'push', scope: 'session', quote: 'Approve the synthetic rollout push',
        harness: 'claude', session: 'rollout-witness', time, added: time,
      }],
      revoked: [],
    };
    const lesson = { id: 'les-95db8c14', rule: 'Preserve the rollout reader witness', scope: ['*'] };
    const memory = 'Rollout owner memory witness';
    const note = {
      version: 1, session: 'rollout-witness', lastMessage: 'Rollout continuity witness',
      compactSummary: '', updatedAt: Date.parse(time),
    };
    const files = {
      [GRANTS_KEY]: JSON.stringify(grants) + '\n',
      'data/memory/OWNER.md': memory + '\n',
      '.agents/lessons.jsonl': JSON.stringify(lesson) + '\n',
      'specs/rollout/tasks.md': [
        '# Rollout plan',
        '',
        '## Aether Execution',
        '',
        '- Test command: `true`',
        '',
        '### Task 1: Read rollout witness',
        '',
        '**Aether:**',
        '- Area: core',
        '- Owns: `witness.txt`',
        '- Depends on: none',
        '',
        '- [ ] **Step 1: Read the witness**',
        '',
      ].join('\n'),
      [`.aether/continuity/${note.session}.json`]: JSON.stringify(note) + '\n',
    };
    for (const [key, value] of Object.entries(files)) {
      const file = path.join(e.dir, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value);
      files[key] = Buffer.from(value);
    }
    const modes = Object.fromEntries([settingsKey, ...Object.keys(files)].map((key) => [
      key, fs.statSync(path.join(e.dir, key)).mode & 0o7777,
    ]));
    return { files, modes, options, witnesses: { grants, lesson, memory, note, options } };
  }
  function verify(e, { files, modes, options }) {
    const after = {};
    for (const key of Object.keys(files)) {
      try { after[key] = fs.readFileSync(path.join(e.dir, key)); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    const result = compareSeeded(files, after);
    for (const [key, mode] of Object.entries(modes)) {
      const stat = fs.statSync(path.join(e.dir, key), { throwIfNoEntry: false });
      if (stat && (stat.mode & 0o7777) !== mode) result.problems.push(`${key} file mode changed`);
    }
    const settings = readJson(path.join(e.dir, settingsKey), {});
    if (!isDeepStrictEqual(settings.pluginConfigs?.[pluginKey]?.options, options)) {
      result.problems.push(`${settingsKey} Aether options changed or missing`);
    }
    if (result.problems.length) throw new Error(result.problems.join('; '));
  }
  try {
    if (!candidate) throw new Error('usage: node scripts/rollout-check.js [--candidate <commit>]');
    let baseline, current;
    if (check('clone baseline', () => { baseline = clone('baseline', 'fd0ff21'); }) &&
        check('clone candidate', () => { current = clone('candidate', candidate); })) {
      const clean = environment('clean');
      const update = environment('update');
      check('clean install', () => install(clean, current));
      let installPath;
      if (check('baseline install', () => { installPath = install(update, baseline); })) {
        const before = seed(update);
        const verifyReaders = (phase) => {
          check(`${phase} seeded state`, () => verify(update, before));
          check(`${phase} installed readers`, () => {
            const completion = `rollout readers complete ${randomUUID()}`;
            const stdout = run(process.execPath, [
              '-e', `(${checkInstalledReaders.toString()})()`, installPath, JSON.stringify(before.witnesses), completion,
            ], update.dir, update.env);
            if (!stdout.split('\n').includes(completion)) throw new Error('missing reader completion confirmation');
          });
          check(`${phase} seeded state after readers`, () => verify(update, before));
        };
        verifyReaders('baseline');
        for (const [transition, source] of [['update', current], ['rollback', baseline]]) {
          if (!check(`${transition} install`, () => {
            installPath = install(update, source, { switchSource: true });
          })) break;
          verifyReaders(transition);
        }
      }
    }
  } catch (e) { failed = true; console.log(`FAIL rollout: ${e.message.replace(/\s+/g, ' ')}`); }
  finally { clean(); }
  if (failed) process.exitCode = 1;
}
