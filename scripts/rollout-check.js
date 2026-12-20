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
