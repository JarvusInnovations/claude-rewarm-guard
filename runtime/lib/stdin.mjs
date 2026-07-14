/** The hook payload Claude Code pipes in on stdin, parsed. Throws on bad input. */
export async function readPayload() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Session ids are uuids, but they land in a file path — never trust them raw. */
export function safeSessionId(id) {
  if (typeof id !== 'string') return null;
  const clean = id.replace(/[^\w.-]/g, '');
  return clean && clean !== '.' && clean !== '..' ? clean : null;
}
