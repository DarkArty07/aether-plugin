'use strict'
// Uncovered practical topics by visible signals (spec 037 R12, R13, R16).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, makeRepo } = require('./helpers.js')
const topics = require('../plugins/aether/lib/skill-topics.js')
const reg = require('../plugins/aether/lib/skill-registry.js')

function skill(root, name, { where = '.agents/skills', body = 5, description = 'Use for the work.', frontName = name, extra = '' } = {}) {
  const dir = path.join(root, where, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), ['---', `name: ${frontName}`, ...(description === null ? [] : [`description: ${description}`]), '---', ...Array.from({ length: body }, (_, i) => `rule ${i + 1}${extra}`)].join('\n') + '\n')
  return dir
}
function world(t) {
  const repo = makeRepo(t)
  const home = tempDir(t, 'aether-home-')
  const data = tempDir(t, 'aether-data-')
  return { repo, home, data, opts: { cwd: repo.dir, home }, ctx: { env: {}, home, now: 5000, dataDir: data } }
}

test('topic coverage requires readable valid name and description, never directory, body or install log names', (t) => {
  for (const variant of ['missing', 'no-name', 'no-description', 'body', 'log-name']) {
    const w = world(t)
    fs.writeFileSync(path.join(w.repo.dir, 'Dockerfile'), 'FROM scratch')
    const dir = path.join(w.home, '.agents/skills/docker')
    fs.mkdirSync(dir, { recursive: true })
    const contents = {
      'no-name': '---\ndescription: docker\n---\n',
      'no-description': '---\nname: docker\n---\n',
      body: '---\nname: other\ndescription: General work\n---\ndocker\n',
    }
    if (contents[variant]) fs.writeFileSync(path.join(dir, 'SKILL.md'), contents[variant])
    if (variant === 'log-name') reg.recordInstall(w.data, { name: 'docker', path: dir, scope: 'global' })
    assert.deepEqual(topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }).map((x) => x.id), ['containers'], variant)
  }
})

test('file and dependency signals, installed coverage in every search location, and notice isolation', (t) => {
  const w = world(t)
  fs.writeFileSync(path.join(w.repo.dir, 'project.godot'), '')
  fs.writeFileSync(path.join(w.repo.dir, 'package.json'), JSON.stringify({ devDependencies: { playwright: '1' } }))
  const opts = { ...w.opts, dataDir: w.data, session: 's1' }
  assert.deepEqual(topics.detectUncoveredTopics(opts).map((x) => x.id), ['godot', 'browser-automation'])
  assert.ok(topics.startupTopicNotice(opts).includes('aether:skills'))
  assert.equal(topics.startupTopicNotice(opts), null)
  fs.writeFileSync(path.join(w.repo.dir, 'Dockerfile'), '')
  assert.deepEqual(topics.detectUncoveredTopics(opts).map((x) => x.id), ['containers'])
  assert.equal(topics.detectUncoveredTopics({ ...opts, session: 's2' }).length, 3)
  const other = makeRepo(t)
  fs.writeFileSync(path.join(other.dir, 'Dockerfile'), '')
  assert.deepEqual(topics.detectUncoveredTopics({ ...opts, cwd: other.dir }).map((x) => x.id), ['containers'])
  for (const [root, where] of [[w.repo.dir, '.agents/skills'], [w.repo.dir, '.claude/skills'], [w.home, '.agents/skills'], [w.home, '.claude/skills'], [w.home, 'registered']]) {
    const dir = skill(root, 'coverage', { where, description: '>\n  Use for Godot, browser automation\n  and Docker work.' })
    if (where === 'registered') reg.recordInstall(w.data, { name: 'coverage', path: dir, scope: 'global' })
    assert.deepEqual(topics.detectUncoveredTopics({ ...opts, session: 'fresh' }), [], `${root}/${where}`)
    fs.rmSync(dir, { recursive: true })
  }
  assert.ok(reg.readNotices(w.data).every((n) => n.repo === w.repo.dir && n.kind === 'topic-search'))
})

