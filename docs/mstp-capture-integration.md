# MS/TP packet capture import

**Import packet capture** in Calculator → MS/TP reads a native BACnet MS/TP
PCAP/PCAPNG in a Web Worker. Packet data stays in the browser. The user reviews
an inferred configuration before replacing the current simulation. Reset,
autosave, JSON save/restore and PDF reports retain their usual behavior.

The importer uses the public link-observation API from **ot-pcap-processor
0.4.0**, including CRC validation, NPDU/APDU classification and property-reference
decoding. It accepts up to 64 MiB / 500,000 packets, and selects one observed bus
at a time. PCAPNG sections/interfaces remain separate. Unsupported link types,
invalid frames, timestamp-less frames and unsupported requests are reported.

## Default workload grouping

Imports default to **Aggressive heuristics**, grouping by BACnet service, source
family (trunk devices, local routers, or externally routed sources), and traffic
direction. Properties, MACs, remote addresses, frame sizes and Who-Is ranges do
not create extra top-level workload cards. For the supplied capture this produces
**5 workload groups containing 282 detailed schedules**.

Grouping organizes the controls; it does not average away traffic. Every detailed
schedule keeps its rate, start time, finite/one-off behavior, source queue,
destination, APDU/NPDU sizes, reply mode and Who-Is responder list. Source queues
remain independent, even when several sources appear in one group. Disabling a
group disables its members. Expand a group to edit individual schedules or choose
**Ungroup into individual schedules**. Existing imports can use **Group captured
schedules by heuristic** under their capture baseline. Group membership persists
in saved JSON/browser drafts and PDF reports use group summaries.

Choose **Detailed property groups** during import, or pass `--detailed` to the
batch helper, to create the original per-property controls instead. One-off
inclusion and mean/median interval choices remain independent of grouping.

## What is inferred

- Physical station MACs, token participation and routed-traffic evidence.
  Unanswered Poll For Master destinations do not create devices.
- I-Am identities when announced locally. A routed I-Am identifies a remote
  device, not the router carrying it. Unknown models/processing timings remain
  unknown rather than receiving a guessed vendor profile.
- Repeated ReadProperty, ReadPropertyMultiple, WriteProperty and global Who-Is
  workloads, grouped by physical/logical endpoints, service, property references
  and request encoding sizes. An RPM batch remains one message; changing write
  values do not change a property-reference signature.
- Mean/median/minimum/maximum inter-request intervals and captured reply latency.
  Mean or median drives the generated period. Continuous workloads use first
  observed arrival modulo period as their phase; finite workloads retain their
  captured first offset. One-offs may be included as one-run schedules or excluded.
- Request APDU sizes and mean matched response sizes rounded up to whole bytes.
  Missing response sizes use labeled service defaults. Routed NPDU overhead is
  retained independently of APDU length.
- Reply Postponed exchanges use the recipient's token queue/frame allowance.
  A mixed immediate/postponed workload conservatively uses postponed mode.
- Global Who-Is instance bounds filter identities announced anywhere in the
  capture. Explicit responder MAC lists can include multiple remote identities
  through one router. Unannounced identities are not assumed to answer; discovery
  fan-out can therefore be incomplete. Responder lists are editable in schedulers.
- Observed information frames per token visit establish a **lower bound** for
  Max Info Frames. Immediate responses are excluded from this allowance.
- PFM scan targets establish a Max Master lower bound. A scanner observed polling
  127 followed by 0 supports 127 for that scanner. The common simulator setting
  defaults to 127; it is not claimed to describe every node's setting.

Responses are paired by reversed physical and compatible logical endpoints,
invoke ID and service. Ambiguous replies remain unmatched. Repeated outstanding
requests with the same invoke/service/reference signature are candidate retries,
reported separately from original workload arrivals. A completed transaction
permits legitimate reuse of an invoke ID. Segmented APDUs, extended MS/TP data
frames, unsupported services and unsupported remote-to-remote transit are excluded
from workload generation, with counts. The decoder itself understands extended
frames, but their different wire framing is outside this simulator's model.

## Limits of a passive capture

Captured frequency describes **transmitted traffic**, not offered application
load before queueing. Generated periodic workloads are a planning approximation,
not packet replay or reconstructed application code. Missing/error replies and
retries are reported as evidence rather than replayed faults.

Baud rate, processing delay, application queues/deadlines and external transport
remain reviewable assumptions. Captured response latency includes token and wire
wait and must not silently become device processing time. Postponed readiness
uses the configured processing/external-delay assumptions. The simulator samples
at most 60 seconds; longer windows project that sample's completion rate, so
finite schedules starting after the sample do not contribute to that projection.

The user-provided sample contains 22,905 valid frames over 172.503 seconds, 42
stations and 282 detailed schedules in 5 heuristic groups: 2,870 ReadProperty, 860 ReadPropertyMultiple,
88 WriteProperty and 318 global Who-Is requests, plus 2,838 Reply Postponed frames.
MAC 59 shows a 127-to-0 PFM wrap. MAC 0 carries routed traffic and at least 60
information frames in a token visit. These are observations, not all device limits.
Raw captures are ignored by Git and are never embedded in the application bundle.

## Rebuilding the WASM decoder

Ordinary `npm test` / `npm run build` use the checked-in WASM asset; Rust and a
sibling checkout are not required. Rebuilding requires Rust ≥1.96.1, the
`wasm32-unknown-unknown` target and `wasm-pack`:

```sh
npm run capture:build
cargo test --locked --manifest-path tools/capture-wasm/Cargo.toml
```

The exact 0.4.0 release archive is retained in `tools/capture-wasm/vendor/`, with
SHA-256 checked before extraction. `scripts/build-capture-decoder.mjs` extracts only
library sources/license to an ignored build directory. Since the release manifest
also couples native CLI/networking dependencies to the library, the script uses
a portable build-only dependency manifest. **Upstream Rust source is unchanged.**
`tools/capture-wasm/src/lib.rs` adapts public observations to the calculator's
internal types; there is no separate CRC or BACnet parser in JavaScript.
`src/lib/capture-decoder/provenance.json` records release, source commit and archive
checksum. The release license accompanies the source archive and browser asset.
Replace this manifest adaptation with a regular registry dependency when upstream
provides a portable library feature.

A batch helper uses the same WASM and inference code:

```sh
npm run capture:import -- capture.pcapng --out trunk.mstp.json --baud 38400
```

Optional flags: `--interface 0`, `--median`, `--repeated-only`, `--finite`, `--detailed`.
It refuses to overwrite an existing output. Captured metadata/reference evidence
is retained in saved configurations; changing the simulation does not change that
baseline. The JSON baseline is allowlisted and size-validated on restore.
