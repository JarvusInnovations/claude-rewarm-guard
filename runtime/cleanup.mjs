#!/usr/bin/env node
// SessionEnd hook — drops this session's captured-model state file, so state/
// doesn't accumulate. capture.mjs also sweeps files older than two days, which
// covers sessions that end without this hook firing.
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './lib/config.mjs';
import { readPayload, safeSessionId } from './lib/stdin.mjs';

try {
  const payload = await readPayload();
  const sessionId = safeSessionId(payload.session_id);
  if (sessionId) unlinkSync(join(stateDir(), `${sessionId}.model`));
} catch {
  // already gone, or never written
}
process.exit(0);