test('a topic notice is kept per session, repository and topic: another one is notified again (R13, R16, C6)', (t) => {
  const w = world(t)
  const other = makeRepo(t)
  for (const dir of [w.repo.dir, other.dir]) {
    fs.writeFileSync(path.join(dir, 'project.godot'), '')
    fs.writeFileSync(path.join(dir, 'Dockerfile'), '')
  }
  const ids = (extra) => topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data, ...extra }).map((x) => x.id)
  reg.recordNotice(w.data, { session: 's1', repo: w.repo.dir, kind: 'topic-search', name: 'godot' })
  assert.deepEqual(ids({ session: 's1' }), ['containers'], 'a notice for one topic does not silence the others')
  assert.deepEqual(ids({ session: 's2' }), ['godot', 'containers'], 'another session is notified again')
  assert.deepEqual(ids({ session: 's1', cwd: other.dir }), ['godot', 'containers'], 'another repository is notified again')
  reg.recordNotice(w.data, { session: 's1', repo: w.repo.dir, kind: 'skill-location', name: 'containers' })
  assert.deepEqual(ids({ session: 's1' }), ['containers'], 'only topic-search notices silence a topic')
})

test('a dependency or a word signals a topic only as a whole name: a longer name or a word inside another word does not (R12, R13)', (t) => {
  const w = world(t)
  const opts = { ...w.opts, dataDir: w.data }
  const intent = path.join(w.repo.dir, 'specs', '001-equipo', 'intent.md')
  fs.mkdirSync(path.dirname(intent), { recursive: true })
  fs.writeFileSync(intent, '# Intent\nQueremos colaborar con el equipo.\n')
  fs.writeFileSync(path.join(w.repo.dir, 'pyproject.toml'), '[project]\ndescription = "A three tier web app"\ndependencies = ["requests"]\n')
  fs.writeFileSync(path.join(w.repo.dir, 'package.json'), JSON.stringify({ dependencies: { 'three-utils': '1' } }))
  assert.deepEqual(topics.detectUncoveredTopics({ ...opts, intentPath: intent }).map((x) => x.id), [])
  fs.writeFileSync(intent, '# Intent\nEntrenar en Google Colab.\n')
  assert.deepEqual(topics.detectUncoveredTopics({ ...opts, intentPath: intent }).map((x) => x.id), ['google-colab'])
  fs.writeFileSync(path.join(w.repo.dir, 'requirements.txt'), 'torch==2.3\n')
  assert.deepEqual(topics.detectUncoveredTopics({ ...opts, intentPath: intent }).map((x) => x.id), ['machine-learning', 'google-colab'])
})

test('an installed skill covers a topic only with a whole word of it, so Composer does not cover containers (R13)', (t) => {
  const w = world(t)
  fs.writeFileSync(path.join(w.repo.dir, 'Dockerfile'), 'FROM scratch')
  skill(w.home, 'php-packages', { description: 'Use for Composer packages.' })
  assert.deepEqual(topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }).map((x) => x.id), ['containers'])
  skill(w.home, 'docker-basics', { description: 'Use for Docker containers.' })
  assert.deepEqual(topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }).map((x) => x.id), [])
})

test('requirements.txt and pyproject.toml count only declared dependencies, not project names, TOML keys, or arbitrary quoted strings', (t) => {
  const w = world(t)
  fs.writeFileSync(path.join(w.repo.dir, 'pyproject.toml'), [
    '[project]',
    'name = "torch"',
    'description = "A three tier app with pytorch and playwright"',
    'dependencies = ["requests>=2.0"]',
    '',
    '[tool.custom]',
    'torch = "1.0"',
  ].join('\n') + '\n')
  fs.writeFileSync(path.join(w.repo.dir, 'requirements.txt'), [
    '-r base.txt',
    '--index-url https://pypi.org/simple',
    '# torch==2.0',
    'flask>=3.0',
  ].join('\n') + '\n')
  assert.deepEqual(topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }), [])

  fs.writeFileSync(path.join(w.repo.dir, 'pyproject.toml'), [
    '[project]',
    'name = "app"',
    'dependencies = [',
    '  "torch>=2.3",',
    ']',
  ].join('\n') + '\n')
  assert.deepEqual(topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }).map((x) => x.id), ['machine-learning'])
})

