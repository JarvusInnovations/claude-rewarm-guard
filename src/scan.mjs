import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { claudeDir } from '../runtime/lib/config.mjs';
import { familyOf, rateFor } from '../runtime/lib/pricing.mjs';
import { parseTurn } from '../runtime/lib/transcript.mjs';

// A gap this long means the 1-hour cache had certainly expired.
const IDLE_GAP_SECONDS = 3600;
// Below this, a cache-creation burst is ordinary incremental growth (a new tool
// result appended to the prefix), not a rebuild of an expired prefix.
const REWARM_TOKEN_FLOOR = 50_000;

export function projectsDir() {
  return join(claudeDir(), 'projects');
}

function walkTranscripts(dir, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkTranscripts(path, found);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) found.push(path);
  }
  return found;
}

async function readTurns(path) {
  const turns = [];
  const stream = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    const turn = parseTurn(line);
    if (turn && turn.ts > 0) turns.push(turn);
  }
  return turns;
}

/**
 * Reconstruct idle-resume re-warms from local transcripts.
 *
 * Within one session, an assistant turn that follows a >1h gap and writes a large
 * chunk of cache is rebuilding a prefix that had already been cached and expired.
 * Those tokens would otherwise have been reads, so the avoidable cost is the
 * write/read spread (cfg.premium) — this is the same arithmetic the gate uses to
 * predict, applied backwards to what already happened.
 */
export async function scanRewarms(cfg, { sinceDays = null } = {}) {
  const root = projectsDir();
  if (!existsSync(root)) throw new Error(`no transcripts found at ${root}`);

  const cutoff = sinceDays ? Math.floor(Date.now() / 1000) - sinceDays * 86400 : 0;
  const seen = new Set(); // retries re-log the same request; count each once
  const events = [];
  const unknownModels = new Set();
  let sessions = 0;
  let totalCreationTokens = 0;
  let totalCreationCost = 0;

  for (const path of walkTranscripts(root)) {
    let turns;
    try {
      if (statSync(path).size === 0) continue;
      turns = await readTurns(path);
    } catch {
      continue; // unreadable transcript
    }
    if (!turns.length) continue;
    sessions++;
    turns.sort((a, b) => a.ts - b.ts);

    let previous = null;
    for (const turn of turns) {
      if (seen.has(turn.key)) continue;
      seen.add(turn.key);
      if (turn.ts < cutoff) {
        previous = turn;
        continue;
      }
      if (!familyOf(turn.model)) unknownModels.add(turn.model);

      const rate = rateFor(turn.model, cfg);
      totalCreationTokens += turn.creation;
      // Full write price of everything cached, for context on the avoidable slice.
      totalCreationCost += (turn.creation / 1e6) * rate * 2.0;

      const gap = previous ? turn.ts - previous.ts : 0;
      if (gap > IDLE_GAP_SECONDS && turn.creation > REWARM_TOKEN_FLOOR) {
        events.push({
          session: path.split('/').pop().replace(/\.jsonl$/, ''),
          project: path.split('/').slice(-2)[0],
          ts: turn.ts,
          model: turn.model,
          idleHours: gap / 3600,
          tokens: turn.creation,
          cost: (turn.creation / 1e6) * rate * cfg.premium,
          // What the gate would have quoted at the moment of the resume.
          quoted: ((previous.read + previous.input + previous.creation) / 1e6) * rate * cfg.premium,
        });
      }
      previous = turn;
    }
  }

  events.sort((a, b) => b.cost - a.cost);
  return {
    sessions,
    events,
    unknownModels: [...unknownModels],
    totalCreationTokens,
    totalCreationCost,
    rewarmTokens: events.reduce((sum, e) => sum + e.tokens, 0),
    rewarmCost: events.reduce((sum, e) => sum + e.cost, 0),
    // The gate only fires above costFloor, so this is what it would actually have caught.
    caught: events.filter((e) => e.quoted > cfg.costFloor),
  };
}
