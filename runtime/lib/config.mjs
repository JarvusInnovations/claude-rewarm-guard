import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULTS = {
  // Minutes of inactivity after which the 1-hour main-thread prompt cache is
  // treated as expired. Below the true 60 so we gate before the cliff, not after.
  idleMinutes: 50,
  // Only gate when the estimated rebuild exceeds this many dollars.
  costFloor: 1.0,
  // Include this anywhere in a prompt to approve the rebuild and proceed.
  keyword: 'WARMOK',
  // A re-warm pays a 1-hour cache write (2.0x input) where a hit would have paid
  // a read (0.1x input). The marginal cost of the rebuild is the difference.
  premium: 1.9,
  // Input price, $/1M tokens, by model family.
  rates: { fable: 10, opus: 5, sonnet: 3, haiku: 1 },
  // Used when a model matches no known family (e.g. a model released after this
  // version). Gating an unknown model at a plausible rate beats not gating it.
  defaultRate: 5,
};

export function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

export function installDir() {
  return join(claudeDir(), 'hooks', 'rewarm-guard');
}

export function stateDir() {
  return join(installDir(), 'state');
}

export function configPath() {
  return process.env.REWARM_GUARD_CONFIG || join(claudeDir(), 'rewarm-guard.json');
}

const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);

/**
 * Defaults <- config file, with every field validated. A malformed config must
 * degrade to defaults rather than throw: these hooks run on the prompt path.
 */
export function loadConfig() {
  let file = {};
  try {
    const parsed = JSON.parse(readFileSync(configPath(), 'utf8'));
    if (parsed && typeof parsed === 'object') file = parsed;
  } catch {
    // absent or unreadable config => defaults
  }

  const rates = { ...DEFAULTS.rates };
  if (file.rates && typeof file.rates === 'object') {
    for (const [family, rate] of Object.entries(file.rates)) {
      const r = num(rate, null);
      if (r !== null) rates[family] = r;
    }
  }

  return {
    idleMinutes: num(file.idleMinutes, DEFAULTS.idleMinutes),
    costFloor: num(file.costFloor, DEFAULTS.costFloor),
    keyword: typeof file.keyword === 'string' && file.keyword.trim() ? file.keyword.trim() : DEFAULTS.keyword,
    premium: num(file.premium, DEFAULTS.premium),
    defaultRate: num(file.defaultRate, DEFAULTS.defaultRate),
    rates,
  };
}
