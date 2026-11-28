#!/usr/bin/env node
// Resolve each crew role to an Orca agent, model, and effort.
// Run from this skill's directory (the install path differs per tool and config dir):
//   codex debug models | node scripts/resolve-models.mjs
// Orca has no model catalog of its own, so:
// - Claude roles use Claude Code's family aliases (`fable`, `opus[1m]`, `sonnet`), which always
//   point at the newest model of that family. Orca passes them through to `claude --model`.
// - The reviewer is the newest GPT, top tier, from the Codex catalog on stdin
//   ({"models":[{"slug","supported_reasoning_levels":[{"effort"}]}]}).
// Prints {"planner":{"agent":"claude","model":"fable","effort":"xhigh"},...};
// exits 1 if the reviewer has no model or the effort is not supported.
// Warns on stderr about GPT tiers it does not know: they are skipped, so a new tier needs GPT_TIERS.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const GPT_TIERS = ['luna', 'terra', 'sol', 'astra'];

// Claude Code accepts these efforts for every current model.
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const ROLES = {
  // Newest Fable.
  planner: { agent: 'claude', model: 'fable', effort: 'xhigh' },
  // Newest Opus, 1M-context variant.
  implementer: { agent: 'claude', model: 'opus[1m]', effort: 'high' },
  // Newest GPT, top tier (astra > sol > terra > luna) within that version.
  reviewer: { agent: 'codex', effort: 'xhigh', match: parseGpt },
  // Newest Sonnet. Only a plan with a capture plan starts this role.
  screenshots: { agent: 'claude', model: 'sonnet', effort: 'low' },
};

// gpt-6-astra -> [6, 0, 4]; gpt-5.6-sol -> [5, 6, 3]; gpt-5.5 -> [5, 5, 0]. Skips -codex, -spark, etc.
function parseGpt(id) {
  const m = id.match(/^gpt-(\d+)(?:\.(\d+))?(?:-([a-z]+))?$/);
  if (!m) return null;
  const tier = m[3] ? GPT_TIERS.indexOf(m[3]) + 1 : 0;
  if (tier === 0 && m[3]) return null;
  return [Number(m[1]), Number(m[2] ?? 0), tier];
}

function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// `codex debug models`: { models: [{ slug, visibility, supported_reasoning_levels: [{ effort }] }] }.
// Hidden models are internal and not offered in the picker, so they are skipped.
function codexModels(catalog) {
  return (catalog.models ?? [])
    .filter((m) => m.visibility !== 'hide')
    .map((m) => ({
      id: m.slug ?? m.id,
      efforts: (m.supported_reasoning_levels ?? []).map((l) => l.effort ?? l),
    }))
    .filter((m) => typeof m.id === 'string');
}

export function resolveModels(catalog) {
  const codex = codexModels(catalog);
  const result = {};
  const missing = [];
  for (const [role, { agent, model, effort, match }] of Object.entries(ROLES)) {
    if (model) {
      if (CLAUDE_EFFORTS.includes(effort)) result[role] = { agent, model, effort };
      else missing.push(`${role} (${agent} effort ${effort})`);
      continue;
    }
    const ranked = codex
      .map((m) => ({ ...m, key: match(m.id) }))
      .filter((m) => m.key)
      .sort((a, b) => compare(b.key, a.key));
    if (ranked.length === 0) missing.push(`${role} (${agent} model)`);
    else if (!ranked[0].efforts.includes(effort))
      missing.push(`${role} (${agent} effort ${effort})`);
    else result[role] = { agent, model: ranked[0].id, effort };
  }
  return { result, missing, warnings: unknownGptTiers(codex) };
}

// gpt-7-nova is skipped by parseGpt. Say so, or a new tier silently loses to an older version.
function unknownGptTiers(models) {
  const warnings = [];
  for (const { id } of models) {
    const m = id.match(/^gpt-\d+(?:\.\d+)?-([a-z]+)$/);
    if (m && m[1] !== 'codex' && !GPT_TIERS.includes(m[1]))
      warnings.push(`${id}: unknown GPT tier "${m[1]}", skipped (add it to GPT_TIERS)`);
  }
  return warnings;
}

// Compare real paths: Node resolves symlinks for import.meta.url but not for argv[1],
// and `npx skills add` installs skills as symlinks.
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isMain()) {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { result, missing, warnings } = resolveModels(JSON.parse(input || '{}'));
  for (const w of warnings) console.error(`Warning: ${w}`);
  if (missing.length) {
    console.error(`Cannot resolve: ${missing.join(', ')}`);
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 2));
}
