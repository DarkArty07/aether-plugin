'use strict'

// The driver of Claude Code: the arguments of a live session and its stream-json trace.

const { parseTrace } = require('./trace.js')

// No --restricted: worktree isolation (Agent with isolation "worktree") needs a trusted folder, and the fixture
// repos under /tmp are not one. --setting-sources project already ignores the user and local settings.
// Workflow is allowed because its review asks for an approval that nobody can give in a headless session.
// --add-dir gives the Lead the case's temp root: the swarm's integration worktree is a sibling of the repo.
function liveArgs(scenario, { root, model, effort, budgetUsd, resume }, session, addDir) {
  // Persist only the fixture that can need a second turn, until runner deletes its project folder.
  const persistence = scenario.confirmation ? [] : ['--no-session-persistence']
  return ['--print', '--verbose', '--output-format', 'stream-json', '--forward-subagent-text',
    '--strict-mcp-config', ...persistence, '--prompt-suggestions', 'false',
    '--setting-sources', 'project', '--settings', JSON.stringify({ permissions: { allow: ['Bash', 'Workflow'] } }),
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    '--tools', 'Read,Glob,Grep,Edit,Write,Bash,Agent,Workflow,Skill,AskUserQuestion,ToolSearch,TaskOutput',
    '--add-dir', addDir, '--plugin-dir', root, '--agent', 'aether:lead', resume ? '--resume' : '--session-id', session, '--model', model, '--effort', effort,
    '--max-budget-usd', String(budgetUsd), scenario.prompt]
}

module.exports = { id: 'claude', command: 'claude', liveArgs, parseTrace }
