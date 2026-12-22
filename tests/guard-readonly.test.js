'use strict'

// Issue #345 (spec 054 R1 to R3): the guard lets through the commands that only read the autonomy registry, the run
// states and Claude Code's settings and hooks, or that only name them inside a text, and it keeps refusing every
// write to them. The diary commands have their own tests in guard-diary.test.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { makeRepo, useDataDir } = require('./helpers.js')
const { decide, decideBash, irreversibleClasses } = require('../plugins/aether/lib/guard.js')

const LEAD = { agent_type: 'aether:lead' }
// A read-only Aether agent: it may read, and its writes are refused the same way.
const READ_ONLY_AGENT = { agent_type: 'aether:reviewer', agent_id: 'r1' }

function bash(command, cwd, who) {
  return decideBash({ session_id: 's1', hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command }, ...who }, {})
}

function pathsOf(repoDir) {
  const A = path.join(repoDir, '.aether', 'autonomy', 'auto-1')
  return { A, grants: `${A}/../grants.json`, claudeSettings: '~/.claude/settings.json' }
}

function lists(repoDir) {
  const { A } = pathsOf(repoDir)
  const PASS = [
    `grep -rl 'no-channel' ${A}/.. | wc -l`,
    `grep -rl 'no-channel' ${path.dirname(repoDir)}/*/.aether/autonomy | wc -l`,
    `cat ${A}/run.json`,
    `ls ${A}`,
    `jq . ${A}/grants.json`,
    `wc -l ${A}/trusted.json`,
    `sed -n '1,20p' ~/.claude/settings.json`,
    `sed -n '1,20p' ${A}/grants.json`,
    `node -e "console.log(require('${A}/run.json'))"`,
    `git commit -m "see ~/.claude/settings.json and ${A}/run.json"`,
    'git commit -m "document grants.json"',
    'gh issue create --body "grants.json and run.json"',
    `aether-delegate verdict --task t --verdict fix --reason "the file ${A}/run.json is read only"`,
    `aether-delegate verdict --task t --verdict fix --finding "${A}/run.json: the task must only read it"`,
    `aether-delegate verdict --task t --verdict fix --finding="${A}/grants.json: read only" --reason "see ~/.claude/settings.json"`,
    'ls .claude',
    'grep -n x ~/.claude/hooks/a.sh',
    `sort ${A}/run.json`,
    `git diff ${A}/run.json`,
    `git grep -o x ${A}/run.json`,
    `sed 'y/a/b/' ${A}/run.json`,
    'aether-autonomy grant --class push --quote "no toques grants.json"',
    // The known read options of sed, apart, in a cluster or with the script attached to -e, keep a sed a read.
    `sed -nE -e '1,5p' ${A}/run.json`,
    `sed -ne1p ${A}/grants.json`,
    `sed --quiet --expression='1,5p' ${A}/run.json`,
    // A bare wrapper, with no option or assignment in front of the read, keeps it a read.
    `timeout 5 cat ${A}/run.json`,
    // A word that holds `rm` or `exec` inside it is not a write call of node: only a whole API name is.
    `node -e "console.log(require('${A}/run.json').germ)"`,
    // GNU time with no destination (or one that is not protected) is a read of what it runs.
    'time cat x',
    '/usr/bin/time -p cat x',
    'time -v git status',
  ]
  const REFUSE = [
    `echo x > ${A}/run.json`,
    `echo x >> ${A}/grants.json`,
    `echo x | tee ${A}/trusted.json`,
    `sed -i s/a/b/ ${A}/run.json`,
    'sed -i s/a/b/ ~/.claude/settings.json',
    `rm ${A}/run.json`,
    `mv /tmp/x ${A}/run.json`,
    `cp /tmp/x ${A}/grants.json`,
    'cp /tmp/x ~/.claude/hooks/a.sh',
    `grep x file > ${A}/run.json`,
    `node -e "require('fs').writeFileSync('${A}/run.json','x')"`,
    'cat /tmp/x > ~/.claude/settings.json',
    `sed -n 'w ${A}/grants.json' x`,
    `sed -n '1w ${A}/run.json' x`,
    `sed 's/a/b/w ${A}/run.json' x`,
    `cat ${A}/grants.json > /tmp/copy`,
    "echo 'a; b' grants.json",
    './aether-autonomy grant --quote "grants.json"',
    // An option that writes makes a sort or a git read a write: the output file is named by the option, not by a redirection.
    `sort -o ${A}/run.json ${A}/run.json`,
    `sort --output=${A}/grants.json x`,
    `sort -ro ${A}/run.json x`,
    `git diff --output=${A}/grants.json`,
    'git log --output=~/.claude/settings.json',
    `git show --output ${A}/run.json`,
    // A y command takes two delimited parts, so the w command after it is still a command.
    `sed 'y/a/b/\nw ${A}/run.json' x`,
    "sed 'y/a/b/\nw ~/.claude/settings.json' x",
    // No slash after the y command: the old reading skipped the whole rest of the script as an unfinished part.
    "sed 'y/a/b/\nw run.json' x",
    "sed 'y/a/b/\nw grants.json' x",
    // A process substitution runs a command of its own: an authorized aether-autonomy call does not exempt it.
    `aether-autonomy status >(tee ${A}/../grants.json)`,
    `aether-autonomy status > >(tee ${A}/run.json)`,
    // A git option that runs a command makes the git call a write: a -c config before the subcommand, or grep -O.
    `git -c diff.external="cp /tmp/x ${A}/run.json" diff`,
    `git grep -O"cp /tmp/x ${A}/../grants.json" x`,
    `git grep -nO"cp /tmp/x ${A}/run.json" x`,
    `git --config-env=diff.external=X diff ${A}/run.json`,
    `GIT_EXTERNAL_DIFF="cp /tmp/x ${A}/run.json" git diff`,
    `env GIT_PAGER="cp /tmp/x ${A}/run.json" git -p log`,
    // sort accepts any unique prefix of --output.
    `sort --o=${A}/run.json x`,
    // A sed is a read only when each of its options is a known read option: a script attached to -e is read as a
    // script, and a shortened long option (--in for --in-place, --exp= for --expression=) is not a read.
    `sed -n -e'w ${A}/run.json' x`,
    `sed -ne'1w ${A}/grants.json' x`,
    "sed -e's/a/b/w ~/.claude/settings.json' x",
    `sed --in s/a/b/ ${A}/run.json`,
    `sed -n --exp='w ${A}/run.json' x`,
    // The words in front of a read are read too: a wrapper option or an assignment there can write or run a command.
    `/usr/bin/time --output=${A}/run.json cat x`,
    `env -S'sh -c "cp /tmp/x ${A}/run.json"' cat y`,
    `GH_BROWSER="sh -c 'cp /tmp/x ${A}/run.json'" gh issue view 1 --web`,
    `/usr/bin/time --output=${A}/../grants.json sort x`,
    // The destination of GNU time -o is a write, also in front of a read-only find or gh (the exempt branch).
    'time -o ~/.claude/settings.json cat x',
    '/usr/bin/time --output=~/.claude/settings.json cat x',
    'time -ao~/.claude/hooks/a.sh cat x',
    'time -o ~/.claude/hooks/a.sh find .',
    'time --output=~/.claude/settings.json gh issue list',
    `time -o ${A}/run.json find .`,
    `time --output=${A}/../grants.json gh issue list`,
    // A read-write redirection opens its file for writing: a read or an authorized call does not exempt it.
    `printf '%-4096s' '{}' 1<> ${A}/grants.json`,
    `cat /tmp/x 1<>${A}/run.json`,
    `echo x <> ${A}/run.json >&0`,
    `aether-autonomy status 1<> ${A}/run.json`,
    // The node APIs that write, beyond writeFile and its kin.
    `node -e "require('fs').cpSync('/tmp/x','${A}/run.json')"`,
    `node -e "require('fs').truncateSync('${A}/grants.json')"`,
    `node -e "require('fs').openSync('${A}/run.json','w')"`,
    `node -e "require('fs').symlinkSync('/tmp/x','${A}/run.json')"`,
  ]
  return { PASS, REFUSE }
}

