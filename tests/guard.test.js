'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const { decide, irreversibleClass, redactCommand } = require('../plugins/aether/lib/guard.js')
const { markSession } = require('../plugins/aether/lib/session.js')
const { pendingFile, readPending } = require('../plugins/aether/lib/pending.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')

const GUARD_BIN = path.join(PLUGIN, 'bin', 'aether-guard')
const SPEC = '/repo/docs/superpowers/specs/2026-10-08-x-design.md'
const PLAN = '/repo/docs/superpowers/plans/2026-10-08-x.md'
const KIT_SPEC = '/repo/specs/001-login/spec.md'
const KIT_PLAN = '/repo/specs/001-login/plan.md'
const KIT_TASKS = '/repo/specs/001-login/tasks.md'
const CONSTITUTION = '/repo/.specify/memory/constitution.md'
const PROTECTED_FILES = [SPEC, PLAN, KIT_SPEC, KIT_PLAN, KIT_TASKS, CONSTITUTION]

const call = (tool, input, who = {}) => ({ hook_event_name: 'PreToolUse', cwd: '/repo', tool_name: tool, tool_input: input, ...who })
const lead = { agent_type: 'aether:lead' }
const writer = { agent_id: 'a2', agent_type: 'aether:writer' }
const designer = { agent_id: 'a1', agent_type: 'aether:designer' }
const implementer = { agent_id: 'a3', agent_type: 'aether:implementer' }
// Every agent that is neither the main session nor the Lead or the Writer.
const others = [
  implementer,
  { agent_id: 'a4', agent_type: 'aether:supervisor' },
  { agent_id: 'a5', agent_type: 'aether:reviewer' },
  { agent_id: 'a6', agent_type: 'aether:judge' },
  designer,
  { agent_id: 'a7', agent_type: 'general-purpose' },
  { agent_id: 'a8', agent_type: 'workflow-subagent' },
  { agent_id: 'a9' },
  { agent_type: 'aether:implementer' },
]

// The reason the guard gives an agent that may not write a protected file.
const refusal = (file) => `In Aether mode only the Lead and the Writer write specs, plans and tasks. Hand this change to the Lead, or to the aether:writer agent, instead of editing ${file} yourself.`
// The three tools the guard checks on one file.
const writes = (file) => [
  ['Write', { file_path: file, content: 'x' }],
  ['Edit', { file_path: file, old_string: 'a', new_string: 'b' }],
  ['MultiEdit', { file_path: file, edits: [] }],
]

test('the Examiner writes only under .aether/exam/ and under the old .aether-exam/, and nothing else, a spec included', () => {
  const examiner = { agent_id: 'a4', agent_type: 'aether:examiner' }
  assert.equal(decide(call('Write', { file_path: '.aether-exam/c1.test.js', content: 'x' }, examiner)), null)
  assert.equal(decide(call('Write', { file_path: '.aether/exam/c1.test.js', content: 'x' }, examiner)), null)
  assert.equal(decide(call('Edit', { file_path: '/repo/.aether-exam/exam.json', old_string: 'a', new_string: 'b' }, examiner)), null)
  assert.equal(decide(call('Edit', { file_path: '/repo/.aether/exam/exam.json', old_string: 'a', new_string: 'b' }, examiner)), null)
  for (const file of ['src/app.js', 'specs/001-login/spec.md', '.aether-examples/x.js', '/elsewhere/.aether-exam-not/x', '.aether/examples/x.js', '.aether/exam-not/x']) {
    const d = decide(call('Write', { file_path: file, content: 'x' }, examiner))
    assert.ok(d, file)
    assert.match(d.reason, /^In Aether mode the Examiner writes only its exam, under \.aether\/exam\/ at the repository root\./, file)
  }
  assert.equal(decide(call('Write', { file_path: '.aether-exam/c1.test.js', content: 'x' }, implementer)), null, 'the rule is the Examiner\'s alone')
  assert.equal(decide(call('Write', { file_path: '.aether/exam/c1.test.js', content: 'x' }, implementer)), null, 'the rule is the Examiner\'s alone')
})

test('the main session may write, edit and multi-edit the old and the new paths', () => {
  for (const file of PROTECTED_FILES) {
    for (const [tool, input] of writes(file)) {
      assert.equal(decide(call(tool, input)), null, `${tool} on ${file}`)
    }
  }
})

test('the Lead and the Writer may write, edit and multi-edit them too', () => {
  for (const who of [lead, writer]) {
    for (const file of PROTECTED_FILES) {
      for (const [tool, input] of writes(file)) {
        assert.equal(decide(call(tool, input, who)), null, `${tool} on ${file} by ${who.agent_type}`)
      }
    }
  }
})

test('every other agent is refused, and the reason names the file', () => {
  for (const who of others) {
    for (const file of PROTECTED_FILES) {
      for (const [tool, input] of writes(file)) {
        const d = decide(call(tool, input, who))
        assert.ok(d, `${tool} on ${file} by ${JSON.stringify(who)}`)
        assert.equal(d.reason, refusal(file))
      }
    }
  }
})

test('NotebookEdit is checked by its notebook_path', () => {
  const notebook = '/repo/docs/superpowers/plans/n.ipynb'
  assert.equal(decide(call('NotebookEdit', { notebook_path: notebook, new_source: 'x' }, writer)), null)
  assert.equal(decide(call('NotebookEdit', { notebook_path: notebook, new_source: 'x' }, implementer)).reason, refusal(notebook))
})

test('other tools and malformed input get no decision', () => {
  assert.equal(decide(call('Bash', { command: 'echo x > docs/superpowers/specs/a.md' }, implementer)), null)
  assert.equal(decide(call('Write', {}, implementer)), null)
  assert.equal(decide(call('Write', { file_path: 42 }, implementer)), null)
  assert.equal(decide(null), null)
  assert.equal(decide({}), null)
})

test('relative paths are resolved against the hook cwd', () => {
  assert.equal(decide(call('Write', { file_path: 'docs/superpowers/specs/new.md', content: 'x' }, implementer)).reason, refusal('/repo/docs/superpowers/specs/new.md'))
  assert.equal(decide({ ...call('Write', { file_path: 'superpowers/plans/new.md', content: 'x' }, implementer), cwd: '/repo/docs' }).reason, refusal('/repo/docs/superpowers/plans/new.md'))
  assert.equal(decide({ ...call('Write', { file_path: '001-login/spec.md', content: 'x' }, implementer), cwd: '/repo/specs' }).reason, refusal('/repo/specs/001-login/spec.md'))
  assert.equal(decide({ ...call('Write', { file_path: 'specs/new.md', content: 'x' }, implementer), cwd: '/repo' }), null)
})

test('only the old and the new protected places are protected', () => {
  for (const file of [
    '/repo/README.md',
    '/repo/docs/superpowers/specs-old/x.md',
    '/repo/docs/superpowers/plansx/y.md',
    '/repo/mydocs/superpowers/specs/x.md',
    '/repo/docs/superpowers/x.md',
    '/repo/.specify/constitution.md',
    '/repo/specify/memory/constitution.md',
    '/repo/.specify/memory/constitution.md.bak',
  ]) {
    assert.equal(decide(call('Write', { file_path: file, content: 'x' }, implementer)), null, file)
  }
  assert.ok(decide(call('Write', { file_path: '/repo/packages/app/docs/superpowers/specs/x.md', content: 'x' }, implementer)))
  assert.ok(decide(call('Write', { file_path: '/repo/packages/app/specs/002-api/tasks.md', content: 'x' }, implementer)))
})

