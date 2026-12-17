# Visual-system integration and audit

This application keeps local snapshots so standalone builds and GitHub Pages do not require a sibling checkout or a private package registry.

## Current baseline

Reviewed `../ace-visual-system` at revision `1cdd96290e212e526cefd8d351160569f826c9aa` on 2026-12-13. Changes since the previous numeric-input baseline include optional light mode, semantic control/status/foreground tokens, theme-aware icon handling that preserves identity colors, and outlined logo wordmarks.

- `src/styles/ace-tokens.css` snapshots the canonical `:root`, dark, and light token blocks from `src/styles/system.css`. Keep these values aligned with the source; product extensions belong in `src/styles/app-theme.css`.
- `src/components/AceNumberInput.vue` is a byte-identical snapshot of the canonical component at the reviewed revision. This refresh adopts `--ace-control-bg`, `--ace-control-border`, and `--ace-focus-border`; its behavior and 44px step buttons are unchanged.
- `PrimerNumberField.vue` supplies associated labels, named step buttons, and required-number behavior. Empty edits stay editable while focused; the model retains the last valid number and restores it on leaving an empty field.
- The local text-field, checkbox, toggle, and button adapters use the shared semantic surface, focus, border, foreground, and state contracts while retaining their existing application APIs and layouts.

## Appearance contract

The header offers **System**, **Light**, and **Dark**. Dark remains the application default; a choice is saved in `ace-bacnet-theme`. The inline bootstrap resolves the choice before CSS paints. System follows live OS changes; explicit choices override them. Switching still works in memory when preference storage is unavailable.

Set `data-ace-theme="light"` or `"dark"` on `<html>`, including for teleported/native dialogs. `data-ace-theme-preference` records the user's selected mode. The page's browser theme-color metadata follows the resolved theme.

Both themes keep fixed brand swatches and lime filled primary actions. Accent text uses `--ace-primary-text`; filled primary actions use `--ace-on-primary`. Shared success, warning, danger, input, focus, hover, and overlay tokens adapt to the viewing surface. The legacy `--primary` alias represents **accent text**; use `--ace-primary` explicitly for a lime fill.

Header and footer logos use the supplied light/dark-background SVG assets. Do not apply CSS inversion or palette-wide icon recoloring. The app's inline network symbols inherit semantic colors; none of these monochrome symbols depends on the pale functional icon exceptions in the shared asset library. Product/identity colors and user-selected network colors retain their meaning.

## MS/TP request-flow appearance

The simulator Sankey keeps its product-specific geometry and export behavior. The capture-analysis Sankey now uses the canonical ACE component; see the capture-workflow audit below. Its ribbon fills are defined in `app-theme.css` as blends of canonical slate, lime, danger, and warning roles with the panel surface. Neutral ribbons use slate; completions use a lime accent; failure ribbons and pending work use soft fills with semantic outlines, while failure endpoint bars use the solid danger token. Labels retain the standard text color. This avoids using dark text-oriented status colors as large tinted areas. Canonical token values remain unchanged. Product fill variables are recalculated in nested theme scopes so PDF appearance can differ from the page theme. PDF capture preserves the resolved fills and outlines.

## Audit findings and changes

| Area | Finding / resolution |
| --- | --- |
| Token snapshot | The old dark-only copy lacked current semantic roles. Added the canonical dual-theme snapshot and theme-aware application aliases. |
| Numeric component | Three CSS declarations lagged the shared component. Refreshed the exact snapshot. |
| Controls | Replaced hard-coded dark fields and pale dark-mode status text with semantic tokens; retained existing interaction contracts. |
| Primary/secondary actions | Separated lime fills from readable accent text; secondary actions now use the shared light-mode blue. |
| Main pages | Updated page/card/inset surfaces and text across planner, subnet/MS/TP calculators, primer, quiz, glossary, and diagram previews. |
| SVG previews | Converted live neutral surfaces, labels, connection colors, and relationship states to theme-aware roles. Preserved literal marker attributes for self-contained exports; browser-only CSS adapts preview markers. |
| Logos | Reused the supplied light-background logo; no new artwork or filters. |
| Dialogs | Root theme inheritance and canonical control/overlay roles cover dialogs and popovers. |
| Exports and share artwork | Standalone SVG/PDF/XLSX styles and quiz share images have independent palettes and do not acquire a runtime CSS dependency. Existing export theme choices remain separate from app appearance. |

### Remaining adoption work

This was an appearance and recent-change audit, not a full component rewrite. New MS/TP scheduler quantities use the canonical `AceNumberInput`, including nullable run counts. Several planner and existing MS/TP trunk/per-device **quantity** fields still use native numeric inputs; migrate these to `AceNumberInput` in a separate interaction/layout pass, allowing room for the canonical 44px step buttons. MAC addresses and other numeric identifiers are not quantity/setpoint controls and may retain direct-entry inputs.

Standalone export typography still uses its existing fallback font stack. Changing export layout/font metrics and fully auditing user-supplied network colors need separate validation. A sample-page contrast check is not a complete accessibility certification.

## Verification

