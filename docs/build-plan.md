# Opsroom: Build Plan (7 days)

Place this file at `docs/build-plan.md`. It sits beside `docs/spec.md`. Where the two disagree, this file wins, and its amendments should be applied to `docs/spec.md` first.

Cutoff: Friday, December 4, 2026, 2:00 PM Pacific, which is 11:00 pm in Nigeria. No extensions. Plan to submit on Thursday evening and use Friday only for fixes.

## 1. Ground rules

- One working path from data to signal to screen beats any polish.
- Everything is built in Kiro. Use specs for the core logic and Kiro's chat (vibe coding) for the interface, so your write-up can honestly compare the two approaches.
- Long days are fine for the next six days, but stop coding by midnight and sleep. Fatigue mistakes (wrong folders, deleted lines, bad pastes) have already cost hours.
- End every day the same way: commit, tick finished tasks, and write 3 lines in `docs/kiro-notes.md`.
- Never commit third-party data. Only synthetic data goes in the repository.

## 2. Amendments to docs/spec.md (apply before the first spec)

1. Rename the time field `day` to `period` everywhere. The demo can still label a period as a day, and the write-up should say real reporting is usually slower.
2. Add `minSd` to the config, a floor for the standard deviation, so a flat series does not make every change a breach.
3. Censored demand: when `stockOnHand` is 0, do not update the baseline from that report.
4. Deliveries: stock jumping up because of `received` is never a consumption breach.
5. Add a data-quality signal. If stock does not equal previous stock plus received minus consumed (within `balanceTolerance`), raise `dataQuality` (tier: advisory). Real reports are messy.
6. Escalation stays small: a pure function over signals and acknowledgement events, two levels, no animation.
7. The what-if projection stays STRETCH. Sound is OUT.
8. Evaluation: tune thresholds on seeds 1 to 20 and report results only on held-out seeds 101 to 120.

## 3. Day-by-day plan

Today is Saturday, November 28. Everything stays in scope. The order below decides what gets done first, so if time runs short, only the last items are affected.

**Feature freeze: Wednesday, December 2 at noon.** After that, only fixes, the video, the write-up, and the submission.

| Day | Date | Goal | Exit check |
| --- | --- | --- | --- |
| 1 | Sat Nov 28 | Install finishes, files in place, repo pushed. Cyberstride spec approved (requirements, design, tasks). Hook set up. `kiro-notes.md` started. | Pushed. Spec approved. |
| 2 | Sun Nov 29 | Cyberstride tasks done with property tests. Deploy a blank stub site. | Core complete. Stub URL loads. |
| 3 | Mon Nov 30 | Synth spec: seeded generator, injected faults, evaluation harness. Run it. Escalation spec and function if time allows. | Numbers for naive versus Opsroom on held-out seeds. |
| 4 | Tue Dec 1 | Opsroom screen in Kiro chat (vibe mode): facility grid, signal queue, detail chart, summary. Wire in escalation and the telex ticker. | One complete path works in the browser. |
| 5 | Wed Dec 2 | Freeze at noon. What-if panel only if everything else is done. Polish, accessibility, README, deploy the final build, record the video, draft the write-up. | Final build live. Video uploaded as public on YouTube. |
| 6 | Thu Dec 3 | Fixes only. Finish the write-up, fill the Devpost form, submit in the evening, and save the confirmation. | Submission confirmed. |
| Buffer | Fri Dec 4 | Fixes only, until 11:00 pm Nigeria time. | Do not plan new work here. |

Tripwires (not decisions): if a day's exit check is not met by the end of that day, the next item in the section 6 list is dropped automatically, with no debate. The video and the write-up are never dropped.

## 4. Kiro prompts

### Spec 1: cyberstride

```
Using docs/spec.md sections 5, 6, and 7, the amendments in docs/build-plan.md section 2, and the steering file, create a spec named "cyberstride" for the statistical filter and signals module in src/core. Pure TypeScript, no browser APIs. Generate requirements first and stop for my review.

Requirements must be numbered (R1, R2, ...) with testable acceptance criteria. Cover: report validation (invalid, duplicate, and out-of-order reports are ignored); per-series baseline, warm-up, minimum standard deviation, breach, and breach runs; the three states (normal, transient spike, structural shift); baseline freeze and reset; censored demand when stock is 0; restocks; forecast consumption and days of stock; the five signal kinds and tiers; no duplicate signals; a total urgency order; reading state as of a past period using only reports at or before it; silence detection; stock-balance data-quality signals; determinism and purity. Require property-based tests with fast-check.

List every ambiguity as a numbered question with a recommended answer. Do not decide them silently. Keep it lean, about 25 requirements.
```

When the requirements arrive, read them fully before approving. Then reply "Requirements approved. Generate the design and stop for review", then the same for tasks. Run one task at a time and check your credit balance after the first spec.

### Hook (one is enough)

In Kiro's hooks panel, create a hook with this instruction. The exact trigger options depend on your version.