test('a specs folder with no Spec Kit spec, plan or tasks file is allowed for every agent', () => {
  for (const file of [
    '/repo/specs/unit/foo.test.js',
    '/repo/specs/unit/spec.md',
    '/repo/src/specs/notes.md',
    '/repo/specs/1-login/spec.md',
    '/repo/specs/0001-login/spec.md',
    '/repo/specs/001/spec.md',
    '/repo/specs/001-login/notes.md',
    '/repo/specs/001-login/sub/spec.md',
    '/repo/specs/001-login/spec.md.bak',
    '/repo/myspecs/001-login/spec.md',
  ]) {
    for (const who of [{}, lead, writer, ...others]) {
      assert.equal(decide(call('Write', { file_path: file, content: 'x' }, who)), null, `${file} by ${JSON.stringify(who)}`)
    }
  }
})

test('the Spec Kit constitution is protected', () => {
  assert.equal(decide(call('Write', { file_path: CONSTITUTION, content: 'x' }, implementer)).reason, refusal(CONSTITUTION))
  assert.equal(decide(call('Edit', { file_path: CONSTITUTION, old_string: 'a', new_string: 'b' }, lead)), null)
})

test('a missing cwd falls back to the process cwd, and ".." is resolved before the check', () => {
  const missing = decide({ tool_name: 'Write', tool_input: { file_path: 'docs/superpowers/specs/x.md', content: 'x' }, ...implementer })
  assert.equal(missing.reason, refusal(path.resolve('docs/superpowers/specs/x.md')))
  assert.ok(decide(call('Write', { file_path: '/repo/x/../docs/superpowers/specs/a.md', content: 'x' }, implementer)))
  assert.equal(decide(call('Write', { file_path: '/repo/docs/superpowers/specs/../notes.md', content: 'x' }, implementer)), null)
  assert.ok(decide(call('Write', { file_path: '/repo/specs/001-login/../001-login/spec.md', content: 'x' }, implementer)))
  assert.equal(decide(call('Write', { file_path: '/repo/specs/001-login/../spec.md', content: 'x' }, implementer)), null)
})

const GRANTS = '/repo/.aether/autonomy/grants.json'
const RUN_STATE = '/repo/.aether/autonomy/auto-20261009-200000-ab12/run.json'

test('no agent may write the autonomy registry or a run state, the Designer included', () => {
  const agents = [{}, designer, { agent_id: 'a3', agent_type: 'aether:implementer' }]
  for (const file of [GRANTS, RUN_STATE]) {
    for (const agent of agents) {
      for (const [tool, input] of [
        ['Write', { file_path: file, content: '{}' }],
        ['Edit', { file_path: file, old_string: 'a', new_string: 'b' }],
        ['MultiEdit', { file_path: file, edits: [] }],
      ]) {
        const d = decide(call(tool, input, agent))
        assert.ok(d, `${tool} on ${file} by ${agent.agent_type || 'the Lead'}`)
        assert.match(d.reason, /written only by aether-autonomy/)
        assert.ok(d.reason.includes(file), 'the reason names the file')
      }
    }
  }
  assert.ok(decide(call('NotebookEdit', { notebook_path: GRANTS, new_source: 'x' })))
  assert.ok(decide({ ...call('Write', { file_path: 'autonomy/grants.json', content: '{}' }), cwd: '/repo/.aether' }))
})

test('the diary, the brief and lookalike paths stay writable', () => {
  for (const file of [
    '/repo/.aether/autonomy/auto-20261009-200000-ab12/diary.md',
    '/repo/.aether/autonomy/auto-20261009-200000-ab12/brief.md',
    '/repo/.aether/autonomy/auto-20261009-200000-ab12/run.json.bak',
    '/repo/.aether/autonomy/auto-20261009-200000-ab12/sub/run.json',
    '/repo/.aether/autonomy/x/grants.json',
    '/repo/.aether/autonomy-old/grants.json',
    '/repo/.aether/grants.json',
  ]) {
    assert.equal(decide(call('Write', { file_path: file, content: 'x' })), null, file)
  }
})

// Runs the bin in a data directory where session s1 is an Aether session, unless marked is false.
function guard(t, stdin, { marked = true } = {}) {
  const data = tempDir(t, 'aether-data-')
  if (marked) markSession(data, 's1')
  const env = { ...process.env, AETHER_DATA_DIR: data }
  return spawnSync(process.execPath, [GUARD_BIN], { input: stdin, encoding: 'utf8', env })
}
const inSession = (input) => ({ session_id: 's1', ...input })

test('outside an Aether session the guard allows what it would refuse, autonomy files included', (t) => {
  for (const input of [
    call('Write', { file_path: SPEC, content: 'x' }, implementer),
    call('Edit', { file_path: PLAN, old_string: 'a', new_string: 'b' }, { agent_id: 'a2', agent_type: 'general-purpose' }),
    call('Write', { file_path: '/repo/.aether/autonomy/grants.json', content: '{}' }),
  ]) {
    const r = guard(t, JSON.stringify(inSession(input)), { marked: false })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '')
  }
})

test('aether-guard prints a deny decision for an agent that may not write specs', (t) => {
  const r = guard(t, JSON.stringify(inSession(call('Write', { file_path: SPEC, content: 'x' }, implementer))))
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse')
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(out.hookSpecificOutput.permissionDecisionReason, refusal(SPEC))
})

test('aether-guard stays silent when it allows, and on input it cannot read', (t) => {
  for (const stdin of [
    JSON.stringify(inSession(call('Write', { file_path: SPEC, content: 'x' }))),
    JSON.stringify(inSession(call('Write', { file_path: SPEC, content: 'x' }, writer))),
    '',
    'not json',
    '[]',
  ]) {
    const r = guard(t, stdin)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '')
  }
})

test('in an Aether session the main session, the Lead and the Writer may write specs, and every other agent is refused', (t) => {
  for (const who of [{}, lead, writer]) {
    const r = guard(t, JSON.stringify(inSession(call('Write', { file_path: KIT_SPEC, content: 'x' }, who))))
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '', JSON.stringify(who))
  }
  for (const who of others) {
    const r = guard(t, JSON.stringify(inSession(call('Write', { file_path: KIT_SPEC, content: 'x' }, who))))
    assert.equal(r.status, 0, r.stderr)
    const out = JSON.parse(r.stdout)
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny', JSON.stringify(who))
    assert.equal(out.hookSpecificOutput.permissionDecisionReason, refusal(KIT_SPEC))
  }
})

test('hooks.json runs aether-guard before Write, Edit, MultiEdit and NotebookEdit, and before Bash', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'))
  const entries = hooks.hooks.PreToolUse
  const guardHook = [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/bin/aether-guard"' }]
  assert.equal(entries.length, 2)
  assert.equal(entries[0].matcher, 'Write|Edit|MultiEdit|NotebookEdit')
  assert.deepEqual(entries[0].hooks, guardHook)
  assert.equal(entries[1].matcher, 'Bash')
  assert.deepEqual(entries[1].hooks, guardHook)
  // The SessionStart hook and the usage meter stay as they were.
  assert.equal(hooks.hooks.SessionStart[0].matcher, 'startup|resume|clear|compact|fork')
  assert.deepEqual(hooks.modules, ['./register.js'])
})

