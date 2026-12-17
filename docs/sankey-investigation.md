# Investigating Sankey flows

Capture Analysis and the MS/TP simulator share an interaction pattern, with
separate meanings and data sources. Inspection never changes the simulation or
the configuration inferred from a capture.

## Start with the overview, then inspect

- Hover a bar, label or ribbon for a quick summary. Keyboard focus shows the same
  information. Full names remain readable even when the chart label is shortened.
- Click/tap or press Enter/Space to pin an inspector. A second selection replaces
  that pin. Pinning holds the context steady; hover previews pause until unpinned.
- Related direct connections remain prominent while unrelated ribbons and bars
  fade. Labels stay readable. Highlighting does not trace an invented transaction
  through an aggregated category or queue.
- On wide screens, the inspector sits alongside the chart and remains visible
  while scrolling a tall diagram. On narrow screens it becomes a scrollable
  bottom sheet, without blocking the rest of the page. Close or Escape clears it.
- Search visible nodes/connections by their full names. Results pin the same
  inspector; they do not filter the chart or change percentage denominators.
  Up to 12 results are shown. To expose endpoints hidden inside “Other”, increase
  source/destination or endpoint detail first.
- Use **View connection data → Inspect** when ribbons are too narrow to target.
  Wider invisible hit areas also help mouse/touch selection. The chart has one
  roving Tab stop, with arrows/Home/End to browse, rather than hundreds of stops.

Changing chart data, filters or granularity clears inspection so a prior selection
cannot silently acquire a different meaning. Switching tools clears it too.
Closing the inspector returns focus to the selected graphic when appropriate.
Escape inside an open dialog dismisses that dialog rather than changing inspection
behind it.

## Capture Analysis: observed records

Details include captured-record count, share of the filtered plot, timestamp
coverage and timestamped records per second over the decoded capture time span.
Pinned details show first/last observations relative to the first decoded
timestamp and the largest contributing source/category/destination tuples.
A ribbon also reports its share of the source and destination nodes.

Rates are not scheduler frequencies. Missing/undecoded records may have no timing
or address attribution, and timestamp-derived rates are omitted when unavailable.
A record tuple does not pair a request with a reply or prove delivery success.
“Other” is a display aggregate, not a physical device. Inspection uses exact row
membership, including grouped endpoints; contributor counts are not guessed from
labels or downstream connectivity.

## Simulator: modeled attempts and outcomes

Details include attempts, share of the selected offered work, sample rate,
contributing scheduler/source/destination streams and relevant policy. Successful
latency is labeled as success-only; failed and pending branches have no
successful-completion latency attached to them.

Queue inspectors show current and mean physical waiting work, the largest station
queue peak, and the per-station queue limit. These physical queue figures include
all work, even when the diagram displays scheduled requests or generated I-Am
only. External clients continue to share their router's physical queue.

Failure branches explain the distinction between queue-full rejection, expiry
before dispatch and expiry after dispatch. Pending work is unfinished at the
sample boundary, not automatically a failure. Configured offline destinations in
the contributing cohort are identified without attributing every queue failure
to them. Retry attempts remain separate offered work items.

Each flow edge retains counted contributions to its actual target statistics.
This makes the inspector's contributor totals match the selected ribbon and
keeps source, queue, destination and outcome percentages meaningful. Outcome
stream labels distinguish completed, expired and pending ribbons between the
same two nodes in both the graphic's accessible name and the data table.

## Appearance and exports

The capture renderer extends the local ACE Sankey snapshot with interaction;
`lib/sankey.ts` retains the upstream layout. The simulator retains its specialized
geometry, failure corridors, theme palette and outcome semantics. Both use
`SankeyMark`, `useSankeyInspection` and `SankeyInspector` for consistent behavior.

Inspection is transient. Simulator PDF capture strips hit areas and inspection
attributes before resolving theme styles, so a report contains the complete
undimmed chart. Chart scope/granularity remain part of the export; hover, keyboard
focus, search and pinned details are not included in its diagram image.