test('skill-topics.js exports the topic detector and its auxiliaries', () => {
  const names = Object.keys(require('../plugins/aether/lib/skill-topics.js')).sort()
  for (const name of ['detectUncoveredTopics', 'topicLine', 'startupTopicNotice', 'shallowNames', 'fileSignal', 'dependencyNames', 'installedBlobs', 'topicCovered', 'intentPathOf', 'wordIn', 'readIntentText', 'deriveTopics']) {
    assert.ok(names.includes(name), `skill-topics.js exports ${name}`)
  }
})

test('deriveTopics: derives topics beyond the 6 config topics from manifests, extensions and text', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'project.godot'), '[application]\nconfig/name="Demo"\n')
  fs.writeFileSync(path.join(dir, 'main.gd'), 'extends Node\n')
  const result = topics.deriveTopics({ cwd: dir, text: 'build graphql api with docker', home: tempDir(t) })
  const ids = result.map((item) => item.id)
  assert.ok(ids.includes('godot'))
  assert.ok(ids.includes('docker'))
  assert.ok(ids.includes('graphql'))
  assert.ok(result.every((item) => item.source === 'rule'))
  assert.ok(result.every((item) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(item.id)))
})

test('deriveTopics: a config rule topic keeps its skillKeywords, so a docker-expert result matches the containers topic (spec 060, seventh review finding 1)', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\n')
  const result = topics.deriveTopics({ cwd: dir, home: tempDir(t) })
  const containers = result.find((item) => item.id === 'containers')
  assert.ok(containers, JSON.stringify(result))
  assert.ok(Array.isArray(containers.skillKeywords) && containers.skillKeywords.includes('docker'), JSON.stringify(containers))
  const design = require('../plugins/aether/lib/skill-design.js')
  assert.ok(design.topicKeys(containers).some((key) => design.wordHit('docker-expert', key)))
})

test('deriveTopics: omits topics already covered by an installed project skill', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'project.godot'), '[application]\n')
  const skillDir = path.join(dir, '.agents', 'skills', 'godot-ui')
  fs.mkdirSync(skillDir, { recursive: true })
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: godot-ui\ndescription: Godot UI patterns\n---\nBody\n')
  const result = topics.deriveTopics({ cwd: dir, home: tempDir(t) })
  assert.ok(!result.some((item) => item.id === 'godot'))
})

test('deriveTopics: derives deterministic topics from manifests, extensions, intentPath and documentPath', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "demo"\n')
  fs.writeFileSync(path.join(dir, 'app.tsx'), 'export const App = () => null\n')
  fs.writeFileSync(path.join(dir, 'schema.sql'), 'CREATE TABLE users (id INT);\n')
  const intent = path.join(dir, 'intent.md')
  fs.writeFileSync(intent, '# Intent\nUse kubernetes for deployment.\n')
  const doc = path.join(dir, 'brief.md')
  fs.writeFileSync(doc, 'Integrate stripe webhooks.\n')

  const first = topics.deriveTopics({ cwd: dir, intentPath: intent, documentPath: doc, home: tempDir(t) })
  const second = topics.deriveTopics({ cwd: dir, intentPath: intent, documentPath: doc, home: tempDir(t) })
  assert.deepEqual(first, second)

  const ids = first.map((item) => item.id)
  assert.ok(ids.includes('rust'))
  assert.ok(ids.includes('typescript'))
  assert.ok(ids.includes('sql'))
  assert.ok(ids.includes('kubernetes'))
  assert.ok(ids.includes('stripe'))
})