Theme tests cover the saved preference, pre-paint bootstrap, dark default, live OS changes, explicit overrides, storage failures, cross-tab updates, and listener cleanup. Browser checks cover all six tabs, the two calculator modes, theme-aware logos, system switching, and mobile rendering. All 207 app tests and the production build pass. Automated color-contrast checks found no violations on the sampled default views of all six tabs in either theme after correcting a primer packet label. These checks exclude many interactive states and user-supplied palettes. A browser export check confirmed the downloaded SVG remains self-contained, and the PDF dialog inherits light surfaces/text. The shared visual-system test suite was also run successfully (36 tests).

## Metric error indicators

MS/TP error statuses reuse the canonical `AceBadge` danger component from `../ace-visual-system/src/components/AceBadge.vue` (copied unchanged into `src/components/AceBadge.vue`). Its soft fill, border and text use semantic danger tokens in both themes. A boxed X is a product-specific decorative glyph, not an upstream icon-library asset. Explicit status text carries the meaning; the badge is noninteractive. This replaces the bare X that could read as multiplication beneath a metric.

## Capture-workflow audit (2026-12-17)

Reviewed `../ace-visual-system` at `9f24ccbae7ff0dcdab4ef34d4cf77e78c2f5621a`.
The upstream catalog now includes a reusable Sankey (introduced in `52912e1`),
confirmation patterns and CDL presentation components. CDL-specific components
are outside this application's capture workflow. The existing token snapshot and
numeric input remain applicable; no brand swatches were changed.

| Area | Finding / resolution |
| --- | --- |
| File selection | Capture and BBMD state import exposed browser-default file buttons. `AppFilePicker` now combines the existing ACE button adapter with a hidden native input, associated format/size guidance, a live filename and same-file reselection. The source catalog has no dedicated file-picker primitive; this is an application adapter, not an upstream component snapshot. |
| Quantity controls | New retry and outstanding-request quantities now use `AppNumberField`, delegating to canonical `AceNumberInput` with named step controls and required-value handling. MACs, BACnet network numbers and CIDR prefixes remain direct-entry identifiers. Previously documented legacy quantity migrations remain separate work. |
| Selection filters | Offline-device availability uses the ACE toggle beside behavior/timing configuration; capture filters use the ACE checkbox adapter. Labels and help text have separate accessible associations; focus rings follow shared tokens. |
| Capture diagram | `lib/sankey.ts` is an unchanged upstream layout snapshot. `AceSankey.vue` retains the canonical appearance with local interactive inspection extensions described in [Sankey investigation](sankey-investigation.md). Raw packet counts use neutral/informational styling, captured protocol errors use danger, destination summaries are disabled because destinations are not outcomes, and the built-in connection-data table is available. |
| Simulator diagram | Retains its independent request-outcome model and PDF capture. Scroll regions now show a semantic keyboard-focus outline. No raw-packet categorization is applied to simulated queues or outcomes. |
| Replacement confirmation | Capture-to-diagram replacement uses an ACE-styled native dialog, danger action and Cancel-first focus. Native dialog behavior supplies focus trapping, Escape dismissal and root-theme inheritance. It no longer uses the browser's unthemed `window.confirm` prompt. |
| Status feedback | Capture recovery uses the canonical warning badge plus its diagnostic text; errors retain semantic danger text and alert roles. |
| Integration CSS | Application header/footer rules now target only the top-level app header/footer, preventing them from altering canonical component headers and footers. |

Capture grouping/filter choices change the analysis view only. They do not remove
underlying observations used to configure other tools. Native OS file chooser
windows remain browser/OS UI; the in-page picker follows the ACE control pattern.

Verification for this pass: 305 tests and the production build pass. Browser
checks cover keyboard file selection, filename display, disabled states, light
and dark capture views, native-dialog Cancel/Escape behavior, simulator handoff,
and mobile overflow. Axe WCAG A/AA checks found no violations on the sampled
empty/loaded capture views in either theme or the light-theme replacement dialog
(after theme transitions settled). These are scoped checks, not an application-wide
accessibility certification. A mixed BACnet/IP + ARP fixture verifies that the
plot hides the ARP record by default and restores it in the unattributed bucket
only when requested.

## Sankey investigation pass

Both renderers now use shared interaction marks, inspection state and a themed
details panel. The ACE capture renderer is a local extension of the reviewed
component rather than a byte-identical snapshot; the upstream layout is unchanged.
See [Sankey investigation](sankey-investigation.md) for the behavior and evidence
semantics. Highlights leave labels readable, keyboard navigation uses a roving
Tab stop, and mobile details are teleported to the body to remain in the viewport
even inside animated/transformed tab panels.

Verification: 308 tests and the build pass. Browser checks cover hover, exact
contributors, pin/close and focus restoration, search, arrow/Enter/Escape keys,
filter invalidation, simulator failure explanations, touch-sheet bounds and tool
navigation. Scoped Axe checks found no violations on the inspected capture and
simulator views. Extracted PDF diagram images before and after pinning have
identical SHA-256 hashes, confirming that selection does not dim the report.
