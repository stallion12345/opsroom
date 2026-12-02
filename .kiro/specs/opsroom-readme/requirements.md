# Requirements Document

## Introduction

This feature replaces the one-line `README.md` with a README that explains what Opsroom is, how to run it, what data it uses, what the evaluation shows, how Kiro was used, and what it was inspired by and built from. Every claim must be supported by the verified facts in the design document.

## Glossary

- **README**: The file `README.md` at the repository root.
- **Opsroom**: The stock-monitoring control room application in this repository.
- **Cyberstride**: The statistical filter and signal logic inside Opsroom.
- **Naive_Dashboard**: The baseline threshold dashboard used for comparison in the evaluation.
- **Evaluation_Results**: The v1 results in `docs/evaluation-results-v1.md` and the v2 results in `docs/evaluation-results.md`.
- **Verified_Facts**: The facts listed in the design document as the sole content source for the README.

## Requirements

### Requirement 1: What it is and how to run it

**User Story:** As a reader, I want to know what Opsroom is and how to run it, so that I can try it myself.

#### Acceptance Criteria

1. THE README SHALL state that all data is synthetic and not clinical advice in the lines near the top of the file.
2. THE README SHALL describe Opsroom, its signals, its escalation and its interface using only the Verified_Facts.
3. THE README SHALL list the commands `npm install`, `npm run dev`, `npm run check` and `npm run evaluate` with a one-line description of each.
4. THE README SHALL describe the synthetic data generator using the facility, commodity, period and fault counts in the Verified_Facts.

### Requirement 2: Honest evaluation

**User Story:** As a reader, I want honest evaluation results, so that I can judge what Opsroom does and does not show.

#### Acceptance Criteria

1. THE README SHALL present the v1 and v2 held-out results as tables with the values given in the Verified_Facts.
2. THE README SHALL include the held-out disclosure sentence verbatim from the Verified_Facts.
3. THE README SHALL state the trade-off of earlier warning at the cost of more signals and a higher false action rate.
4. THE README SHALL omit any claim that Opsroom beats, outperforms or is quieter than the Naive_Dashboard.

### Requirement 3: How Kiro was used

**User Story:** As a hackathon judge, I want to know how Kiro was used, so that I can assess the process.

#### Acceptance Criteria

1. THE README SHALL describe the steering file, the specs, the `PostTaskExec` hook and the property-based tests using only the Verified_Facts.
2. THE README SHALL state that the steering file is outside `.kiro/steering/` and was referred to explicitly in spec prompts.
3. THE README SHALL omit any comparison between vibe coding and specs.

### Requirement 4: Credit and disclosure

**User Story:** As a reader, I want clear credit and disclosure, so that I know where the project comes from.

#### Acceptance Criteria

1. THE README SHALL state that Opsroom is inspired by Stafford Beer's Project Cybersyn, with no further historical claims.
2. THE README SHALL disclose that the project started from the Vite React TypeScript template and that some configuration files were copied from an earlier project called "ghost", without naming specific files.
3. THE README SHALL contain no emoji, no marketing language and no licence claim.
