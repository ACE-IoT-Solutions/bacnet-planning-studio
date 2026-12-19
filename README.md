<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/assets/brand/bacnet-studio-white.svg">
  <img src="src/assets/brand/bacnet-studio.svg" alt="BACnet Studio" width="360">
</picture>

# BACnet Studio by ACE IoT

[![Validation](https://github.com/ACE-IoT-Solutions/bacnet-planning-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/ACE-IoT-Solutions/bacnet-planning-studio/actions/workflows/ci.yml)
[![Deployment](https://github.com/ACE-IoT-Solutions/bacnet-planning-studio/actions/workflows/deploy.yml/badge.svg?branch=deploy)](https://github.com/ACE-IoT-Solutions/bacnet-planning-studio/actions/workflows/deploy.yml)
[![Open BACnet Studio](https://img.shields.io/badge/BACnet_Studio-open_app-C1D301?labelColor=202432&color=C1D301)](https://ace-iot-solutions.github.io/bacnet-planning-studio/)

Plan, diagram, validate, and troubleshoot BACnet networks in your browser. Built for control engineers, network integrators, and building automation specialists.

**[Open BACnet Studio](https://ace-iot-solutions.github.io/bacnet-planning-studio/)** · [Subnet calculator](https://ace-iot-solutions.github.io/bacnet-planning-studio/#calculator/subnet) · [MS/TP simulator](https://ace-iot-solutions.github.io/bacnet-planning-studio/#calculator/mstp)

## What you can do

- **Plan networks.** Design BACnet/IP, BACnet/SC, MS/TP, and ARCNET networks. Size subnets, assign BACnet network numbers, define routing and BBMD relationships, and export design spreadsheets or open the plan in Diagram Builder. Model distinct BACnet/IP networks on a shared IP subnet using separate UDP ports.
- **Build logical and physical diagrams.** Place devices, NICs, switches, routers, firewalls, BBMD peers, and foreign-device registrations. Trace connectivity tests and review address diagnostics. Document locations, ports, cabling, VLANs, and PoE; check MS/TP and ARC156 bus length, loading, termination, and bias. Import ACE BBMD Manager `.state` files or Nmap host-discovery output. Save editable JSON and export SVG, PDF, or XLSX schedules.
- **Explain subnet behavior.** Compare two devices' addresses, masks, broadcast domains, and binary representations. Identify asymmetric masks and broadcast traps, then animate Who-Is and ReadProperty traffic across switches, routers, and BBMDs.
- **Estimate serial-trunk performance.** Simulate MS/TP and Automated Logic ARC156, including token budgets, device roles, router queues, deadlines, and ARC156 reconfigurations. Combine ReadProperty, ReadPropertyMultiple, WriteProperty, and global Who-Is schedules with configurable endpoints, sizes, and timing. Use polling presets and sourced device timings; inspect throughput, latency, queue depth, losses, and discovery replies. Compare any number of offline devices against an all-online baseline using healthy-read freshness, retries, outstanding-request limits, and optional per-requester offline backoff. Follow outcomes in a Sankey diagram with individual external-client and destination views. Autosave configurations, reset to defaults or empty, exchange JSON, and export light or dark PDF reports. See [model details and limits](docs/mstp-simulator.md).
- **Analyze captures, then configure tools.** The **Packet Capture** tab imports MS/TP or Ethernet-side BACnet/IP PCAP/PCAPNG locally using a WebAssembly decoder. Explore observed sources, traffic categories, and destinations in a capture Sankey with service/family/delivery, BVLC envelope, and endpoint grouping. Inspect IPv4/IPv6 BVLC controls, result codes, foreign-device registration and table entries. BACnet traffic is shown by default; other/unclassified records can be included. Generate a diagram inventory or review an MS/TP simulator configuration from the analysis. The simulator retains its separate Sankey for modeled request outcomes. Select a detected trunk network for IP captures, infer devices and repeated workloads, and review observed timings, frame sizes, and assumptions. Heuristic groups keep detailed schedules manageable. Damaged records are skipped where recovery is possible, with explicit warnings for incomplete analysis. Capture files stay in the browser. See [capture import and recovery](docs/mstp-capture-integration.md).
- **Learn and check your knowledge.** Explore the interactive BACnet/networking primer, searchable glossary, and competency quiz with standard and elite question banks, saved answers, and separate mastery progress. The primer covers encapsulation, BBMD forwarding, and discovery versus unicast reachability.

The interface follows the **ACE IoT Visual System**, with System, Light, and Dark appearance, semantic status colors and icons, and theme-aware diagrams and exports. Simulation results are planning estimates; capture observations and inferred assumptions remain distinguishable.

## Run locally

Use Node.js 22.12+ and npm. The app uses Vue 3, TypeScript, Vite, SVG, and vanilla CSS; no application backend is required.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite, normally [localhost:5173](http://localhost:5173). For LAN testing, use `npm run dev -- --host`.

```sh
npm test          # Vitest unit and WASM integration tests
npm run build    # Type-check and build static assets into dist/
npm run preview  # Preview the production build
```

To serve an existing production build with Python instead:

```sh
python3 -m http.server --directory dist --bind 127.0.0.1 8000
```

The capture decoder's WASM asset is checked in. Normal development needs no Rust toolchain or sibling checkout; [decoder rebuild instructions](docs/mstp-capture-integration.md#rebuilding-the-wasm-decoder) cover upstream updates.

## Documentation and contributions

- [Interactive Sankey inspection](docs/sankey-investigation.md)
- [Serial-trunk simulator](docs/mstp-simulator.md) and [device timing sources](docs/device-timing-survey.md)
- [Capture inference, recovery, and batch conversion](docs/mstp-capture-integration.md)
- [Diagram/planner project schema and v1 migration](docs/schema/diagram-project-v2.md)
- [ACE visual-system integration and branding](docs/visual-system-components.md)
- [Contributing quiz questions](docs/contributing-quiz-questions.md) and [question-bank review](docs/reviews/bacnet-competency-question-bank.md)
- [Agent guide](https://ace-iot-solutions.github.io/bacnet-planning-studio/agent-guide.html), [capabilities](public/capabilities.json), and [JSON Schemas](public/schemas/)

Run `npm test`, `npm run quiz:review:check`, and `npm run build` before submitting a contribution. Report bugs and propose improvements through [GitHub issues](https://github.com/ACE-IoT-Solutions/bacnet-planning-studio/issues).

## Deployment

[GitHub Actions](.github/workflows/deploy.yml) tests, builds, and publishes `dist/` to GitHub Pages on pushes to `deploy` or a manual workflow run. In repository **Settings → Pages**, select **GitHub Actions** as the source.

Optional integrations use repository Actions secrets: `GA_MEASUREMENT_ID` enables Google Analytics, and `QUIZ_RESULTS_ENDPOINT` enables quiz-result submission through [Google Apps Script](integrations/google-apps-script/README.md). Both are injected only into canonical CI builds.