test('deriveTopics: the common words of a delegate prompt give no topic, only technical terms of the text do (spec 060 finding 1)', (t) => {
  const dir = tempDir(t)
  const prompt = 'You are implementing the feature. Fix the failing tests and make sure the build works for the user.'
  assert.deepEqual(topics.deriveTopics({ cwd: dir, text: prompt, home: tempDir(t) }), [])
  const technical = topics.deriveTopics({ cwd: dir, text: 'Persist the rows in postgres.', home: tempDir(t) }).map((item) => item.id)
  assert.ok(technical.includes('postgres'))
})

test('deriveTopics: with text, the topics of the text come before those of the dependencies; without text the order does not change (spec 060 finding 2)', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { react: '1', express: '1', lodash: '1' } }))
  const withoutText = topics.deriveTopics({ cwd: dir, home: tempDir(t) }).map((item) => item.id)
  assert.deepEqual(withoutText, ['react', 'express', 'lodash'])
  const withText = topics.deriveTopics({ cwd: dir, text: 'Persist the rows in postgres.', home: tempDir(t) }).map((item) => item.id)
  assert.equal(withText[0], 'postgres')
  assert.deepEqual(withText.slice(1), ['react', 'express', 'lodash'])
  assert.ok(withText.slice(0, 3).includes('postgres'), 'a topic of the text survives the cut to three')
})

test('spec 060 finding 4: an install of another repository covers no topic here, and a deleted install stops counting', (t) => {
  const w = world(t)
  const other = makeRepo(t)
  fs.writeFileSync(path.join(w.repo.dir, 'Dockerfile'), 'FROM scratch')
  const ids = () => topics.detectUncoveredTopics({ ...w.opts, dataDir: w.data }).map((x) => x.id)
  const elsewhere = skill(other.dir, 'docker-kit', { description: 'Use for Docker containers work.' })
  reg.recordInstall(w.data, { time: 1, session: null, source: 'x/y', scope: 'project', repo: other.dir, name: 'docker-kit', path: elsewhere, hash: 'h' })
  assert.deepEqual(ids(), ['containers'], 'an install of another repository covers nothing here')
  const mine = skill(w.repo.dir, 'docker-kit', { description: 'Use for Docker containers work.' })
  reg.recordInstall(w.data, { time: 2, session: null, source: 'x/y', scope: 'project', repo: w.repo.dir, name: 'docker-kit', path: mine, hash: 'h' })
  assert.deepEqual(ids(), [], 'an install of this repository covers the topic')
  fs.rmSync(mine, { recursive: true })
  assert.deepEqual(ids(), ['containers'], 'a deleted install stops counting')
})

test('deriveTopics: without an explicit intentPath it never reads the intent card of the feature in .specify/feature.json (spec 060, third review finding 1)', (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(path.join(dir, '.specify'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'specs', '001-other'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.specify', 'feature.json'), JSON.stringify({ feature_directory: 'specs/001-other' }))
  fs.writeFileSync(path.join(dir, 'specs', '001-other', 'intent.md'), 'Deploy the service on kubernetes with terraform.\n')
  const ids = topics.deriveTopics({ cwd: dir, text: 'Persist the rows in postgres.', home: tempDir(t) }).map((item) => item.id)
  assert.deepEqual(ids, ['postgres'], 'only the text given, not the other feature\'s card')
  const withCard = topics.deriveTopics({ cwd: dir, intentPath: 'specs/001-other/intent.md', home: tempDir(t) }).map((item) => item.id)
  assert.ok(withCard.includes('kubernetes'), 'an explicit intentPath is still read')
})

test('spec 060 fourth review, finding 1: a scoped dependency of four segments gives no topic, and the valid topics keep the first places', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { '@radix-ui/react-accordion': '1', react: '1', express: '1', lodash: '1' } }))
  const ids = topics.deriveTopics({ cwd: dir, home: tempDir(t) }).map((item) => item.id)
  assert.deepEqual(ids, ['react', 'express', 'lodash'])
  assert.ok(ids.every((id) => topics.TOPIC_PATTERN.test(id)))
  const withText = topics.deriveTopics({ cwd: dir, text: 'Persist the rows in postgres.', home: tempDir(t) }).map((item) => item.id)
  assert.deepEqual(withText.slice(0, 3), ['postgres', 'react', 'express'])
})

