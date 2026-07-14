import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { configPath, installDir, loadConfig, stateDir } from '../runtime/lib/config.mjs';
import { HOOKS, LEGACY, MARKER, findHooks, readSettings, settingsPath } from './settings.mjs';

export function status(options = {}) {
  const target = installDir();
  const runtimeOk = HOOKS.every(({ script }) => existsSync(join(target, script)));
  console.log(`\nruntime   ${target}`);
  console.log(`          ${runtimeOk ? 'present' : 'MISSING — run install'}`);

  const path = options.settings || settingsPath();
  let settings;
  try {
    settings = readSettings(path);
  } catch (error) {
    console.log(`\nsettings  ${path}\n          UNREADABLE — ${error.message}\n`);
    return;
  }

  const ours = findHooks(settings, (command) => command.includes(MARKER));
  const legacy = findHooks(settings, (command) => LEGACY.test(command));

  console.log(`\nsettings  ${path}`);
  if (!ours.length) {
    console.log('          no hooks wired — run install');
  } else {
    for (const { event } of ours) console.log(`          ${event} ✓`);
    const missing = HOOKS.filter(({ event }) => !ours.some((h) => h.event === event));
    for (const { event } of missing) console.log(`          ${event} — MISSING`);
  }
  if (legacy.length) console.log(`          ${legacy.length} legacy bash hook(s) still wired — reinstall with --migrate`);

  const cfg = loadConfig();
  console.log(`\nconfig    ${configPath()}${existsSync(configPath()) ? '' : ' (absent — using defaults)'}`);
  console.log(`          idle ${cfg.idleMinutes}m · floor $${cfg.costFloor} · keyword ${cfg.keyword} · premium ${cfg.premium}x`);
  console.log(`          rates ${Object.entries(cfg.rates).map(([k, v]) => `${k} $${v}`).join(' · ')} · default $${cfg.defaultRate}`);

  let tracked = 0;
  try {
    tracked = readdirSync(stateDir()).filter((f) => f.endsWith('.model')).length;
  } catch {
    // no state dir yet
  }
  console.log(`\nstate     ${tracked} session(s) tracked\n`);
}
