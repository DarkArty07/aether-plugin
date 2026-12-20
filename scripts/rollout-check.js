'use strict';

const GRANTS_KEY = '.aether/autonomy/grants.json';

function compareSeeded(before, after) {
  const problems = [];
  for (const [key, value] of Object.entries(before)) {
    if (!(key in after)) problems.push(`${key} missing`);
    else if (after[key] !== value) {
      let widened = false;
      if (key === GRANTS_KEY) {
        try {
          const oldGrants = JSON.parse(value).grants;
          const newGrants = JSON.parse(after[key]).grants;
          widened = Array.isArray(oldGrants) && Array.isArray(newGrants) &&
            newGrants.some((grant) => !oldGrants.some((old) => JSON.stringify(old) === JSON.stringify(grant)));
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
  function run(cmd, argv, cwd, environment = process.env) {
    const r = spawnSync(cmd, argv, { cwd, env: environment, encoding: 'utf8', timeout: 30000 });
    if (r.error || r.status !== 0) throw new Error(r.error?.message || (r.stderr || r.stdout || `exit ${r.status}`).trim());
  }
  function clone(name, revision) {
    const dest = path.join(tmp, name);
    run('git', ['-c', 'protocol.file.allow=always', 'clone', '--local', '--no-hardlinks', '--no-checkout', root, dest], tmp);
    run('git', ['checkout', '--detach', revision], dest);
    return dest;
  }
  function environment(name) {
    const dir = path.join(tmp, name);
    const home = path.join(dir, 'home');
    const config = path.join(dir, 'claude');
    const data = path.join(dir, 'data');
    for (const p of [dir, home, config, data]) fs.mkdirSync(p, { recursive: true });
    return { dir, env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: config, AETHER_DATA_DIR: data } };
  }
  function install(e, source) {
    run('claude', ['plugin', 'marketplace', 'add', source], e.dir, e.env);
    run('claude', ['plugin', 'install', 'aether@aether-plugin'], e.dir, e.env);
  }
  function replace(e, source) {
    install(e, source);
    throw new Error('local marketplace replacement could not be verified');
  }
  function seed(e) {
    const files = {
      'claude/settings.json': '{"aetherRolloutOption":true}\n',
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
    return files;
  }
  function verify(e, before) {
    const after = {};
    for (const key of Object.keys(before)) {
      try { after[key] = fs.readFileSync(path.join(e.dir, key), 'utf8'); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    const result = compareSeeded(before, after);
    if (!result.ok) throw new Error(result.problems.join('; '));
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
        if (check('update install', () => replace(update, current))) {
          check('update seeded state', () => verify(update, before));
          if (check('rollback install', () => replace(update, baseline))) check('rollback seeded state', () => verify(update, before));
        }
      }
    }
  } catch (e) { failed = true; console.log(`FAIL rollout: ${e.message.replace(/\s+/g, ' ')}`); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (failed) process.exitCode = 1;
}