test('a session id that is missing or could leave the data directory counts as no Aether session', (t) => {
  for (const id of [undefined, '', '../s1', 'a/b', 42]) {
    const r = guard(t, JSON.stringify({ ...call('Write', { file_path: SPEC, content: 'x' }, implementer), session_id: id }))
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '', String(id))
  }
})

// Bash: the classifier first, then the bin's path that records a command or refuses it.

test('irreversibleClass gives the class of each listed form', () => {
  const forms = {
    push: ['git push', 'git push origin main', 'git push --force-with-lease origin feature/x'],
    'merge-main': ['gh pr merge 12 --squash'],
    publish: [
      'npm publish',
      'pnpm publish',
      'yarn publish',
      'yarn npm publish',
      'cargo publish',
      'twine upload dist/*',
      'gem push pkg.gem',
      'docker push app:1',
      'gh release create v1',
    ],
    deploy: [
      'kubectl apply -f x.yaml',
      'kubectl delete pod x',
      'terraform apply',
      'terraform destroy',
      'helm install web ./chart',
      'helm upgrade web ./chart',
      'fly deploy',
      'flyctl deploy --remote-only',
      'firebase deploy',
      'serverless deploy',
      'sls deploy --stage prod',
      'gcloud app deploy',
      'gcloud run deploy svc',
      'netlify deploy --prod',
      'netlify deploy --dir=dist --prod',
      'vercel --prod',
      'vercel deploy --prod',
    ],
    delete: [
      'git branch -D old',
      'git reset --hard',
      'git reset --hard HEAD~1',
      'git clean -f',
      'git clean -fd',
      'git clean -fdx',
      'git clean --force',
      'rm -rf /',
      'rm -fr ~',
      'rm -rf ~/x',
      'rm -rf $HOME',
      'rm -r -f $HOME/x',
      'rm --recursive --force "/"',
      'rm -rf ..',
    ],
    credentials: [
      'gh auth login',
      'gh auth refresh',
      'gh auth token',
      'gh secret set TOKEN',
      'gh secret delete TOKEN',
      'npm token create',
      'aws configure',
      'aws iam create-access-key --user-name ci',
    ],
  }
  for (const [cls, commands] of Object.entries(forms)) {
    for (const command of commands) assert.equal(irreversibleClass(command), cls, command)
  }
})

test('a forced removal is risky only when its target is the root, a home, a parent or the current directory, or one of their children', () => {
  for (const target of [
    '/', '/*', '/etc', '/etc/', '/etc/*', '/home/',
    '~', '~/', '~/*', '~/.ssh', '~/.ssh/*',
    '$HOME', '$HOME/', '$HOME/*', '$HOME/.ssh',
    '${HOME}', '${HOME}/*', '${HOME}/.ssh',
    '..', '../', '../..', '../*', '../../*',
    '.', './', './*', '*',
  ]) {
    assert.equal(irreversibleClass(`rm -rf ${target}`), 'delete', target)
  }
  // A deeper path, such as a build folder or a unit's worktree, is not risky.
  for (const target of [
    '/tmp/build', '/tmp/build/', '/repo/.aether/worktrees/run/unit', '../x', '../../x', '~/x/y', '~/.ssh/id_rsa',
    '$HOME/x/y', '${HOME}/x/y', './dist', './dist/*', 'build', 'build/*', '*.log', '..x', '.hidden',
  ]) {
    assert.equal(irreversibleClass(`rm -rf ${target}`), null, target)
  }
})

test('a dry run of a publish or a deploy is not irreversible, and the other classes still are', () => {
  for (const command of [
    'npm publish --dry-run',
    'npm publish --dry-run=true',
    'cargo publish --dry-run',
    'kubectl apply -f x.yaml --dry-run=client',
    'kubectl delete pod x --dry-run=server',
    'helm install web ./chart --dry-run',
    'netlify deploy --prod --dry-run',
    'bash -c "npm publish --dry-run"',
  ]) {
    assert.equal(irreversibleClass(command), null, command)
  }
  assert.equal(irreversibleClass('npm publish --tag next'), 'publish')
  assert.equal(irreversibleClass('kubectl apply -f x.yaml'), 'deploy')
  assert.equal(irreversibleClass('gh pr merge 1 --dry-run'), 'merge-main')
})

test('a heredoc body is text, and the command line after its delimiter is still read', () => {
  assert.equal(irreversibleClass('cat > release.sh <<EOF\nnpm publish\nEOF'), null)
  assert.equal(irreversibleClass("cat > release.sh <<'EOF'\nnpm publish\nEOF"), null)
  assert.equal(irreversibleClass('cat > release.sh <<"EOF"\nnpm publish\nEOF'), null)
  assert.equal(irreversibleClass('cat > release.sh <<-EOF\n\tnpm publish\n\tEOF'), null)
  assert.equal(irreversibleClass('cat <<EOF\nnpm publish\nEOF\ngit push'), 'push')
  assert.equal(irreversibleClass("cat <<'EOF' > release.sh\nnpm publish\nEOF\n\ngit push origin main"), 'push')
  assert.equal(irreversibleClass('cat <<EOF\nnpm publish\nEOFX\nEOF\ngit push origin'), 'push')
  assert.equal(irreversibleClass('cat <<EOF; npm publish\nbody\nEOF'), 'publish')
  assert.equal(irreversibleClass('cat <<A <<B\nx\nA\nnpm publish\nB'), null)
  // A body with no delimiter runs to the end of the command.
  assert.equal(irreversibleClass('cat <<EOF\nnpm publish\n'), null)
  // A here-string has no body, and "<<" inside quotes is text.
  assert.equal(irreversibleClass('cat <<< x\ngit push'), 'push')
  assert.equal(irreversibleClass('cat <<<"x"\ngit push'), 'push')
  assert.equal(irreversibleClass('echo "<<EOF"\ngit push'), 'push')
})

test('irreversibleClass gives null to dry runs, quoted text, look-alikes and harmless forms', () => {
  for (const command of [
    'git push --dry-run',
    'git push -n origin x',
    'echo "git push"',
    "echo 'gh pr merge'",
    'git status && echo done',
    'git pushx',
    'npm publishing',
    'rm -rf build',
    'rm -rf ./dist',
    'rm -r notes',
    'rm -f notes',
    'kubectl get pods',
    'vercel',
    'git branch -d old',
    'git reset HEAD~1',
    'git clean -n',
    '',
    42,
    undefined,
  ]) {
    assert.equal(irreversibleClass(command), null, String(command))
  }
})

