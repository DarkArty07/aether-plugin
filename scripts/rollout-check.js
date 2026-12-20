'use strict';

const { isDeepStrictEqual } = require('node:util');

const GRANTS_KEY = '.aether/autonomy/grants.json';

function compareSeeded(before, after) {
  const problems = [];
  for (const [key, value] of Object.entries(before)) {
    if (!Object.hasOwn(after, key)) problems.push(`${key} missing`);
    else if (after[key] !== value) {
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

module.exports = { compareSeeded, buildPlan, GRANTS_KEY };

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const pluginKey = 'aether@aether-plugin';
  const settingsKey = 'claude/settings.json';
  const { spawnSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..');
  const args = process.argv.slice(2);
  const candidate = args.length === 0 ? 'HEAD' : args.length === 2 && args[0] === '--candidate' ? args[1] : null;
  const scratch = path.join(root, '.aether', 'tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(scratch, 'aether-rollout-'));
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
    if (r.error || r.status !== 0) throw new Error(r.error?.message || (r.stderr || r.stdout || `exit ${r.status}`).trim());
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
  }
  function seed(e) {
    const settingsPath = path.join(e.dir, settingsKey);
    const settings = readJson(settingsPath, {});
    const config = (settings.pluginConfigs ??= {});
    const plugin = (config[pluginKey] ??= {});
    const options = (plugin.options ??= {});
    Object.assign(options, { ops: true, superdelegation: false, quotabrake: '93' });
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
    const files = {
      [GRANTS_KEY]: '{"grants":[],"revoked":[]}\n',
      'home/.aether/memory/OWNER.md': 'rollout memory\n',
      '.agents/lessons.jsonl': '{"lesson":"rollout"}\n',
      'specs/rollout/tasks.md': '# rollout plan\n',
      '.aether/continuity/state.json': '{"rollout":true}\n',
    };
    for (const [key, value] of Object.entries(files)) {
      const file = path.join(e.dir, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value);
    }
    return { files, options };
  }
  function verify(e, { files, options }) {
    const after = {};
    for (const key of Object.keys(files)) {
      try { after[key] = fs.readFileSync(path.join(e.dir, key), 'utf8'); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    const result = compareSeeded(files, after);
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
      if (check('baseline install', () => install(update, baseline))) {
        const before = seed(update);
        if (check('update install', () => install(update, current, { switchSource: true }))) {
          check('update seeded state', () => verify(update, before));
          if (check('rollback install', () => install(update, baseline, { switchSource: true }))) {
            check('rollback seeded state', () => verify(update, before));
          }
        }
      }
    }
  } catch (e) { failed = true; console.log(`FAIL rollout: ${e.message.replace(/\s+/g, ' ')}`); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (failed) process.exitCode = 1;
}
