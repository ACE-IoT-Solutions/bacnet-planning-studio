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

The Sankey is a product-specific visualization, not a component prescribed by ACE. Its ribbon fills are defined in `app-theme.css` as blends of canonical slate, lime, danger, and warning roles with the panel surface. Neutral ribbons use slate; completions use a lime accent; failure ribbons and pending work use soft fills with semantic outlines, while failure endpoint bars use the solid danger token. Labels retain the standard text color. This avoids using dark text-oriented status colors as large tinted areas. Canonical token values remain unchanged. Product fill variables are recalculated in nested theme scopes so PDF appearance can differ from the page theme. PDF capture preserves the resolved fills and outlines.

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
