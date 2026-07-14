import { loadConfig } from '../runtime/lib/config.mjs';
import { scanRewarms } from './scan.mjs';

const dollars = (n) => `$${n.toFixed(2)}`;
const millions = (n) => `${(n / 1e6).toFixed(1)}M`;

function groupByModel(events) {
  const byModel = new Map();
  for (const event of events) {
    const row = byModel.get(event.model) || { model: event.model, count: 0, tokens: 0, cost: 0 };
    row.count++;
    row.tokens += event.tokens;
    row.cost += event.cost;
    byModel.set(event.model, row);
  }
  return [...byModel.values()].sort((a, b) => b.cost - a.cost);
}

export async function report({ days = null, top = 5, json = false } = {}) {
  const cfg = loadConfig();
  const result = await scanRewarms(cfg, { sinceDays: days });

  if (json) {
    console.log(JSON.stringify({ config: cfg, ...result }, null, 2));
    return;
  }

  const { events, caught, rewarmCost, rewarmTokens, totalCreationCost, sessions } = result;
  const window = days ? `the last ${days} days` : 'all local history';

  console.log(`\nIdle-resume cache re-warms — ${window}, ${sessions} sessions\n`);

  if (!events.length) {
    console.log('  No re-warm events found. Nothing was rebuilt after a >1h idle.\n');
    return;
  }

  const share = totalCreationCost > 0 ? (rewarmCost / totalCreationCost) * 100 : 0;
  console.log(`  Re-warm events        ${events.length}`);
  console.log(`  Tokens rebuilt        ${millions(rewarmTokens)}`);
  console.log(`  Avoidable cost        ${dollars(rewarmCost)}`);
  console.log(`  Share of cache writes ${share.toFixed(0)}%  (of ${dollars(totalCreationCost)} total)\n`);

  console.log('  By model');
  for (const row of groupByModel(events)) {
    console.log(
      `    ${row.model.padEnd(28)} ${String(row.count).padStart(4)} events  ` +
        `${millions(row.tokens).padStart(7)}  ${dollars(row.cost).padStart(9)}`,
    );
  }

  console.log(`\n  Worst ${Math.min(top, events.length)}`);
  for (const event of events.slice(0, top)) {
    const when = new Date(event.ts * 1000).toISOString().slice(0, 10);
    console.log(
      `    ${dollars(event.cost).padStart(8)}  ${when}  ${event.idleHours.toFixed(1)}h idle  ` +
        `${millions(event.tokens)} tok  ${event.project}`,
    );
  }

  const caughtCost = caught.reduce((sum, e) => sum + e.cost, 0);
  const pct = events.length ? Math.round((caught.length / events.length) * 100) : 0;
  console.log(
    `\n  At your current threshold (costFloor ${dollars(cfg.costFloor)}, idle ${cfg.idleMinutes}m), the gate ` +
      `would have\n  warned on ${caught.length} of these ${events.length} events — ${dollars(caughtCost)} of ` +
      `${dollars(rewarmCost)} (${pct}%).\n`,
  );

  if (result.unknownModels.length) {
    console.log(
      `  Note: priced ${result.unknownModels.length} unrecognized model(s) at the ` +
        `$${cfg.defaultRate}/1M default — ${result.unknownModels.join(', ')}\n`,
    );
  }
}