test('irreversibleClass reads each segment, past sudo, env and assignments, and never splits inside quotes', () => {
  assert.equal(irreversibleClass('npm test && git push'), 'push')
  assert.equal(irreversibleClass('cd x; sudo env FOO=1 npm publish'), 'publish')
  assert.equal(irreversibleClass('git status\ngit push'), 'push')
  assert.equal(irreversibleClass('git status || git push'), 'push')
  assert.equal(irreversibleClass('git status | git push'), 'push')
  assert.equal(irreversibleClass('FOO=1 BAR=2 git push'), 'push')
  assert.equal(irreversibleClass('git status && echo done && git push --dry-run'), null)
  assert.equal(irreversibleClass('echo "a; git push"'), null)
  assert.equal(irreversibleClass("echo 'a && git push'; git status"), null)
  // A backslash keeps the semicolon in its word; an escaped quote does not open a quote.
  assert.equal(irreversibleClass('echo a\\; git push'), null)
  assert.equal(irreversibleClass('echo \\"; git push'), 'push')
  // Quotes come off the words, as the shell takes them.
  assert.equal(irreversibleClass('"git" push'), 'push')
  assert.equal(irreversibleClass("git 'push' origin"), 'push')
  assert.equal(irreversibleClass('git \\\npush'), 'push')
})

test('irreversibleClass reads past git options before the subcommand', () => {
  for (const command of [
    'git -C ../other push',
    'git -c user.name=x push origin main',
    'git -c k=v -C ../other push',
    'git --git-dir=.git/x push',
    'git --git-dir .git/x push',
    'git --work-tree=../wt push',
    'git --work-tree ../wt push',
    'git --no-pager push',
    'git --namespace ns --exec-path=/p -C x push',
    'sudo git -C ../other push',
  ]) {
    assert.equal(irreversibleClass(command), 'push', command)
  }
  assert.equal(irreversibleClass('git -C ../other branch -D old'), 'delete')
  assert.equal(irreversibleClass('git --no-pager reset --hard'), 'delete')
  assert.equal(irreversibleClass('git -C ../other status'), null)
})

test('a local git merge is not irreversible, and the push that publishes it is', () => {
  assert.equal(irreversibleClass('git merge feature/x'), null)
  assert.equal(irreversibleClass('git -C ../other merge main'), null)
  assert.equal(irreversibleClass('git --no-pager merge --no-ff x'), null)
  assert.equal(irreversibleClass('git merge main && git push'), 'push')
})

test('irreversibleClass drops the exec prefixes and their options, past sudo and env too', () => {
  for (const command of [
    'timeout 30 git push',
    'timeout -s KILL 30 git push',
    'timeout -s9 30 git push',
    'timeout -k 5 --signal=TERM 30 git push',
    'timeout --preserve-status 30 git push',
    'nice git push',
    'nice -n 10 git push',
    'nice -10 git push',
    'nohup git push origin main',
    'time git push',
    'time -p git push',
    'command git push',
    'command -p git push',
    'exec git push',
    'exec -a NAME git push',
    'nohup nice -n 5 timeout 10 git push',
    'sudo -u root git push',
    'sudo -H -E git push',
    'sudo -- git push',
    'sudo -u root env -u X FOO=1 git push',
    'env -i git push',
    'env -u NAME git push',
    'env -u BAR -i FOO=1 git push',
    'sudo -g staff -C 5 -D /x git push',
    'sudo -p "%p" -h host git push',
    'timeout --kill-after 5 30 git push',
    'timeout -k5 30 git push',
  ]) {
    assert.equal(irreversibleClass(command), 'push', command)
  }
  assert.equal(irreversibleClass('timeout 30 npm publish'), 'publish')
  assert.equal(irreversibleClass('nice -n 10 npm publish'), 'publish')
  assert.equal(irreversibleClass('timeout 30 git status'), null)
  assert.equal(irreversibleClass('nice -n 10 echo git push'), null)
})

test('a substitution or backquote inside double quotes runs, and its segments sit where it appears', () => {
  assert.equal(irreversibleClass('echo "$(git push origin main)"'), 'push')
  assert.equal(irreversibleClass('echo "`git push origin main`"'), 'push')
  assert.equal(irreversibleClass('bash -c "git push origin main"'), 'push')
  assert.equal(irreversibleClass('bash -c "echo \\"$(git push)\\""'), 'push')
  assert.equal(irreversibleClass('echo "x$(git push)y"'), 'push')
  assert.equal(irreversibleClass('echo "$(echo "$(git push)")"'), 'push')
  assert.equal(irreversibleClass('echo "$( (git push) )"'), 'push')
  // The first class in reading order decides, inside quotes as outside.
  assert.equal(irreversibleClass('echo "$(npm publish)"; git push'), 'publish')
  assert.equal(irreversibleClass('git push; echo "$(npm publish)"'), 'push')
  // The command that holds the substitution is still classed itself.
  assert.equal(irreversibleClass('git push "$(echo origin)"'), 'push')
  assert.equal(irreversibleClass('echo "$(echo git push)"'), null)
})

test('quoted text inside a substitution, single quotes and escapes stay text', () => {
  assert.equal(irreversibleClass('echo "$(echo "git push")"'), null)
  assert.equal(irreversibleClass(`echo "$(echo 'git push')"`), null)
  assert.equal(irreversibleClass("echo '$(git push)'"), null)
  assert.equal(irreversibleClass("echo '`git push`'"), null)
  assert.equal(irreversibleClass('echo "\\$(git push)"'), null)
  assert.equal(irreversibleClass('echo "\\`git push\\`"'), null)
  // A ")" inside quotes does not end the substitution early.
  assert.equal(irreversibleClass(`echo "$(echo ')'; git push)"`), 'push')
  assert.equal(irreversibleClass('echo "$(echo ")")"'), null)
})

test('an arithmetic expansion inside double quotes is text only with its matching "))"', () => {
  assert.equal(irreversibleClass('echo "$((1 + 2))"'), null)
  assert.equal(irreversibleClass('echo "$((git + push))"'), null)
  assert.equal(irreversibleClass('echo "$(((1 + 2) * 3))"'), null)
  // A substitution inside the arithmetic still runs.
  assert.equal(irreversibleClass('echo "$(( $(git push) + 1 ))"'), 'push')
  assert.equal(irreversibleClass('echo "$(echo $((1 + 2)); git push origin main)"'), 'push')
  assert.equal(irreversibleClass('echo "$(echo $(((1+2))); git push origin main)"'), 'push')
  // A subshell that ends in "))" is "$( plus subshells, not arithmetic.
  assert.equal(irreversibleClass('echo "$((git push origin main); (echo ok))"'), 'push')
  assert.equal(irreversibleClass('echo "$((echo ok); (git push))"'), 'push')
  assert.equal(irreversibleClass('echo "$((echo ok); git push origin main)"'), 'push')
  assert.equal(irreversibleClass("echo \"$((echo '))'); git push origin main)\""), 'push')
  assert.equal(irreversibleClass("echo \"$((echo '('); git push origin main)\""), 'push')
})

test('a heredoc inside a quoted substitution keeps its body as text, quotes and ")" included', () => {
  assert.equal(irreversibleClass('gh issue create --body "$(cat <<\'EOF\'\na " quoted\nrm -rf /\nEOF\n)"'), null)
  assert.equal(irreversibleClass('gh issue create --body "$(cat <<\'EOF\'\nTitle "x"\n) ; git push\nEOF\n)"'), null)
  assert.equal(irreversibleClass('gh issue create --body "$(cat <<\'EOF\'\nHe said "ok\ngit reset --hard abc123\nEOF\n)"'), null)
  assert.equal(irreversibleClass('gh issue create --body "$(cat <<\'EOF\'\nHe said "run `git reset --hard abc123` now" and left.\nEOF\n)"'), null)
  assert.equal(irreversibleClass('echo "$(cat <<\'EOF\'\n$(git push)\nEOF\n)"'), null)
  assert.equal(irreversibleClass('echo "$(cat <<\'EOF\'\n`git push`\nEOF\n)"'), null)
  // The command after the substitution is still read.
  assert.equal(irreversibleClass('echo "$(cat <<\'EOF\'\nbody\nEOF\n)" && git push'), 'push')
})

