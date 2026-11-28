// Run from this skill's directory: node --test scripts/resolve-models.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveModels } from './resolve-models.mjs';

const SCRIPT = fileURLToPath(new URL('./resolve-models.mjs', import.meta.url));

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// The shape `codex debug models` prints.
const model = (slug, efforts = EFFORTS, visibility = 'list') => ({
  slug,
  visibility,
  supported_reasoning_levels: efforts.map((effort) => ({ effort, description: effort })),
});
const catalog = (...models) => ({ models });

test('Claude roles use family aliases; reviewer is the newest top-tier GPT', () => {
  const { result, missing } = resolveModels(
    catalog(
      model('gpt-6.2-sol'),
      model('gpt-6.2-astra'),
      model('gpt-6.1-terra'),
      model('gpt-6-astra'),
      model('gpt-5.6-sol'),
      model('codex-auto-review'),
      model('gpt-reserve', EFFORTS, 'hide')
    )
  );
  assert.deepEqual(missing, []);
  assert.deepEqual(result, {
    planner: { agent: 'claude', model: 'fable', effort: 'xhigh' },
    implementer: { agent: 'claude', model: 'opus[1m]', effort: 'high' },
    reviewer: { agent: 'codex', model: 'gpt-6.2-astra', effort: 'xhigh' },
    screenshots: { agent: 'claude', model: 'sonnet', effort: 'low' },
  });
});

test('reviewer takes the newest GPT, then the highest tier, and skips non-tier variants', () => {
  const { result } = resolveModels(
    catalog(
      model('gpt-6-astra'),
      model('gpt-7-luna'),
      model('gpt-7-sol'),
      model('gpt-7.1-codex'),
      model('gpt-7-nova')
    )
  );
  assert.equal(result.reviewer.model, 'gpt-7-sol');
});

test('skips hidden models', () => {
  const { result } = resolveModels(
    catalog(model('gpt-6-astra'), model('gpt-9-astra', EFFORTS, 'hide'))
  );
  assert.equal(result.reviewer.model, 'gpt-6-astra');
});

test('reports a reviewer it cannot resolve instead of substituting another model', () => {
  const empty = resolveModels(catalog());
  assert.deepEqual(empty.missing, ['reviewer (codex model)']);

  // Newest GPT has no xhigh: report it, do not fall back to an older GPT.
  const noXhigh = resolveModels(
    catalog(model('gpt-6.2-astra', ['low', 'high']), model('gpt-6-astra'))
  );
  assert.deepEqual(noXhigh.missing, ['reviewer (codex effort xhigh)']);
  assert.equal(noXhigh.result.reviewer, undefined);
});

test('warns about a GPT tier it does not know', () => {
  const { warnings } = resolveModels(
    catalog(model('gpt-6-astra'), model('gpt-7-nova'), model('gpt-7.1-codex'))
  );
  assert.deepEqual(warnings, [
    'gpt-7-nova: unknown GPT tier "nova", skipped (add it to GPT_TIERS)',
  ]);
});

// The CLI must fail loudly from any install path. An empty catalog resolves no reviewer,
// so a working CLI exits 1; a broken main guard prints nothing and exits 0.
function runCli(path) {
  return spawnSync(process.execPath, [path], { input: '{"models":[]}', encoding: 'utf8' });
}

test('CLI runs through a symlinked install and a path with a space', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crew resolve '));
  try {
    const copy = join(dir, 'resolve-models.mjs');
    copyFileSync(SCRIPT, copy);
    const link = join(dir, 'linked.mjs');
    symlinkSync(SCRIPT, link);
    for (const path of [SCRIPT, copy, link]) {
      const run = runCli(path);
      assert.equal(run.status, 1, path);
      assert.match(run.stderr, /Cannot resolve: reviewer/, path);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
