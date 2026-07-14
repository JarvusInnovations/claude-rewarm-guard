import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(dirname(fileURLToPath(import.meta.url))), 'runtime', 'gate.mjs');

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'rewarm-'));
  mkdirSync(join(dir, 'hooks', 'rewarm-guard', 'state'), { recursive: true });
  return dir;
}

/** One assistant turn, `idleMinutes` ago, holding `contextTokens` of cached prefix. */
function transcript(dir, { idleMinutes, contextTokens, model = 'claude-opus-4-8' }) {
  const ts = new Date(Date.now() - idleMinutes * 60_000).toISOString();
  const turn = {
    type: 'assistant',
    timestamp: ts,
    requestId: 'req_1',
    message: {
      id: 'msg_1',
      model,
      usage: { output_tokens: 100, input_tokens: 5, cache_read_input_tokens: contextTokens, cache_creation_input_tokens: 0 },
    },
  };
  const path = join(dir, 'transcript.jsonl');
  writeFileSync(path, `${JSON.stringify(turn)}\n`);
  return path;
}

function runGate(dir, payload) {
  const out = execFileSync('node', [GATE], {
    input: JSON.stringify(payload),
    env: { ...process.env, CLAUDE_CONFIG_DIR: dir, REWARM_GUARD_CONFIG: join(dir, 'rewarm-guard.json') },
    encoding: 'utf8',
  });
  return out.trim() ? JSON.parse(out) : null; // null == allowed
}

test('blocks an idle session with an expensive prefix', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 400k tokens on opus: 0.4 * 5 * 1.9 = $3.80, over the $1 floor.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000 });
  const result = runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'carry on' });

  assert.equal(result.decision, 'block');
  assert.match(result.reason, /\$3\.80/);
  assert.match(result.reason, /WARMOK/);
});

test('allows when the cache is still warm', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const path = transcript(dir, { idleMinutes: 5, contextTokens: 400_000 });
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'carry on' }), null);
});

test('the keyword approves the rebuild', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000 });
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'carry on WARMOK' }), null);
});

test('allows when the rebuild is cheap', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 400k on haiku: 0.4 * 1 * 1.9 = $0.76, under the floor.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000, model: 'claude-haiku-4-5-20251001' });
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' }), null);
});

test('prices a small context on an expensive model', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 60k on fable: 0.06 * 10 * 1.9 = $1.14, just over the floor.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 60_000, model: 'claude-fable-5' });
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' }).decision, 'block');
});

test('a newer SessionStart capture overrides the transcript model', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Transcript says haiku (cheap, would allow) but the session was resumed on opus.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000, model: 'claude-haiku-4-5-20251001' });
  const now = Math.floor(Date.now() / 1000);
  writeFileSync(join(dir, 'hooks', 'rewarm-guard', 'state', 's1.model'), `claude-opus-4-8 ${now}\n`);

  const result = runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' });
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /claude-opus-4-8/);
});

test('a stale capture loses to the transcript', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Captured opus at session start, but the user has since /model'd down to haiku.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000, model: 'claude-haiku-4-5-20251001' });
  const stale = Math.floor(Date.now() / 1000) - 60 * 60 * 24;
  writeFileSync(join(dir, 'hooks', 'rewarm-guard', 'state', 's1.model'), `claude-opus-4-8 ${stale}\n`);

  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' }), null);
});

test('config overrides the floor', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  writeFileSync(join(dir, 'rewarm-guard.json'), JSON.stringify({ costFloor: 10, keyword: 'YOLO' }));
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000 }); // $3.80 < $10
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' }), null);
});

test('fails open on garbage', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000 });

  assert.equal(runGate(dir, {}), null, 'empty payload');
  assert.equal(runGate(dir, { transcript_path: '/nonexistent.jsonl', prompt: 'x' }), null, 'missing transcript');
  assert.equal(runGate(dir, { transcript_path: dir, prompt: 'x' }), null, 'transcript is a directory');

  writeFileSync(join(dir, 'rewarm-guard.json'), 'not json at all');
  assert.equal(runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' }).decision, 'block', 'bad config falls back to defaults');

  const empty = join(dir, 'empty.jsonl');
  writeFileSync(empty, '');
  assert.equal(runGate(dir, { transcript_path: empty, prompt: 'x' }), null, 'empty transcript');

  const junk = join(dir, 'junk.jsonl');
  writeFileSync(junk, 'not json\n{"type":"user"}\n');
  assert.equal(runGate(dir, { transcript_path: junk, prompt: 'x' }), null, 'no usage turns');
});

test('sees past a trailing synthetic turn to the real one', (t) => {
  const dir = sandbox();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // An API error or interrupt appends a zero-usage "<synthetic>" turn. Reading it
  // instead of the real turn below would quote a $0 rebuild and allow the prompt.
  const path = transcript(dir, { idleMinutes: 120, contextTokens: 400_000 });
  const synthetic = {
    type: 'assistant',
    timestamp: new Date().toISOString(),
    message: {
      id: 'msg_2',
      model: '<synthetic>',
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  };
  appendFileSync(path, `${JSON.stringify(synthetic)}\n`);

  const result = runGate(dir, { session_id: 's1', transcript_path: path, prompt: 'x' });
  assert.equal(result.decision, 'block', 'still gates on the last real turn');
  assert.match(result.reason, /claude-opus-4-8/);
});

test('fails open on a totally malformed stdin payload', () => {
  const dir = sandbox();
  const out = execFileSync('node', [GATE], {
    input: 'this is not json',
    env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
    encoding: 'utf8',
  });
  assert.equal(out.trim(), '');
  rmSync(dir, { recursive: true, force: true });
});