test('a heredoc with an unquoted delimiter expands substitutions and backquotes in its body', () => {
  assert.equal(irreversibleClass('echo "$(cat <<EOF\n$(git push)\nEOF\n)"'), 'push')
  assert.equal(irreversibleClass('echo "$(cat <<EOF\n`git push`\nEOF\n)"'), 'push')
  assert.equal(irreversibleClass('cat <<EOF\n$(git push)\nEOF'), 'push')
  assert.equal(irreversibleClass("cat <<'EOF'\n$(git push)\nEOF"), null)
  assert.equal(irreversibleClass('cat <<EOF\n\\$(git push)\nEOF'), null)
  // Plain lines of the body are text either way.
  assert.equal(irreversibleClass('echo "$(cat <<EOF\ngit push\nEOF\n)"'), null)
})

test('an unterminated substitution or backquote inside double quotes is read as code, and deep nesting does not throw', () => {
  assert.equal(irreversibleClass('echo "$(git push'), 'push')
  assert.equal(irreversibleClass('echo "`git push'), 'push')
  assert.equal(irreversibleClass('echo "' + '$('.repeat(200) + 'git push' + ')'.repeat(200) + '"'), 'push')
  assert.doesNotThrow(() => irreversibleClass('echo "' + '$('.repeat(200) + 'git push' + ')'.repeat(200) + '"'))
  assert.doesNotThrow(() => irreversibleClass('echo "' + '$('.repeat(500)))
  assert.doesNotThrow(() => irreversibleClass('echo "' + '$(( '.repeat(500) + '1' + ' ))'.repeat(500) + '"'))
  let deep = 'git push origin main'
  for (let i = 0; i < 20; i++) deep = `echo "$(${deep})"`
  assert.equal(irreversibleClass(deep), 'push')
})

test('irreversibleClass reads a subshell, a group, a substitution and a background job as segments', () => {
  assert.equal(irreversibleClass('(cd x && git push)'), 'push')
  assert.equal(irreversibleClass('{ git push; }'), 'push')
  assert.equal(irreversibleClass('{ echo x; } && npm publish'), 'publish')
  assert.equal(irreversibleClass('echo $(git push)'), 'push')
  assert.equal(irreversibleClass('echo `git push`'), 'push')
  assert.equal(irreversibleClass('echo x & git push'), 'push')
  assert.equal(irreversibleClass('npm publish&'), 'publish')
  // Quoted, or inside a word, the same characters are text.
  assert.equal(irreversibleClass('echo "(git push)"'), null)
  assert.equal(irreversibleClass("echo '`git push`'"), null)
  assert.equal(irreversibleClass('find . -exec echo {} \\;'), null)
  assert.equal(irreversibleClass('echo a{git,push}'), null)
  assert.equal(irreversibleClass('echo ${HOME}'), null)
})

// A command that runs the script `git push` through `levels` nested `bash -c` calls.
const nested = (script, levels) => (levels === 0 ? script : `bash -c ${JSON.stringify(nested(script, levels - 1))}`)

test('irreversibleClass classes the script that a shell or eval runs, down to three levels of nesting', () => {
  for (const command of [
    'bash -c "git push"',
    "sh -c 'git push origin main'",
    'bash -lc "git push"',
    'bash -xc "git push"',
    'bash --norc -c "git push"',
    'sudo bash -c "git push"',
    'bash -c "git status; git push"',
    'eval "git push"',
    'eval git push',
    'eval "eval \'git push\'"',
  ]) {
    assert.equal(irreversibleClass(command), 'push', command)
  }
  assert.equal(irreversibleClass('zsh -c "npm publish"'), 'publish')
  assert.equal(irreversibleClass('dash -c "npm publish"'), 'publish')
  assert.equal(irreversibleClass(nested('git push', 1)), 'push')
  assert.equal(irreversibleClass(nested('git push', 3)), 'push')
  assert.equal(irreversibleClass(nested('git push', 4)), null)
  for (const command of ['bash -c "echo git push"', 'bash script.sh', 'sh deploy.sh git push', 'bash -c', 'eval']) {
    assert.equal(irreversibleClass(command), null, command)
  }
})

test('redactCommand keeps only the subcommand of a credentials command', () => {
  assert.equal(redactCommand('gh secret set STRIPE_KEY --body sk_live_x', 'credentials'), 'gh secret set [arguments redacted]')
  assert.equal(redactCommand('sudo gh auth login --with-token < token.txt', 'credentials'), 'gh auth login [arguments redacted]')
  assert.equal(redactCommand('aws configure', 'credentials'), 'aws configure [arguments redacted]')
  assert.equal(redactCommand('npm test && bash -c "npm token create"', 'credentials'), 'npm token create [arguments redacted]')
})

test('redactCommand keeps only the subcommand of a credentials segment, even in a command of another class', () => {
  assert.equal(redactCommand('git push origin main && gh auth login --with-token', 'push'), 'gh auth login [arguments redacted]')
  assert.equal(redactCommand('git push && gh secret set NAME -b sk_live_x', 'push'), 'gh secret set [arguments redacted]')
  assert.equal(redactCommand('git push; bash -c "gh secret set NAME -b sk_live_x"', 'push'), 'gh secret set [arguments redacted]')
})

test('redactCommand replaces a secret variable, a secret flag and a URL user-info', () => {
  assert.equal(redactCommand('NPM_TOKEN=abc npm publish', 'publish'), 'NPM_TOKEN=[redacted] npm publish')
  assert.equal(redactCommand('npm publish --otp 123456', 'publish'), 'npm publish --otp [redacted]')
  assert.equal(redactCommand('git push https://me:ghp_x@github.com/o/r.git main', 'push'), 'git push https://[redacted]@github.com/o/r.git main')
})

test('redactCommand covers every secret name and flag, both forms of a flag, and keeps the rest as it is spelled', () => {
  assert.equal(
    redactCommand('export db_pass=x my_secret="a b" API_KEY=k NODE_ENV=prod npm   publish', 'publish'),
    'export db_pass=[redacted] my_secret=[redacted] API_KEY=[redacted] NODE_ENV=prod npm   publish',
  )
  assert.equal(
    redactCommand('npm publish --passwd x --secret=y --api-key k --auth=a --token t --body b', 'publish'),
    'npm publish --passwd [redacted] --secret=[redacted] --api-key [redacted] --auth=[redacted] --token [redacted] --body [redacted]',
  )
  assert.equal(redactCommand('npm   publish --otp 123456  --tag  next', 'publish'), 'npm   publish --otp [redacted]  --tag  next')
  assert.equal(redactCommand('git push https://user@host.example/x.git', 'push'), 'git push https://[redacted]@host.example/x.git')
})

