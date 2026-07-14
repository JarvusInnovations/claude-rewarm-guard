import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, configPath, installDir } from '../runtime/lib/config.mjs';
import { LEGACY, MARKER, addHooks, findHooks, hookEntries, readSettings, settingsPath, stripHooks, writeSettings } from './settings.mjs';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const runtimeSource = join(packageRoot, 'runtime');

const TUNABLES = ['idleMinutes', 'costFloor', 'keyword', 'premium', 'defaultRate'];

function writeConfig(overrides) {
  const path = configPath();
  let current = {};
  try {
    current = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // first install
  }
  const merged = { ...DEFAULTS, ...current, ...overrides };
  writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);
  return { path, config: merged };
}

/** Hook entries as a paste-ready fragment, for settings files we can't safely rewrite. */
export function printHooks() {
  const fragment = {};
  for (const { event, entry } of hookEntries(installDir())) {
    fragment[event] ||= [];
    fragment[event].push(entry);
  }
  console.log(JSON.stringify({ hooks: fragment }, null, 2));
}

export function install(options = {}) {
  const target = installDir();
  const overrides = Object.fromEntries(TUNABLES.filter((k) => options[k] !== undefined).map((k) => [k, options[k]]));

  // Copy the runtime out of the package. npx caches are garbage-collected and
  // global installs get upgraded out from under you — hooks must not depend on
  // the package still being resolvable at prompt time.
  if (!options.dryRun) {
    mkdirSync(dirname(target), { recursive: true });
    rmSync(join(target, 'lib'), { recursive: true, force: true });
    cpSync(runtimeSource, target, { recursive: true });
  }
  console.log(`runtime  ${target}`);

  const { path: cfgPath, config } = options.dryRun
    ? { path: configPath(), config: { ...DEFAULTS, ...overrides } }
    : writeConfig(overrides);
  console.log(`config   ${cfgPath}`);
  console.log(
    `         idle ${config.idleMinutes}m · floor $${config.costFloor} · keyword ${config.keyword} · premium ${config.premium}x`,
  );

  if (options.print) {
    console.log('\nAdd these hooks to your settings file:\n');
    printHooks();
    return;
  }

  const target_settings = options.settings || settingsPath();
  let settings;
  try {
    settings = readSettings(target_settings);
  } catch (error) {
    console.error(`\n! ${target_settings} is not valid JSON — ${error.message}`);
    console.error('  Nothing was written to it. Run with --print to get the hook block to add by hand.');
    process.exitCode = 1;
    return;
  }

  const legacy = findHooks(settings, (command) => LEGACY.test(command));
  if (legacy.length) {
    if (options.migrate) {
      stripHooks(settings, (command) => LEGACY.test(command));
      console.log(`legacy   removed ${legacy.length} bash hook(s) from a previous manual install`);
    } else {
      console.log(`\n! Found ${legacy.length} hook(s) from the earlier bash implementation:`);
      for (const { event, command } of legacy) console.log(`    ${event}: ${command}`);
      console.log('  They will double up with this install. Re-run with --migrate to remove them.\n');
    }
  }

  addHooks(settings, target);
  if (!options.dryRun) writeSettings(target_settings, settings);
  console.log(`settings ${target_settings}${options.dryRun ? '  (dry run — not written)' : ''}`);
  console.log(`         SessionStart · UserPromptSubmit · SessionEnd\n`);
  console.log('Installed. New sessions pick the hooks up; restart any running one.');
}

export function uninstall(options = {}) {
  const target_settings = options.settings || settingsPath();
  let settings;
  try {
    settings = readSettings(target_settings);
  } catch (error) {
    console.error(`! ${target_settings} is not valid JSON — ${error.message}`);
    process.exitCode = 1;
    return;
  }

  const predicate = options.includeLegacy
    ? (command) => command.includes(MARKER) || LEGACY.test(command)
    : (command) => command.includes(MARKER);

  const removed = stripHooks(settings, predicate);
  if (removed && !options.dryRun) writeSettings(target_settings, settings);
  console.log(`settings ${removed} hook(s) removed from ${target_settings}`);

  const target = installDir();
  if (existsSync(target)) {
    if (!options.dryRun) rmSync(target, { recursive: true, force: true });
    console.log(`runtime  ${target} removed`);
  }

  // The config is the user's tuning, not our artifact — leaving it means a
  // reinstall picks their thresholds back up.
  if (existsSync(configPath())) console.log(`config   ${configPath()} left in place (delete it to reset)`);
  console.log(`\nUninstalled.${options.dryRun ? ' (dry run — nothing written)' : ''}`);
}
