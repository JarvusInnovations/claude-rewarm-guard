import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, addHooks, findHooks, stripHooks } from '../src/settings.mjs';

const RUNTIME = '/home/user/.claude/hooks/rewarm-guard';

const existing = () => ({
  hooks: {
    SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'some-other-tool' }] }],
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'bash /somewhere/other.sh' }] }],
  },
});

test('adds three hooks without disturbing existing ones', () => {
  const settings = addHooks(existing(), RUNTIME);

  assert.equal(settings.hooks.SessionStart.length, 2, 'appended alongside the existing SessionStart hook');
  assert.equal(settings.hooks.SessionStart[0].hooks[0].command, 'some-other-tool');
  assert.equal(settings.hooks.PreToolUse.length, 1, 'unrelated events untouched');

  const ours = findHooks(settings, (c) => c.includes(MARKER));
  assert.deepEqual(
    ours.map((h) => h.event).sort(),
    ['SessionEnd', 'SessionStart', 'UserPromptSubmit'],
  );
  for (const { command } of ours) assert.match(command, /^node "/);
});

test('install is idempotent', () => {
  let settings = addHooks(existing(), RUNTIME);
  settings = addHooks(settings, RUNTIME);
  settings = addHooks(settings, RUNTIME);

  assert.equal(findHooks(settings, (c) => c.includes(MARKER)).length, 3, 'no duplicates after repeated installs');
  assert.equal(settings.hooks.SessionStart.length, 2);
});

test('reinstall to a new path replaces the old wiring', () => {
  let settings = addHooks(existing(), '/old/path/rewarm-guard');
  settings = addHooks(settings, RUNTIME);

  const ours = findHooks(settings, (c) => c.includes(MARKER));
  assert.equal(ours.length, 3);
  for (const { command } of ours) assert.ok(command.includes(RUNTIME), 'points at the new runtime');
});

test('uninstall restores the original shape exactly', () => {
  const before = existing();
  const settings = addHooks(existing(), RUNTIME);
  const removed = stripHooks(settings, (c) => c.includes(MARKER));

  assert.equal(removed, 3);
  assert.deepEqual(settings, before, 'round-trips to the original settings');
});

test('uninstall keeps unrelated hooks sharing an entry', () => {
  const settings = {
    hooks: {
      SessionEnd: [
        {
          matcher: '*',
          hooks: [
            { type: 'command', command: 'node "/x/rewarm-guard/cleanup.mjs"' },
            { type: 'command', command: 'my-own-cleanup' },
          ],
        },
      ],
    },
  };

  assert.equal(stripHooks(settings, (c) => c.includes(MARKER)), 1);
  assert.deepEqual(settings.hooks.SessionEnd[0].hooks, [{ type: 'command', command: 'my-own-cleanup' }]);
});

test('uninstall from an empty settings file is a no-op', () => {
  const settings = {};
  assert.equal(stripHooks(settings, (c) => c.includes(MARKER)), 0);
  assert.deepEqual(settings, {});
});

test('the marker does not match the legacy bash hooks', () => {
  const settings = {
    hooks: { UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command: "bash '/home/u/.claude/hooks/rewarm-gate.sh'" }] }] },
  };
  assert.equal(stripHooks(settings, (c) => c.includes(MARKER)), 0, 'legacy needs its own predicate, not ours');
});