```
When a TypeScript file under src/core is saved, run npm test and report any failures.
```

### Spec 2: synth

```
Using docs/spec.md sections 9 and 10 and the amendments in docs/build-plan.md, create a spec named "synth" for the seeded data generator and the evaluation harness in src/synth. Generate requirements first and stop for my review. Cover: a seeded generator (same seed gives identical data, never Math.random); 12 facilities, 4 illustrative commodities, 90 periods; noise and periodic resupply; injected faults with ground-truth labels (demand surge, delayed resupply leading to stockout, silent facility, one-off spike that must not alert); a naive baseline dashboard; metrics (signals per period, recall of injected stockouts signalled before the stockout, false action signals on clean series); tuning on seeds 1 to 20 and reporting only on seeds 101 to 120. Require property-based tests, including determinism and ground-truth consistency. List every ambiguity as a numbered question with a recommended answer.
```

### Spec 3: escalation

```
Using docs/spec.md section 8 and the amendments in docs/build-plan.md, create a small spec named "escalation" for a pure function in src/core: given signals, acknowledgement events, and the current period, return each signal's lifecycle state, level, and overdue flag. Two levels, no animation. Generate requirements first and stop for my review. Require property-based tests: the level never exceeds 1, every signal ends resolved or overdue, the same input gives the same output, and unknown or resolved acknowledgements are ignored.
```

## 5. Other Kiro prompts (amendments, UI, deploy)

- Apply the amendments (do this first, in Kiro chat): "Apply the eight amendments in docs/build-plan.md section 2 to docs/spec.md. Change nothing else. Show me what you changed and stop."
- UI (Kiro chat, vibe mode, after the core and synth specs are done): "Using docs/spec.md section 11 and the steering file, build the Opsroom main screen in src/opsroom: a facility grid, a signal queue ordered by urgency, a detail panel with the consumption chart and control band, a summary of hidden normal series, and a persistent label saying the data is synthetic. Use only the core and synth APIs. Build one panel at a time and stop after each so I can review."
- Deploy: run `npm run build`, then deploy the `dist` folder to Netlify (drag and drop works). Put the live URL in the README and in the Devpost form.

## 6. Tripwire cut list (used only if an exit check fails, in this order)

1. What-if panel (already STRETCH)
2. Escalation animation and any decoration
3. Held-out comparison charts (keep the numbers in the write-up)
4. A second spec's polish
5. Telex ticker

Never cut: the filter, the evaluation numbers, the demo video, the write-up.

## 7. docs/kiro-notes.md template

```
| Date | Kiro feature | What I asked for | What it did | Effect on the project |
| --- | --- | --- | --- | --- |
```

Record every use of specs, steering, hooks, property-based tests, and anything else you actually used. Write only what really happened. The write-up must be true.

## 8. Credit budget

- You have a one-time allotment of 4,000 credits. Redeemed credits expire December 31.
- After each spec, check the balance to learn the burn rate and compare it with the days left.
- Keep a reserve of at least 25% for the last two days (video, write-up, fixes).
- Stay in Supervised mode, and keep prompts specific. Do not ask Kiro to regenerate whole files for small changes.
- Do not spend credits on scaffolding, formatting, or repeated rewrites of the same screen.
- If the balance runs low, finish the core specs first and shrink the interface, never the evaluation or the demo.

## 9. Demo video (under 3 minutes, public on YouTube)

| Time | Content |
| --- | --- |
| 0:00 | The problem: facilities run out of medicines while officers drown in numbers |
| 0:15 | The Opsroom, calm: most things are normal and hidden |
| 0:30 | Inject a fault, watch the signal pulse, show why it is structural and not a blip |
| 1:15 | Evaluation: naive dashboard versus Opsroom on held-out seeds |
| 1:45 | How Kiro was used: steering, specs, hook, property tests |
| 2:30 | Close |

Show it running in the browser. No copyrighted music or third-party trademarks. Say clearly that the data is synthetic.

## 10. Submission checklist (from the official rules)

- Category: Resurrection (select one).
- Public GitHub repo, with an open source license visible in the About section.
- `/.kiro` at the repo root, and not in `.gitignore`.
- Working demo URL, plus testing instructions.
- Text description of the features and functionality.
- Demo video under 3 minutes, public on YouTube.
- Write-up on how Kiro was used. Cover only what you really used: specs, steering, hooks, property-based testing, and how spec-driven work compared with vibe coding. Say which Kiro feature did what.
- Disclose pre-existing work: the Vite template, and configuration files copied from your earlier project, "ghost".
- Cite Cybersyn as inspiration only.
- Check for exclusions and eligibility on the form.

Optional, only after submitting:

- Blog post about Kiro that mentions Kiroween 2026, published during the submission period.
- Social post that starts with #KiroweenHackathon26.

## 11. Definition of done (any task)

- `npm test`, `npm run build`, and `npm run lint` pass.
- No work outside the scope lock.
- No new dependency without approval.
- Core stays pure, with no clock and no randomness outside the seeded generator.
