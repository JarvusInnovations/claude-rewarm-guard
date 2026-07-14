#!/usr/bin/env node
import { install, uninstall } from '../src/install.mjs';
import { report } from '../src/report.mjs';
import { status } from '../src/status.mjs';

const USAGE = `
claude-rewarm-guard — stop paying to rebuild an expired prompt cache

  install      wire the hooks into Claude Code
  uninstall    remove them
  status       show what is installed and how it is tuned
  report       what idle-resume re-warms have already cost you

install
  --cost-floor <n>   only warn above this many dollars      (default 1)
  --idle-min <n>     minutes idle before the cache is cold  (default 50)
  --keyword <word>   prompt keyword that approves a rebuild (default WARMOK)
  --premium <n>      write/read price spread                (default 1.9)
  --settings <path>  settings file to modify   (default ~/.claude/settings.json)
  --print            print the hook JSON instead of writing it
  --migrate          also remove hooks from the earlier bash implementation
  --dry-run          report what would change, write nothing

uninstall
  --settings <path>  settings file to modify
  --include-legacy   also remove the earlier bash implementation's hooks
  --dry-run

report
  --days <n>         only look this far back  (default: all local history)
  --top <n>          worst-offender rows      (default 5)
  --json
`;

const NUMERIC = { 'cost-floor': 'costFloor', 'idle-min': 'idleMinutes', premium: 'premium', 'default-rate': 'defaultRate', days: 'days', top: 'top' };
const STRING = { keyword: 'keyword', settings: 'settings' };
const BOOLEAN = { print: 'print', migrate: 'migrate', 'dry-run': 'dryRun', 'include-legacy': 'includeLegacy', json: 'json' };

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const flag = arg.slice(2);

    if (BOOLEAN[flag]) {
      options[BOOLEAN[flag]] = true;
    } else if (NUMERIC[flag]) {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) throw new Error(`--${flag} needs a non-negative number`);
      options[NUMERIC[flag]] = value;
    } else if (STRING[flag]) {
      const value = argv[++i];
      if (!value) throw new Error(`--${flag} needs a value`);
      options[STRING[flag]] = value;
    } else {
      throw new Error(`unknown flag: --${flag}`);
    }
  }
  return options;
}

const [command, ...rest] = process.argv.slice(2);

try {
  const options = parseArgs(rest);
  switch (command) {
    case 'install':
      install(options);
      break;
    case 'uninstall':
      uninstall(options);
      break;
    case 'status':
      status(options);
      break;
    case 'report':
      await report(options);
      break;
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      console.log(USAGE);
      break;
    default:
      console.error(`unknown command: ${command}`);
      console.log(USAGE);
      process.exitCode = 1;
  }
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