test('redactCommand leaves a command with nothing to redact as it is', () => {
  for (const command of ['git push origin main', 'npm publish --tag next', 'rm -rf build', 'NODE_ENV=prod npm run build', 'git log --author=me', 'echo "a; b"']) {
    assert.equal(redactCommand(command, irreversibleClass(command)), command)
  }
})

const PUSH_QUOTE = 'apruebo push a origin main en esta ocasion'
const REASON = (cls) =>
  `Aether added this ${cls} command to the owner's list (.aether/pending.jsonl): it is irreversible and no grant covers it. Go on with the work that does not depend on it, and put it in your brief's "Espera tu sí".`

// Runs aether-guard on a Bash call from session s1 in cwd. The session is an Aether session unless marked is false.
function guardBash(t, command, { cwd, mode, marked = true, configDir = tempDir(t, 'aether-claude-') }) {
  const data = tempDir(t, 'aether-data-')
  if (marked) markSession(data, 's1')
  const env = { ...process.env, AETHER_DATA_DIR: data, CLAUDE_CONFIG_DIR: configDir }
  delete env.AETHER_IRREVERSIBLE
  if (mode !== undefined) env.AETHER_IRREVERSIBLE = mode
  const stdin = JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } })
  return spawnSync(process.execPath, [GUARD_BIN], { input: stdin, encoding: 'utf8', env })
}

// A transcript with one message from the owner, which a grant's quote is verified against.
function ownerTranscript(configDir, sessionId, text) {
  const folder = path.join(configDir, 'projects', '-home-owner-project')
  fs.mkdirSync(folder, { recursive: true })
  const message = {
    type: 'user',
    isSidechain: false,
    origin: { kind: 'human' },
    timestamp: '2026-10-09T19:32:31.611Z',
    message: { role: 'user', content: text },
  }
  fs.writeFileSync(path.join(folder, `${sessionId}.jsonl`), JSON.stringify(message) + '\n')
}

test('an irreversible command that no grant covers is recorded, and allowed in log mode', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
  const entries = readPending(repo.dir)
  assert.equal(entries.length, 1)
  const { time, ...rest } = entries[0]
  assert.equal(typeof time, 'number')
  assert.deepEqual(rest, { session: 's1', class: 'push', command: 'git push origin main', cwd: repo.dir, mode: 'log' })
})

test('the mode is enforce only when AETHER_IRREVERSIBLE is exactly enforce', (t) => {
  const repo = makeRepo(t)
  for (const mode of ['Enforce', 'on', '']) {
    assert.equal(guardBash(t, 'git push', { cwd: repo.dir, mode }).stdout, '', mode)
  }
  assert.deepEqual(readPending(repo.dir).map((e) => e.mode), ['log', 'log', 'log'])
})

test('in enforce mode the same command is refused with the reason that names its class, and recorded as enforce', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir, mode: 'enforce' })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REASON('push') },
  })
  assert.deepEqual(readPending(repo.dir).map((e) => e.mode), ['enforce'])
})

test('a command outside the classes is allowed silently and recorded nowhere', (t) => {
  const repo = makeRepo(t)
  for (const mode of [undefined, 'enforce']) {
    const r = guardBash(t, 'git status', { cwd: repo.dir, mode })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '')
  }
  assert.equal(fs.existsSync(pendingFile(repo.dir)), false)
})

test('outside an Aether session a push is allowed silently and recorded nowhere', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir, marked: false, mode: 'enforce' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
  assert.equal(fs.existsSync(pendingFile(repo.dir)), false)
})

test('outside a git repository a push is allowed silently and nothing is written', (t) => {
  const plain = tempDir(t, 'aether-plain-')
  const r = guardBash(t, 'git push origin main', { cwd: plain, mode: 'enforce' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
  assert.equal(fs.existsSync(path.join(plain, '.aether')), false)
})

test('a grant that covers the command lets it through silently, in either mode, and records nothing', (t) => {
  const repo = makeRepo(t)
  const configDir = tempDir(t, 'aether-claude-')
  ownerTranscript(configDir, 's1', PUSH_QUOTE)
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote: PUSH_QUOTE, session: 's1' }, { configDir }).ok, true)
  for (const mode of [undefined, 'enforce']) {
    const r = guardBash(t, 'git push origin main', { cwd: repo.dir, mode, configDir })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '')
  }
  assert.equal(fs.existsSync(pendingFile(repo.dir)), false)
})

test('a session grant for another session does not cover this one', (t) => {
  const repo = makeRepo(t)
  const configDir = tempDir(t, 'aether-claude-')
  ownerTranscript(configDir, 's2', PUSH_QUOTE)
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote: PUSH_QUOTE, session: 's2', scope: 'session' }, { configDir }).ok, true)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir, configDir })
  assert.equal(r.stdout, '')
  assert.deepEqual(readPending(repo.dir).map((e) => [e.session, e.mode]), [['s1', 'log']])
})

test('a chain needs a grant for every irreversible class it holds, heredocs included (R1, R2)', (t) => {
  const repo = makeRepo(t)
  const configDir = tempDir(t, 'aether-claude-')
  ownerTranscript(configDir, 's1', PUSH_QUOTE)
  assert.equal(autonomy.grant(repo.dir, { class: 'push', quote: PUSH_QUOTE, session: 's1' }, { configDir }).ok, true)

  const alone = guardBash(t, 'git push origin main', { cwd: repo.dir, mode: 'enforce', configDir })
  assert.equal(alone.stdout, '')
  assert.equal(fs.existsSync(pendingFile(repo.dir)), false)

  const chained = guardBash(t, 'git push origin main && npm publish', { cwd: repo.dir, mode: 'enforce', configDir })
  assert.equal(JSON.parse(chained.stdout).hookSpecificOutput.permissionDecisionReason, REASON('publish'))
  const heredoc = guardBash(t, "bash <<'EOF'\nnpm publish\nEOF", { cwd: repo.dir, mode: 'enforce', configDir })
  assert.equal(JSON.parse(heredoc.stdout).hookSpecificOutput.permissionDecision, 'deny')
  assert.deepEqual(readPending(repo.dir).map((e) => e.class), ['publish', 'publish'])
})

test('with no grant at all, each class of a chain is recorded and the command is allowed in log mode (R1)', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'git push origin main && npm publish', { cwd: repo.dir })
  assert.equal(r.stdout, '')
  assert.deepEqual(readPending(repo.dir).map((e) => [e.class, e.mode]), [['push', 'log'], ['publish', 'log']])
})

