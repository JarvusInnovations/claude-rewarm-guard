import { openSync, fstatSync, readSync, closeSync } from 'node:fs';

// Transcripts reach hundreds of MB. The gate runs on every prompt, so it reads a
// bounded window off the end rather than streaming the file.
const TAIL_BYTES = 1_000_000;

export function tailLines(path, maxBytes = TAIL_BYTES) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const { size } = fstatSync(fd);
    const length = Math.min(size, maxBytes);
    if (length === 0) return [];
    const start = size - length;
    const buf = Buffer.allocUnsafe(length);
    readSync(fd, buf, 0, length, start);
    const lines = buf.toString('utf8').split('\n');
    // A window that starts mid-file almost certainly starts mid-line.
    if (start > 0) lines.shift();
    return lines;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Token counts for one assistant turn. Claude Code has written cache-creation
 * both as a flat `cache_creation_input_tokens` and as a `cache_creation` object
 * split by TTL; a turn carries one or the other depending on version.
 */
function usageOf(entry) {
  const u = entry?.message?.usage;
  if (!u || u.output_tokens == null) return null;
  const creation =
    u.cache_creation_input_tokens ??
    (u.cache_creation
      ? (u.cache_creation.ephemeral_5m_input_tokens || 0) + (u.cache_creation.ephemeral_1h_input_tokens || 0)
      : 0);
  return {
    read: u.cache_read_input_tokens || 0,
    input: u.input_tokens || 0,
    creation: creation || 0,
  };
}

// Claude Code logs injected placeholder turns (API errors, interrupts) as an
// assistant message with model "<synthetic>" and all-zero usage. No API call was
// made. Skipping them matters most in the gate: a synthetic turn appended after a
// real one is the *last* line of the transcript, and reading its zero context
// would quote a $0 rebuild for a session that still holds the whole prefix.
const SYNTHETIC = '<synthetic>';

/** One real assistant turn with usage, or null for any other line. */
export function parseTurn(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (!entry || entry.type !== 'assistant') return null;
  if (entry.message?.model === SYNTHETIC) return null;
  const usage = usageOf(entry);
  if (!usage) return null;
  const ms = Date.parse(entry.timestamp || '');
  return {
    // Retries and stream re-writes emit the same request twice; this is the dedupe key.
    key: `${entry.requestId || '?'}:${entry.message?.id || '?'}`,
    ts: Number.isFinite(ms) ? Math.floor(ms / 1000) : 0,
    model: entry.message?.model || '?',
    ...usage,
  };
}

/** The most recent assistant turn carrying usage, or null. */
export function lastUsageTurn(path) {
  const lines = tailLines(path);
  for (let i = lines.length - 1; i >= 0; i--) {
    const turn = parseTurn(lines[i]);
    if (turn && turn.ts > 0) return turn;
  }
  return null;
}
