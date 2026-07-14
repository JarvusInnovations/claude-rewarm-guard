#!/usr/bin/env node
// UserPromptSubmit hook — the gate.
//
// Warns before an expensive prompt-cache re-warm when resuming (or un-idling) a
// large-context session past the 1-hour cache TTL. Only the main thread submits
// user prompts, so this is inherently main-thread-only; subagents get a 5-minute
// TTL and are never resumed.
//
// FAIL-OPEN. Any missing field, parse error, or unreadable file allows the prompt.
// A cost warning must never wedge someone out of their own session.
//
// It blocks only when all of these hold:
//   - the prompt does not contain the approval keyword, and
//   - idle since the last turn >= idleMinutes, and
//   - the estimated rebuild exceeds costFloor dollars.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, stateDir } from './lib/config.mjs';
import { rateFor } from './lib/pricing.mjs';
import { lastUsageTurn } from './lib/transcript.mjs';
import { readPayload, safeSessionId } from './lib/stdin.mjs';

// Empty stdout + exit 0 => the prompt proceeds untouched.
const allow = () => process.exit(0);

/**
 * Newest observation wins. SessionStart is the only hook handed the resolved
 * model, so its capture is authoritative on resume (it sees `--model` overrides).
 * But a mid-session `/model` switch leaves that capture stale while the
 * transcript's last turn carries the truth — so whichever was seen later wins.
 */
function resolveModel(turn, sessionId) {
  if (!sessionId) return turn.model;
  try {
    const raw = readFileSync(join(stateDir(), `${sessionId}.model`), 'utf8');
    const [model, seenAt] = raw.trim().split(/\s+/);
    const ts = Number(seenAt);
    if (model && Number.isFinite(ts) && ts >= turn.ts) return model;
  } catch {
    // no capture for this session => trust the transcript
  }
  return turn.model;
}

try {
  const payload = await readPayload();
  const cfg = loadConfig();

  if (String(payload.prompt || '').includes(cfg.keyword)) allow();

  const transcript = payload.transcript_path;
  if (!transcript || !existsSync(transcript)) allow();

  const turn = lastUsageTurn(transcript);
  if (!turn) allow();

  const idleSeconds = Math.floor(Date.now() / 1000) - turn.ts;
  if (idleSeconds < cfg.idleMinutes * 60) allow(); // cache still warm

  const model = resolveModel(turn, safeSessionId(payload.session_id));

  // Everything the next request would have to re-send: the whole cached prefix.
  const contextTokens = turn.read + turn.input + turn.creation;
  const cost = (contextTokens / 1e6) * rateFor(model, cfg) * cfg.premium;
  if (cost <= cfg.costFloor) allow();

  const contextK = Math.round(contextTokens / 1000);
  const idleHours = (idleSeconds / 3600).toFixed(1);
  const reason =
    `⚠️  Cache re-warm guard: this session holds ~${contextK}k cached tokens (${model}) and has been ` +
    `idle ${idleHours}h — past the 1-hour cache TTL, so this prompt rebuilds the whole prefix at write ` +
    `rates ≈ $${cost.toFixed(2)}. Re-send with ${cfg.keyword} to proceed, or /clear (or a fresh session) ` +
    `to avoid the rebuild.`;

  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
} catch {
  // fall through to allow
}
process.exit(0);
