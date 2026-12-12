// BODY N BRAIN — score rule candidates against the published balance rubric.
//
//   node src/rubric.mjs [configsFile]
//
// Each line of the file is one candidate: {"label":"...","rules":{...}}.
// With no file, scores DEFAULT_RULES alone. Environment overrides:
//
//   PLAN='[{"depth":3,"games":120},{"depth":4,"games":100},{"depth":5,"games":80}]'
//   SEED=771103  TEMPERATURE=0.15
//
// Why a rubric rather than a single number: a configuration can sit on 50% at
// one search depth and collapse at another, which is what shipped for months
// without anyone noticing. Every term below is a penalty, so 0 is perfect and
// the ranking reads the same way every time. See docs/BALANCE.md.

import { makeRules, DEFAULT_RULES } from "./engine.mjs";
import { measure } from "./balance.mjs";
import { readFileSync } from "node:fs";

export const DEFAULT_PLAN = [
  { depth: 3, games: 120 },
  { depth: 4, games: 100 },
  { depth: 5, games: 80 },
];

/** Penalty weights, one per design goal in docs/BALANCE.md. */
export const WEIGHTS = {
  bias: 2.0, // first-player share away from 50%, at its worst depth
  swing: 1.5, // how far that share moves as the search deepens
  draw: 1.0, // draws
  dominance: 1.0, // one ending type taking more than half the games
  short: 1.0, // games over before a plan can form
  long: 0.5, // games that drag
};

const SHORT_PLIES = 24;
const LONG_PLIES = 80;

export function scoreRules({ rules, plan = DEFAULT_PLAN, temperature = 0.15, seed = 771103 }) {
  const rows = plan.map(({ depth, games }) => {
    const m = measure({ rules, games, depth, temperature, seed });
    const total = Object.values(m.reasons).reduce((a, b) => a + b, 0) || 1;
    return {
      depth,
      games,
      share: m.firstPlayerShare,
      draw: m.drawRate,
      plies: m.avgPlies,
      topReason: Math.max(...Object.values(m.reasons)) / total,
      reasons: m.reasons,
    };
  });

  const shares = rows.map((r) => r.share);
  const terms = {
    bias: Math.max(...shares.map((s) => Math.abs(s - 0.5))),
    swing: Math.max(...shares) - Math.min(...shares),
    draw: Math.max(...rows.map((r) => r.draw)),
    dominance: Math.max(0, Math.max(...rows.map((r) => r.topReason)) - 0.5),
    short: Math.max(...rows.map((r) => Math.max(0, SHORT_PLIES - r.plies) / SHORT_PLIES)),
    long: Math.max(...rows.map((r) => Math.max(0, r.plies - LONG_PLIES) / LONG_PLIES)),
  };
  const penalty =
    100 * Object.entries(terms).reduce((a, [k, v]) => a + WEIGHTS[k] * v, 0);
  return { rows, terms, penalty };
}

/**
 * Margin of error on a win share, as a percentage. Printed next to every row
 * because a 40-game difference of ten points is not a difference at all.
 */
export const moe = (games) => 100 * 1.96 * Math.sqrt(0.25 / games);

function main() {
  const plan = process.env.PLAN ? JSON.parse(process.env.PLAN) : DEFAULT_PLAN;
  const seed = Number(process.env.SEED || 771103);
  const temperature = Number(process.env.TEMPERATURE ?? 0.15);
  const file = process.argv[2];
  const candidates = file
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l))
    : [{ label: "DEFAULT_RULES", rules: {} }];

  const pct = (x) => (100 * x).toFixed(1).padStart(5) + "%";
  const scored = candidates.map((c) => ({
    ...c,
    ...scoreRules({ rules: makeRules(c.rules || {}), plan, temperature, seed }),
  }));
  scored.sort((a, b) => a.penalty - b.penalty);

  console.log(`seed ${seed}  temp ${temperature}  ${JSON.stringify(plan)}\n`);
  for (const c of scored) {
    console.log(
      `${(c.label || "?").padEnd(24)} 減点 ${c.penalty.toFixed(1).padStart(6)}` +
        `  偏り ${pct(c.terms.bias)}  振れ ${pct(c.terms.swing)}  引分 ${pct(c.terms.draw)}`
    );
    for (const r of c.rows)
      console.log(
        `    深さ${r.depth} (${String(r.games).padStart(3)}局 ±${moe(r.games).toFixed(0)}pt)` +
          ` 先手 ${pct(r.share)}  平均 ${r.plies.toFixed(1).padStart(5)}手  ${JSON.stringify(r.reasons)}`
      );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

// Keep the import honest: the rubric is about DEFAULT_RULES, not a copy of it.
void DEFAULT_RULES;
