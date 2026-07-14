// Model id -> family. Ordered: the first match wins.
const FAMILIES = [
  [/fable|mythos/i, 'fable'],
  [/opus/i, 'opus'],
  [/sonnet/i, 'sonnet'],
  [/haiku/i, 'haiku'],
];

export function familyOf(model) {
  for (const [pattern, family] of FAMILIES) {
    if (pattern.test(model || '')) return family;
  }
  return null;
}

/** Input $/1M for a model, falling back to cfg.defaultRate for unknown families. */
export function rateFor(model, cfg) {
  const family = familyOf(model);
  const rate = family && cfg.rates[family];
  return typeof rate === 'number' ? rate : cfg.defaultRate;
}

/** Marginal cost, in dollars, of rebuilding `tokens` of cached prefix on `model`. */
export function rewarmCost(tokens, model, cfg) {
  return (tokens / 1e6) * rateFor(model, cfg) * cfg.premium;
}