test('spec 060 fourth review, finding 2: a removed install of this repository is listed, unless an install of the same name is still on disk', (t) => {
  const w = world(t)
  const gone = path.join(w.repo.dir, '.agents', 'skills', 'foo')
  reg.recordInstall(w.data, { time: 1, session: null, source: 'x/y', scope: 'project', repo: w.repo.dir, name: 'foo', path: gone, hash: 'h' })
  assert.deepEqual(topics.removedInstalls({ dataDir: w.data, cwd: w.repo.dir }).map((entry) => entry.name), ['foo'])
  const back = skill(w.repo.dir, 'foo', { description: 'Use for foo work.' })
  reg.recordInstall(w.data, { time: 2, session: null, source: 'x/y', scope: 'project', repo: w.repo.dir, name: 'foo', path: back, hash: 'h' })
  assert.deepEqual(topics.removedInstalls({ dataDir: w.data, cwd: w.repo.dir }), [])
})

test('spec 060 sixth review, finding 1: a skill installed from a linked worktree that was later removed is not reported as removed by the owner', (t) => {
  const w = world(t)
  const wt = path.join(w.repo.dir, '.worktrees', 'task')
  w.repo.git('worktree', 'add', '-q', '-b', 'task', wt)
  reg.recordInstall(w.data, { time: 1, session: null, source: 'x/y', scope: 'project', repo: wt, name: 'foo', path: path.join(wt, '.agents', 'skills', 'foo'), hash: 'h' })
  fs.rmSync(wt, { recursive: true, force: true })
  w.repo.git('worktree', 'prune')
  assert.deepEqual(topics.removedInstalls({ dataDir: w.data, cwd: w.repo.dir }), [])
})

test('spec 060 fifth review, finding 1: a word of a config topic (model, dataset, compose) is no topic of its own, only the config topic it signals', (t) => {
  const dir = tempDir(t)
  const model = topics.deriveTopics({ cwd: dir, text: 'Entrena el modelo con el dataset', home: tempDir(t) }).map((item) => item.id)
  for (const word of ['modelo', 'dataset', 'entrenamiento']) assert.ok(!model.includes(word), `${word} must not be a topic`)
  assert.ok(model.every((id) => id === 'machine-learning'), `only the config topic may come: ${model}`)
  const compose = topics.deriveTopics({ cwd: dir, text: 'docker compose up', home: tempDir(t) }).map((item) => item.id)
  assert.ok(!compose.includes('compose'), 'compose must not be a topic')
  assert.ok(compose.includes('containers'), 'the config phrase still signals its topic')
  const gpu = topics.deriveTopics({ cwd: dir, text: 'Usa gdscript en el juego', home: tempDir(t) }).map((item) => item.id)
  assert.ok(!gpu.includes('gdscript'), 'a config keyword is no topic of its own')
  assert.ok(gpu.includes('godot'), 'a config word still signals its topic by id')
})

test('spec 060 fifth review, finding 1: a config topic is signalled by its words and by its id, as before', (t) => {
  const dir = tempDir(t)
  assert.ok(topics.deriveTopics({ cwd: dir, text: 'Usa pytorch para el experimento', home: tempDir(t) }).some((item) => item.id === 'machine-learning'))
  assert.ok(topics.deriveTopics({ cwd: dir, text: 'Abre el cuaderno colab', home: tempDir(t) }).some((item) => item.id === 'google-colab'))
  assert.ok(topics.deriveTopics({ cwd: dir, text: 'Haz un shaders nuevo', home: tempDir(t) }).some((item) => item.id === 'shaders'))
})