test('a command that only reads the registry, a run state or Claude Code settings passes (#345, R1)', (t) => {
  const repo = makeRepo(t)
  const { PASS } = lists(repo.dir)
  for (const command of PASS) {
    assert.equal(bash(command, repo.dir, LEAD), null, command)
  }
})

test('the same reads pass for a read-only agent, and the same writes are refused for it (R3)', (t) => {
  const repo = makeRepo(t)
  const { PASS, REFUSE } = lists(repo.dir)
  for (const command of PASS) {
    assert.equal(bash(command, repo.dir, READ_ONLY_AGENT), null, command)
  }
  for (const command of REFUSE) {
    assert.ok(bash(command, repo.dir, READ_ONLY_AGENT), command)
  }
})

test('every write to the registry, a run state or Claude Code settings stays refused for the Lead (R3)', (t) => {
  const repo = makeRepo(t)
  const { REFUSE } = lists(repo.dir)
  for (const command of REFUSE) {
    const decision = bash(command, repo.dir, LEAD)
    assert.ok(decision && /written only by aether-autonomy|settings or hooks|trusted skill authors/.test(decision.reason), command)
  }
})

test('the three commands of #345 that looked irreversible are not irreversible (R1)', (t) => {
  const repo = makeRepo(t)
  for (const command of [
    `grep -rl 'no-channel' ${path.dirname(repo.dir)}/*/.aether/autonomy | wc -l`,
    'grep -n x ~/.claude/hooks/a.sh',
    'ls .claude',
    `unzip -p ${repo.dir}/docs/a.docx word/document.xml | grep -o '<w:t>[^<]*' | head`,
  ]) {
    assert.deepEqual(irreversibleClasses(command, repo.dir), [], command)
    assert.equal(bash(command, repo.dir, LEAD), null, command)
  }
})