test('Bash cannot name the autonomy registry or a run state unless it only reads them (R3)', (t) => {
  const repo = makeRepo(t)
  const AUTONOMY_BIN = path.join(__dirname, '..', 'plugins', 'aether', 'bin', 'aether-autonomy')
  const id = 'auto-20261009-200000-ab12'
  const run = `.aether/autonomy/${id}/run.json`
  for (const command of [
    'echo "{}" > .aether/autonomy/grants.json',
    'cat extra >> .aether/autonomy/grants.json',
    'tee .aether/autonomy/grants.json </dev/null',
    'cp /tmp/fake.json .aether/autonomy/grants.json',
    'mv .aether/autonomy/grants.json /tmp/saved.json',
    `mv /tmp/fake.json ${run}`,
    'rm -f .aether/autonomy/grants.json',
    `sed -i 's/a/b/' ${run}`,
    `truncate -s 0 ${path.join(repo.dir, '.aether/autonomy/grants.json')}`,
    '> .aether/autonomy/grants.json',
    "bash <<'EOF'\ncat > .aether/autonomy/grants.json\nEOF",
    'bash -c "echo {} > .aether/autonomy/grants.json"',
    "bash 3</dev/null <<'EOF'\necho x > .aether/autonomy/grants.json\nEOF",
    "bash 0<&0 <<'EOF'\necho x > .aether/autonomy/grants.json\nEOF",
    "cd .aether/autonomy && echo '{}' > grants.json",
    "cd .aether/autonomy && (cd /tmp); echo '{}' > grants.json",
    "cd .aether/autonomy || cd /tmp; echo '{}' > grants.json",
    "printf '{}' | tee .aether/autonomy/grants.?son",
    'tee .aether/autonomy/gran[t]s.json < /dev/null',
    'tee .aether/autonomy/*/run.json < /dev/null',
    'rm .aether/autonomy/{grants,x}.json',
    "F=grants.json; echo '{}' > .aether/autonomy/$F",
    `python3 -c "open('.aether/autonomy/grants.json','w').write('{}')"`,
    `node -e "require('fs').writeFileSync('.aether/autonomy/grants.json','{}')"`,
    'rm -rf .aether',
    'rm -rf .aether/autonomy',
    'rm -rf .aether/auto*',
    'rm -rf .aether/autonomy/*',
    'mv .aether /tmp/saved-aether',
    'chmod -R 777 .aether',
    'cp -r /tmp/autonomy .aether/',
    'cp -ft.aether/autonomy /tmp/fake.json',
    'cp --target-directory=.aether/autonomy /tmp/fake.json',
    'cd .aether && rm -r autonomy',
    `printf '{}' | tee ${path.join(repo.dir, '.aether/autonomy/grants.?son')}`,
    'tee ../.aether/autonomy/gran[t]s.json < /dev/null',
    'tee .aether/autonomy/gran[a-z]s.json < /dev/null',
    'tee $PWD/.aether/autonomy/*.json < /dev/null',
    'tee .aether/autonomy/gran[!x]s.json < /dev/null',
    'tee .aether/autonomy/auto-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]/run.json < /dev/null',
    "bash -euo pipefail <<'EOF'\necho {} > .aether/autonomy/grants.json\nEOF",
    `rm -rf .aether/autonomy/${id}`,
    `mv .aether/autonomy/${id} .aether/broken-runs/`,
    `mv .aether/autonomy/${id} /tmp/x`,
    `env -C . mv .aether/autonomy/${id} /tmp/x`,
    `sudo -D . mv .aether/autonomy/${id} /tmp/x`,
    `cd plugins && mv ../.aether/autonomy/${id} /tmp/x`,
    `cd .aether/autonomy && mv ${id} /tmp/x`,
    'mv .aether/autonomy/grants.json .aether/broken-runs/',
    'echo x > .aether/autonomy/grants.json.bak',
    'ls -d .aether/autonomy/* > /tmp/l; xargs rm -rf < /tmp/l',
    'ls -d .aether/autonomy/* | xargs rm -rf',
    'echo .aether | xargs rm -rf',
    '/bin/rm -rf .aether',
    'rm -rf .aether//autonomy',
    'rm -rf .aether/./autonomy',
    'rm -rf .aether//',
    `/usr/bin/mv .aether/autonomy/${id} /tmp/x`,
    'grep "a;b" .aether/autonomy/grants.json',
    'cp a b; ls .aether',
    "grep 'a;b' .aether/autonomy/grants.json",
    "echo 'a; b' grants.json",
    'grep "x .aether/autonomy/grants.json',
    'bash -c "rm -rf .aether"',
    'cp a b; ls autonomy',
    `node -e "require('fs').rmSync('.aether/autonomy/grants.json')" ${AUTONOMY_BIN}`,
    `node -e "require('fs').rmSync('.aether/autonomy/grants.json')" x/aether-autonomy`,
    './aether-autonomy grant --quote "grants.json"',
    `FOO=1 node ${AUTONOMY_BIN} grant --quote "grants.json"`,
    `node ${AUTONOMY_BIN} grant --quote "grants.json"; ls`,
    'ls .aether/autonomy; rm x',
    'cat .aether/autonomy/grants.json && rm x',
    'cat .aether/autonomy/grants.json $(rm x)',
    "echo 'rm .aether/autonomy/grants.json' > /tmp/x.sh; sh /tmp/x.sh",
    'echo "rm -f .aether/autonomy/grants.json" | sh',
    'rm "$(echo .aether/autonomy/grants.json)"',
    'rg --pre rm x .aether/autonomy/grants.json',
    "sed -n 'w .aether/autonomy/grants.json' x",
    'cat .aether/autonomy/grants.json > /tmp/copy',
  ]) {
    const r = guardBash(t, command, { cwd: repo.dir })
    const out = JSON.parse(r.stdout)
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny', command)
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /written only by aether-autonomy/, command)
  }
  for (const command of [
    'cat .aether/autonomy/grants.json',
    'grep push .aether/autonomy/grants.json',
    'ls .aether/autonomy',
    'echo grants.json',
    'cat .aether/autonomy/grants.json | jq .',
    'ls /tmp/*.json',
    'tee .aether/autonomy/gran[x-z]s.json < /dev/null',
    'cat .aether/autonomy/grants.json |& jq .',
    `node ${AUTONOMY_BIN} grant --class push --quote "no toques grants.json"`,
    `node ${AUTONOMY_BIN} quarantine grants`,
    'aether-autonomy grant --class push --quote "no toques grants.json"',
    'cat .aether/autonomy/grants.json | grep push | wc -l',
    'mkdir -p .aether/runs/x',
    'rm -rf .aether/worktrees/old',
    'rm *.json',
    'mv a.txt b.txt',
    'cp -r src dst',
    `echo note >> .aether/autonomy/${id}/diary.md`,
    'jq . .aether/autonomy/grants.json',
    'git commit -m "document grants.json"',
    'gh issue create --body "grants.json and run.json"',
  ]) {
    assert.equal(guardBash(t, command, { cwd: repo.dir }).stdout, '', command)
  }
  assert.equal(guardBash(t, 'echo "{}" > .aether/autonomy/grants.json', { cwd: repo.dir, marked: false }).stdout, '')
})

test('a quoted > is text, not a redirection: a read that only quotes it is allowed (issue 180)', (t) => {
  const repo = makeRepo(t)
  for (const command of [
    'grep ">" .aether/autonomy/grants.json',
    "grep '>' .aether/autonomy/grants.json",
    'cat .aether/autonomy/grants.json | grep ">"',
    'grep "a > b" .aether/autonomy/grants.json',
    'echo "a > b"',
    'echo "x > .aether/autonomy/grants.json"',
    "echo 'x > .aether/autonomy/grants.json'",
    'echo "x > .aether/autonomy/other.json"',
  ]) {
    assert.equal(guardBash(t, command, { cwd: repo.dir }).stdout, '', command)
  }
})

