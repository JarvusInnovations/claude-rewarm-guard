import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { claudeDir } from '../runtime/lib/config.mjs';

// Every hook command we write contains this, and nothing else in a user's
// settings plausibly does. It is how uninstall finds exactly our entries.
export const MARKER = 'rewarm-guard';

// The pre-package bash implementation, if someone is upgrading from it.
export const LEGACY = /rewarm-(capture|gate|cleanup)\.sh/;

export const HOOKS = [
  { event: 'SessionStart', script: 'capture.mjs', matcher: '', timeout: 10 },
  { event: 'UserPromptSubmit', script: 'gate.mjs', matcher: '*', timeout: 15 },
  { event: 'SessionEnd', script: 'cleanup.mjs', matcher: '*', timeout: 10 },
];

export function settingsPath() {
  return join(claudeDir(), 'settings.json');
}

export function readSettings(path) {
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, 'utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function writeSettings(path, settings) {
  if (existsSync(path)) copyFileSync(path, `${path}.rewarm-guard.bak`);
  writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
}

/** The hook entries this package installs, pointing at an install directory. */
export function hookEntries(runtimeDir) {
  return HOOKS.map(({ event, script, matcher, timeout }) => ({
    event,
    entry: {
      matcher,
      hooks: [{ type: 'command', command: `node ${JSON.stringify(join(runtimeDir, script))}`, timeout }],
    },
  }));
}

function eachCommand(settings, visit) {
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== 'object') return;
  for (const event of Object.keys(hooks)) {
    if (!Array.isArray(hooks[event])) continue;
    for (const entry of hooks[event]) {
      if (!Array.isArray(entry?.hooks)) continue;
      for (const hook of entry.hooks) {
        if (typeof hook?.command === 'string') visit(hook.command, event);
      }
    }
  }
}

/** Commands matching a predicate, as [{event, command}]. */
export function findHooks(settings, predicate) {
  const found = [];
  eachCommand(settings, (command, event) => {
    if (predicate(command)) found.push({ event, command });
  });
  return found;
}

/**
 * Drop every hook whose command matches `predicate`, pruning entries and events
 * left empty. Mutates `settings`; returns the number of hooks removed. Entries
 * that also hold unrelated hooks keep those.
 */
export function stripHooks(settings, predicate) {
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== 'object') return 0;

  let removed = 0;
  for (const event of Object.keys(hooks)) {
    if (!Array.isArray(hooks[event])) continue;

    hooks[event] = hooks[event]
      .map((entry) => {
        if (!Array.isArray(entry?.hooks)) return entry;
        const kept = entry.hooks.filter((hook) => {
          const match = typeof hook?.command === 'string' && predicate(hook.command);
          if (match) removed++;
          return !match;
        });
        if (kept.length === entry.hooks.length) return entry;
        return kept.length ? { ...entry, hooks: kept } : null;
      })
      .filter(Boolean);

    if (!hooks[event].length) delete hooks[event];
  }
  if (!Object.keys(hooks).length) delete settings.hooks;
  return removed;
}

/** Idempotent: strips any prior install of ours, then adds fresh entries. */
export function addHooks(settings, runtimeDir) {
  stripHooks(settings, (command) => command.includes(MARKER));
  settings.hooks ||= {};
  for (const { event, entry } of hookEntries(runtimeDir)) {
    settings.hooks[event] ||= [];
    settings.hooks[event].push(entry);
  }
  return settings;
}