test('a git commit message, a gh body and a verdict text that name a protected path are not writes (R2)', (t) => {
  const repo = makeRepo(t)
  const { A } = pathsOf(repo.dir)
  for (const command of [
    `git commit -m "keep ${A}/grants.json"`,
    `git commit --message="keep ${A}/grants.json"`,
    `gh issue comment 3 --body "see ${A}/run.json"`,
    `gh pr edit 4 --title "grants.json"`,
    `aether-delegate answer --task t --text "run.json is not written"`,
  ]) {
    assert.equal(bash(command, repo.dir, LEAD), null, command)
  }
})

test('the mention exemption is narrow: a word that is not the value of a message flag still counts (R2)', (t) => {
  const repo = makeRepo(t)
  for (const command of [
    'echo "a" grants.json; git status',
    'git commit -m "ok" grants.json',
    'gh issue create --title "x" --label grants.json',
    'aether-delegate verdict --task grants.json --reason "fine"',
    'aether-delegate verdict --task t --verdict fix --text "grants.json"',
  ]) {
    assert.ok(bash(command, repo.dir, LEAD), command)
  }
})

test('a write command counts only in command position, and a label that is named like one does not (Minor 14 of #321)', (t) => {
  const repo = makeRepo(t)
  const { A } = pathsOf(repo.dir)
  assert.equal(bash('git commit -m "write"', repo.dir, LEAD), null)
  assert.equal(bash(`grep -rl rm ${A}`, repo.dir, LEAD), null)
  assert.ok(bash(`ls ${A} | xargs rm`, repo.dir, LEAD), 'xargs runs rm on the registry folder')
})

test('an authorized aether-autonomy call still has its redirections examined (R3)', (t) => {
  const repo = makeRepo(t)
  const data = useDataDir(t)
  const trusted = path.join(data, 'skills', 'trusted.json')
  const decision = bash(`aether-autonomy status > ${trusted}`, repo.dir, LEAD)
  assert.ok(decision && /trusted skill authors/.test(decision.reason), 'a redirect to the trusted authors list is a write')
  assert.ok(bash(`aether-autonomy status > ${pathsOf(repo.dir).A}/run.json`, repo.dir, LEAD), 'a redirect into the autonomy folder is a write')
  const substituted = bash(`aether-autonomy status > >(tee ${trusted})`, repo.dir, LEAD)
  assert.ok(substituted && /trusted skill authors/.test(substituted.reason), 'a process substitution that writes the trusted authors list is a write')
  assert.equal(bash('aether-autonomy grant --class push --quote "no toques grants.json"', repo.dir, LEAD), null)
  assert.equal(bash('aether-autonomy status 2>&1 > /dev/null', repo.dir, LEAD), null)
})