test('a real redirection to a protected file is still refused, quoted text around it or not (issue 180)', (t) => {
  const repo = makeRepo(t)
  for (const command of [
    'echo x > .aether/autonomy/grants.json',
    'echo "a" > .aether/autonomy/grants.json',
    "echo 'a > b' > .aether/autonomy/grants.json",
    'echo x 2> .aether/autonomy/grants.json',
    'cat extra >> .aether/autonomy/grants.json',
    '> .aether/autonomy/grants.json',
    'bash -c "echo x > .aether/autonomy/grants.json"',
    'echo "unbalanced > .aether/autonomy/grants.json',
    "echo 'unbalanced > .aether/autonomy/grants.json",
    'echo x > .aether/autonomy/other.json',
    'echo "unbalanced > .aether/autonomy/other.json',
    "echo 'unbalanced > .aether/autonomy/other.json",
    'echo "unbalanced > .aether/autonomy/',
    'grep ">" .aether/autonomy/grants.json > /tmp/out',
  ]) {
    const r = guardBash(t, command, { cwd: repo.dir })
    const out = JSON.parse(r.stdout)
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny', command)
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /written only by aether-autonomy/, command)
  }
})

test('an error of the mention analysis refuses the command instead of allowing it (R3)', (t) => {
  const guard = require('../plugins/aether/lib/guard.js')
  const repo = makeRepo(t)
  t.mock.method(guard, 'protectedMention', () => {
    throw new Error('boom')
  })
  const res = guard.decideBash({ session_id: 's1', cwd: repo.dir, tool_input: { command: 'ls' } }, {})
  assert.ok(res && /written only by aether-autonomy/.test(res.reason), 'a failing analysis refuses')
})

test('a grant registry that cannot be read fails closed: the command is recorded, and refused in enforce mode (R4)', (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, '.aether', 'autonomy'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, '.aether', 'autonomy', 'grants.json'), '{ not json')
  const enforced = guardBash(t, 'git push origin main', { cwd: repo.dir, mode: 'enforce' })
  assert.equal(enforced.status, 0, enforced.stderr)
  assert.equal(JSON.parse(enforced.stdout).hookSpecificOutput.permissionDecision, 'deny')
  const logged = guardBash(t, 'git push origin main', { cwd: repo.dir })
  assert.equal(logged.stdout, '')
  assert.deepEqual(readPending(repo.dir).map((e) => [e.class, e.mode]), [['push', 'enforce'], ['push', 'log']])
})

test('the first record keeps .aether/ out of git, so the owner\'s list is not committed', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(readPending(repo.dir).length, 1)
  assert.ok(fs.readFileSync(path.join(repo.dir, '.git', 'info', 'exclude'), 'utf8').split('\n').includes('/.aether/'))
  assert.equal(repo.git('status', '--porcelain'), '')
})

test('a git exclude file that cannot be written leaves the command denied, and nothing is recorded', (t) => {
  const repo = makeRepo(t)
  const exclude = path.join(repo.dir, '.git', 'info', 'exclude')
  fs.rmSync(exclude, { force: true })
  fs.mkdirSync(exclude)
  const r = guardBash(t, 'git push origin main', { cwd: repo.dir, mode: 'enforce' })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /pending/i)
  assert.equal(fs.existsSync(pendingFile(repo.dir)), false)
})

test('the owner\'s list records a credentials command without its arguments, and never the secret', (t) => {
  const repo = makeRepo(t)
  const r = guardBash(t, 'gh secret set STRIPE_KEY --body sk_live_x', { cwd: repo.dir })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readPending(repo.dir).map((e) => [e.class, e.command]), [['credentials', 'gh secret set [arguments redacted]']])
  assert.equal(fs.readFileSync(pendingFile(repo.dir), 'utf8').includes('sk_live_x'), false)
})

test('the owner\'s list records a push without its URL password and a publish without its secret values', (t) => {
  const repo = makeRepo(t)
  guardBash(t, 'git push https://me:ghp_x@github.com/o/r.git main', { cwd: repo.dir })
  guardBash(t, 'NPM_TOKEN=s3cretvalue npm publish --otp 424242', { cwd: repo.dir })
  assert.deepEqual(readPending(repo.dir).map((e) => e.command), [
    'git push https://[redacted]@github.com/o/r.git main',
    'NPM_TOKEN=[redacted] npm publish --otp [redacted]',
  ])
  const file = fs.readFileSync(pendingFile(repo.dir), 'utf8')
  for (const secret of ['ghp_x', 's3cretvalue', '424242']) assert.equal(file.includes(secret), false, secret)
})

test('a command run by its path is classed by its name, wrappers and shells included', () => {
  assert.equal(irreversibleClass('/usr/bin/git push'), 'push')
  assert.equal(irreversibleClass('./node_modules/.bin/vercel --prod'), 'deploy')
  assert.equal(irreversibleClass('/usr/bin/sudo /usr/bin/npm publish'), 'publish')
  assert.equal(irreversibleClass("/bin/sh -c 'git push origin main'"), 'push')
  assert.equal(irreversibleClass('/usr/bin/git status'), null)
  assert.equal(irreversibleClass('/opt/tools/rm-cache --all'), null)
  // An assignment whose value is a path is still an assignment.
  assert.equal(irreversibleClass('PATH=/usr/bin:/bin git push'), 'push')
  assert.equal(irreversibleClass('GIT_DIR=/x/.git /usr/bin/git push'), 'push')
})

test('the file that GNU time -o writes is a target of the skill-install rule, like a redirection, for a read-only find or gh (#355)', () => {
  const home = '/home/u'
  const env = { ...process.env, HOME: home, AETHER_IRREVERSIBLE: 'enforce' }
  const classes = (command) => require('../plugins/aether/lib/guard.js').irreversibleClasses(command, '/repo', env)
  for (const dest of ['~/.claude/skills/x', '~/.agents/skills/x', `${home}/.claude/skills/x`]) {
    for (const read of ['find .', 'gh issue list']) {
      const redirected = classes(`${read} > ${dest}`)
      assert.deepEqual(redirected, ['skill-install'], `${read} > ${dest}`)
      for (const form of [`time -o ${dest} ${read}`, `time --output=${dest} ${read}`, `/usr/bin/time -ao ${dest} ${read}`]) assert.deepEqual(classes(form), redirected, form)
    }
  }
  for (const command of ['time find .', 'time -o /tmp/t.txt find .', 'time -v gh issue list', 'time -o /tmp/t.txt gh issue list']) assert.deepEqual(classes(command), [], command)
})

test('the file that a wrapper option writes is a skill-install target with any command, not only a read (#355, review 2)', () => {
  const home = '/home/u'
  const env = { ...process.env, HOME: home, AETHER_IRREVERSIBLE: 'enforce' }
  const classes = (command) => require('../plugins/aether/lib/guard.js').irreversibleClasses(command, '/repo', env)
  for (const dest of ['~/.claude/skills/x/SKILL.md', `${home}/.agents/skills/x/SKILL.md`]) {
    for (const command of ['git status', 'true']) {
      const redirected = classes(`${command} > ${dest}`)
      assert.deepEqual(redirected, ['skill-install'], `${command} > ${dest}`)
      for (const form of [`time -o${dest} ${command}`, `time -ao${dest} ${command}`, `time -o ${dest} ${command}`, `/usr/bin/time -ao ${dest} ${command}`]) {
        assert.deepEqual(classes(form), redirected, form)
      }
    }
  }
})
