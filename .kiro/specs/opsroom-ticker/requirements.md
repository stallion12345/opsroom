# Requirements Document

## Introduction

The Opsroom screen gains a telex-style ticker, listed as a stretch item in `docs/opsroom-ui-brief.md`. It sits directly under the Quiet summary and shows the Reports of the current period as terse monospaced lines such as `F07 C2 P042 S0120 C018 R000`. The lines come only from the Reports already held in the simulation's Dataset. The feature adds no simulation logic and no dependencies.

## Glossary

- **Ticker**: The React component in `src/opsroom/Ticker.tsx` that shows the label, the legend and the Ticker_Lines.
- **Ticker_Helper**: The pure function `tickerLines` in `src/opsroom/ticker.ts` that turns a Dataset and a period into Ticker_Lines.
- **Dataset**: The simulation's generated data, with `facilities`, `commodities` and `reports`.
- **Report**: One `ReportEvent` with `facilityId`, `commodityId`, `period`, `stockOnHand`, `consumed` and `received`.
- **Current_Period**: The period currently shown by the simulation.
- **Ticker_Line**: One text line in the format `F<nn> C<n> P<ppp> S<ssss> C<ccc> R<rrr>`.
- **Legend**: A visible line that explains the fields of a Ticker_Line.
- **Reduced_Motion**: The user setting matched by the CSS media query `prefers-reduced-motion: reduce`.

## Requirements

### Requirement 1: Terse report lines

**User Story:** As an operator, I want each Report shown as one terse line, so that I can scan the latest figures at a glance.

#### Acceptance Criteria

1. THE Ticker_Helper SHALL format each Ticker_Line as `F<nn> C<n> P<ppp> S<ssss> C<ccc> R<rrr>`, where nn is the facility number, n is the commodity number, ppp is the period, ssss is stockOnHand, ccc is consumed and rrr is received.
2. THE Ticker_Helper SHALL zero-pad nn to 2 digits, ppp to 3 digits, ssss to 4 digits, ccc to 3 digits and rrr to 3 digits.
3. IF a value has more digits than its pad width, THEN THE Ticker_Helper SHALL write the full number without truncation.
4. THE Ticker_Helper SHALL derive the facility number and the commodity number as the 1-based position of the Report's id in the Dataset's `facilities` and `commodities` lists.
5. THE Ticker SHALL show a Legend that names the fields in Ticker_Line order, including that the second "C" is consumed.

### Requirement 2: Current period only

**User Story:** As an operator, I want the ticker to show only the current period, so that the lines match the rest of the screen.

#### Acceptance Criteria

1. WHEN the Ticker_Helper receives a Dataset and a Current_Period, THE Ticker_Helper SHALL return one Ticker_Line for each Report whose period equals the Current_Period.
2. THE Ticker_Helper SHALL return the Ticker_Lines ordered by facility number, then by commodity number.
3. IF no Report has a period equal to the Current_Period, THEN THE Ticker_Helper SHALL return an empty list.
4. THE Ticker_Helper SHALL leave its input Dataset unchanged.

### Requirement 3: Simulation reports only

**User Story:** As a maintainer, I want the ticker to read only stored Reports, so that it adds no second source of truth.

#### Acceptance Criteria

1. THE Ticker_Helper SHALL read Reports only from the Dataset passed to it.
2. THE Ticker_Helper SHALL return the same output for the same Dataset and period.

### Requirement 4: Label and empty state

**User Story:** As an operator, I want a clear label and an empty-state message, so that I know what the ticker shows.

#### Acceptance Criteria

1. THE Ticker SHALL show a visible text label in the form "Telex: reports for period 042", with the period zero-padded to 3 digits.
2. WHEN the list of Ticker_Lines is empty, THE Ticker SHALL show the message "No reports this period."
3. THE Ticker SHALL render the Ticker_Lines in a monospaced block using the existing CRT theme variables.
4. THE Ticker SHALL render directly after the Quiet summary in `App.tsx`.

### Requirement 5: Calm and accessible motion

**User Story:** As a user with motion sensitivity or a screen reader, I want the ticker to be calm and readable, so that it does not distract or confuse me.

#### Acceptance Criteria

1. WHILE Reduced_Motion is active, THE Ticker SHALL show the Ticker_Lines without animation.
2. WHILE the pointer hovers over the Ticker or keyboard focus is inside the Ticker, THE Ticker SHALL pause its scroll animation.
3. THE Ticker SHALL scroll using CSS animation only, without JavaScript timers.
4. THE Ticker SHALL contain one copy of the Ticker_Lines in the document.
5. THE Ticker SHALL render without an `aria-live` attribute.
6. THE Ticker SHALL present text at a contrast ratio of at least 4.5:1 and SHALL convey meaning through text, not colour alone.