test('awake.json, the sleep gaps of a run, is protected like run.json: the file tools and Bash refuse it (review 2)', (t) => {
  const repo = makeRepo(t)
  const { A } = pathsOf(repo.dir)
  const awake = `${A}/awake.json`
  for (const tool of ['Write', 'Edit', 'MultiEdit']) {
    const verdict = decide({ hook_event_name: 'PreToolUse', cwd: repo.dir, tool_name: tool, tool_input: { file_path: awake }, ...LEAD }, {})
    assert.ok(verdict && /autonomy registry/.test(verdict.reason), `${tool} on awake.json is refused`)
  }
  const reference = bash(`echo hi > ${awake}`, repo.dir, LEAD)
  assert.ok(reference, 'the redirection to awake.json is refused')
  const reasonOf = (decision) => decision && decision.reason.split(' instead of ')[0]
  for (const command of [`time -o ${awake} cat x`, `time -ao${awake} cat x`, `time --output=${awake} cat x`]) {
    assert.equal(reasonOf(bash(command, repo.dir, LEAD)), reasonOf(reference), command)
  }
  assert.ok(bash(`cp /tmp/a ${awake}`, repo.dir, LEAD), 'a copy onto awake.json is refused')
  assert.equal(bash(`cat ${awake}`, repo.dir, LEAD), null, 'reading awake.json stays allowed')
})

test('GNU time options that name a registry or run file are writes, for the Lead and a read-only agent (#355, R3)', (t) => {
  const repo = makeRepo(t)
  const { A, grants } = pathsOf(repo.dir)
  for (const target of [`${A}/run.json`, grants]) {
    for (const command of [`time -o ${target} cat x`, `time -ao${target} cat x`, `time --out=${target} cat x`, `time -a -o ${target} cat x`]) {
      for (const who of [LEAD, READ_ONLY_AGENT]) {
        // The reason names the words it found (the command's own), so the two are compared up to that naming.
        const reasonOf = (decision) => decision && decision.reason.split(' instead of ')[0]
        const reference = bash(`echo hi > ${target}`, repo.dir, who)
        assert.ok(reference, `the redirection is refused for ${JSON.stringify(who)}`)
        const decision = bash(command, repo.dir, who)
        assert.ok(decision, `${command} ${JSON.stringify(who)}`)
        assert.equal(reasonOf(decision), reasonOf(reference), `${command} ${JSON.stringify(who)}`)
      }
    }
  }
})

test('GNU time -o to an autonomy directory gets the same decision as a redirection to it (#355, R5, review 3 finding 19)', (t) => {
  const repo = makeRepo(t)
  const target = '.aether/autonomy/auto-x/foo'
  const reasonOf = (decision) => decision && decision.reason.split(' instead of ')[0]
  for (const who of [LEAD, READ_ONLY_AGENT]) {
    const reference = bash(`cat y > ${target}`, repo.dir, who)
    assert.ok(reference, `the redirection into the autonomy directory is refused for ${JSON.stringify(who)}`)
    for (const command of [`time -o ${target} cat y`, `time --output=${target} cat y`]) {
      const decision = bash(command, repo.dir, who)
      assert.ok(decision, `${command} ${JSON.stringify(who)}`)
      assert.equal(reasonOf(decision), reasonOf(reference), `${command} ${JSON.stringify(who)}`)
    }
    // A variable in the destination is read with the assignments before it, as it is for a redirection (spec 054 R4).
    const viaVariable = bash(`X=.aether/autonomy; time -o $X/auto-x/foo cat y`, repo.dir, who)
    const viaVariableRedirect = bash(`X=.aether/autonomy; cat y > $X/auto-x/foo`, repo.dir, who)
    assert.ok(viaVariableRedirect, 'the redirection through a variable is refused')
    assert.equal(reasonOf(viaVariable), reasonOf(viaVariableRedirect), `time -o through a variable ${JSON.stringify(who)}`)
  }
})

test('a multiline inventory of .aether may only read, including cut (#369)', (t) => {
  const { dir } = makeRepo(t)
  const command = [
    'ls -a . docs .agents specs .aether .aether/* 2>/dev/null | head -60',
    'echo ---',
    'cut -c1-500 .aether/lessons-pending.jsonl 2>/dev/null | head -12',
    'cut -c1-300 .agents/lessons.jsonl 2>/dev/null | head',
    'git grep -nIiE "..." -- docs AGENTS.md README.md | cut -c1-200 | head -40',
  ].join('\n')
  assert.equal(bash(command, dir, LEAD), null)
  for (const more of ['cat run.json > copy', 'echo test > .aether/autonomy/grants.json', 'echo $(touch run.json)',
    'echo foo; cat run.json', 'cut -c1-4 run.json | tee copy', 'git grep -Osh name', 'echo x > copy']) {
    assert.ok(bash(command + '\n' + more, dir, LEAD), more)
  }
})
