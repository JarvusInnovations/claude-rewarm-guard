#!/usr/bin/env node
// SessionStart hook — records the session's resolved active model.
//
// SessionStart is the only hook handed a `model` field, and it fires on resume
// with the model already resolved — including a `--model` / ANTHROPIC_MODEL
// override — before the first request goes out. The gate needs that to price a
// rebuild. Pure side-effect: writes a state file, prints nothing.
//
// State file: <installDir>/state/<session_id>.model  ->  "<model> <epoch>"
import { mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './lib/config.mjs';
import { readPayload, safeSessionId } from './lib/stdin.mjs';

const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

// Backstop for sessions that die without firing SessionEnd.
function sweepStale(dir) {
  const cutoff = Date.now() - MAX_AGE_MS;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.model')) continue;
    const path = join(dir, name);
    try {
      if (statSync(path).mtimeMs < cutoff) unlinkSync(path);
    } catch {
      // raced with another session's cleanup
    }
  }
}

try {
  const payload = await readPayload();
  const dir = stateDir();
  mkdirSync(dir, { recursive: true });

  try {
    sweepStale(dir);
  } catch {
    // hygiene is best-effort; never block the capture below
  }

  const sessionId = safeSessionId(payload.session_id);
  if (sessionId && payload.model) {
    const seenAt = Math.floor(Date.now() / 1000);
    writeFileSync(join(dir, `${sessionId}.model`), `${payload.model} ${seenAt}\n`);
  }
} catch {
  // a missed capture just means the gate falls back to the transcript's model
}
process.exit(0);
