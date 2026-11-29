# Opsroom: Steering for Kiro

Place this file at `.kiro/steering/instructions.md`. It loads into every session, so it stays short. `docs/spec.md` is the source of truth for the product, and `docs/build-plan.md` holds the schedule and the spec amendments.

## What this project is

Opsroom is a calm control room for the medicine and vaccine stock of primary health centres in one local government area. It hides routine noise and raises a signal only when a facility's stock is heading for trouble. It is inspired by Stafford Beer's Project Cybersyn (1971 to 1973). It is a Kiroween 2026 entry in the Resurrection category. All data is synthetic.

## Time is short

The submission deadline is days away. Prefer a complete working path from data to signal to screen over any polish. If a task looks like it will take more than a few hours, say so and propose a smaller version. Never add a feature that is not in the scope lock.

## Scope lock

IN: seeded synthetic data generator, statistical filter (normal, transient spike, structural shift), stock-risk, silence, and data-quality signals, simple alert escalation, evaluation harness against a naive baseline, the Opsroom interface.

STRETCH (only when I ask): what-if stock projection.

OUT (never build or suggest): real facility or patient data, live health data sources, user accounts, any backend or database, LLM calls at runtime, clinical advice, hardware or telex integration, sound.

If a request seems to need something OUT, stop and ask me.

## Architecture boundaries

- `src/core/`: pure TypeScript. No DOM, no React, no timers, no `Date`, no `performance`, no `Math.random`. Time is an integer period index passed in as data (the field is named `period`, not `day`). Functions never mutate their inputs.
- `src/synth/`: seeded data generator and evaluation harness. Only the seeded random generator, never `Math.random`.
- `src/opsroom/`: React components and styling. Reads state from `core`. Never computes statistics, urgency, or escalation itself.
- All tunable numbers live in `src/core/config.ts`. Never hardcode thresholds elsewhere.

## Domain rules the filter must respect

- A standard deviation of zero must not make every change a breach. Use a minimum standard deviation from config.
- When stock is 0, reported consumption is censored (nothing could be dispensed). Do not update the baseline from those reports.
- A delivery makes stock jump. It is never a consumption breach.
- A missing report is not an event. Silence is found by reading the state as of a given period.
- A report whose stock does not equal previous stock plus received minus consumed (within a tolerance) raises a data-quality signal. Real reports are messy.

## Conventions

- TypeScript strict mode. No `any`. No non-null assertions without a comment explaining why.
- No semicolons, single quotes, 2-space indent, extensionless relative imports.
- `verbatimModuleSyntax` is on: use `import type` and `export type` for types.
- `erasableSyntaxOnly` is on: string unions, never `enum`.
- Import `describe`, `it`, `expect` explicitly from `vitest`. Do not enable Vitest globals.

## Testing

- Vitest for unit tests and `fast-check` for property-based tests. Every function in `core` gets at least one property test.
- Never weaken, skip, or delete a test to make it pass. If a test seems wrong, tell me why first.
- If a property fails and fast-check shrinks to a counterexample, report it to me. Do not narrow the property to make it pass.
- Tests assert invariants and directions, not exact numbers that depend on tuning.

## Workflow

1. One spec at a time: requirements, then design, then tasks. Stop for my approval after each stage.
2. Do one task at a time and stop after each so I can review and commit.
3. After every task run `npm test`, `npm run build`, and `npm run lint`, and report the real counts.
4. Never mark a task done while a gate fails.
5. When unsure, ask one specific question instead of guessing. List every ambiguity in a spec as a numbered question with a recommended answer.

## Do not change without asking me first

- `package.json`, any `tsconfig*.json`, `vite.config.ts`, `eslint.config.js`
- Any dependency
- `docs/spec.md` and `docs/build-plan.md`

Current dependencies: React, React DOM, Vite, TypeScript (pinned ~5.9.3), ESLint, Vitest, `fast-check`.

## Environment

Windows PowerShell 5.1. `&&` is not valid, so run one command at a time. If `npm` fails with a certificate error, the fix is `$env:NODE_OPTIONS="--use-system-ca"`. Never use `--force` or `--legacy-peer-deps`.

## Honesty and safety

- The interface and README must say plainly that all data is synthetic.
- Never present output as clinical advice. A rise in consumption means a possible change in demand, never a diagnosis.
- Never imply affiliation with any health agency or real facility.
- Say "statistical filter" unless the code is truly Bayesian.
- Write "inspired by" for Cybersyn and do not state historical specifics as fact.
- Never commit third-party data. Only synthetic data goes in the repository.

## Design tone

Calm, precise, and quiet by default. The screen shows nothing alarming unless a signal is active. High contrast, and never convey meaning by color alone.
