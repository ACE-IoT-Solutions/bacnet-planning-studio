# MS/TP packet capture import

**Packet Capture** (`#capture`) reads a BACnet MS/TP or Ethernet-side BACnet/IP
PCAP/PCAPNG in a Web Worker. Packet data stays in the browser. The user reviews
observed traffic before generating a tool configuration. The simulator shortcut
**Analyze packet capture** opens this tab. Reset,
autosave, JSON save/restore and PDF reports retain their usual behavior.

Both capture perspectives use the public link-observation API from **ot-pcap-processor
0.9.0**, including CRC validation, NPDU/APDU classification and property-reference
decoding. It accepts up to 64 MiB / 500,000 packets, and selects one observed bus
at a time. PCAPNG sections/interfaces remain separate. Unsupported link types,
invalid frames, timestamp-less frames and unsupported requests are reported.
BVLC control messages are included as BACnet traffic by default: Result,
BDT reads/writes, FDT reads, foreign-device registration/deletion and IPv6 address
resolution. Unknown functions keep their numeric code; malformed BVLC and NPDU
records retain their captured endpoints and error details. **Include BVLC control
messages** hides control records without hiding the envelopes of application
packets. **BVLC function / IP envelope** groups every IP packet by its IPv4/IPv6
function without counting it twice. Error, Reject, Abort, SimpleAck, ComplexAck,
SegmentAck and named network messages remain distinguishable in relevant views.

Pin a plot element for observed result codes, registration TTLs, table entries,
forwarded origins and IPv6 VMACs. Protocol facts have overlapping record counts;
large tables and value sets are bounded with explicit omission notices. Negative
BVLC Results are highlighted as captured control-operation failures, not packet
loss or application delivery failures. Successful and negative results retain
separate ribbon counts. Table contents do not automatically configure BDTs or
create device inventory entries. BVLC controls never become simulator workloads.
IPv6 traffic is analyzed, but the diagram inventory remains IPv4 and inferred
MS/TP destinations still require one-byte serial MAC evidence.

Service categories use the readable names supplied by the processor for both
MS/TP and BACnet/IP observations, including COV notifications and file services.
The adapter retains service names alongside numeric choices; unknown services
keep numeric labels. Older decoded records without names retain their fallback
labels. Request/reply direction remains distinct in the service view.

Damaged or snapshot-truncated packets are skipped at trustworthy record
boundaries. A truncated final record preserves preceding usable traffic.
The preview reports the upstream flagged/skipped-record total and reason breakdown.
Malformed observations with trustworthy boundaries may remain visible in analysis.
Recovery diagnostics can overlap the invalid/unsupported packet counts.
They remain in capture-baseline warnings in browser drafts, saved JSON and PDF
reports. If a corrupt length prevents finding the next record boundary,
processing stops with the preceding results and an explicit warning that the
remaining packet count is unknown. Devices, workload rates and response pairing
can therefore be incomplete. Invalid file headers, invalid section/interface
metadata, real input I/O errors and callback errors still fail the import.
The IP metadata pass follows the same trustworthy boundaries and enriches only
observations accepted by the processor. No arbitrary byte scanning is used to
guess where a record starts. Skipped records break token-visit, PFM-wrap and
pending-exchange tracking, so missing traffic cannot imply a complete token
visit, a confirmed Max Master wrap or a retry relationship across the gap.

## Analysis first, tool configuration second

1. Choose a PCAP/PCAPNG in **Packet Capture**. Processing stays in a Web Worker;
   one in-memory decoded session is reused while switching tabs. Raw files and
   decoded records are not persisted in local storage.
2. Inspect the observed **source → category → destination** Sankey. Categories
   include MS/TP token/maintenance frames, BACnet requests, replies, discovery,
   network messages and protocol errors. Counts represent capture records, not
   simulated work items or correlated request outcomes. Switch between wire and
   BACnet logical endpoints, choose an interface, and adjust endpoint grouping.
   Smaller endpoints stay counted in “Other” groups. Entire capture includes an
   unattributed bucket for records the adapter did not decode or excluded;
   interface views omit that bucket because its interface attribution is unknown.
   By default, only decoded BACnet/MS/TP traffic appears. Enable **Show non-BACnet /
   unclassified records** to include the bucket; it may contain damaged BACnet as
   well as other protocols, so it is not a definitive non-BACnet classifier.
   **Include MS/TP control frames** can be cleared to focus on application traffic.
   Categorize by service plus request/reply, traffic family (property reads,
   writes, discovery, COV, time synchronization), message type or delivery
   (local/routed, unicast/broadcast). Group endpoints individually, combine UDP
   ports by host, or use BACnet network numbers / explicitly labeled IPv4 /24
   address buckets. Address buckets do not establish actual subnet masks.
   These controls affect the plot, not configuration inference. Other protocols
   and raw BACnet/Ethernet are not classified in this view.
3. **Configure MS/TP simulator** reviews the existing inference settings, including
   trunk/router selection for IP captures, before the explicit replacement action.
   It uses the decoded session without reading or processing the file again.
   The simulator's separate Sankey remains **Simulated request outcomes**: queues,
   successful completions, losses and pending work from modeled workloads.
4. **Replace diagram from capture** creates an observed address inventory for the
   current analysis scope and confirms replacement of a saved diagram. MS/TP
   devices become serial-network nodes; unanswered PFM probes do not create nodes.
   IPv4 hosts use an editable, explicitly assumed grouping prefix (default /24).
   Network masks, UDP network membership, VLANs, BDTs, switches, cabling and serial
   wiring are not established by capture traffic. Routed serial networks seen
   from IP are not labeled MS/TP without a verified link type. Non-IPv4 addresses
   are omitted from diagram generation with a note; raw analysis still displays
   their decoded endpoints. Diagram inventories are limited to 2,000 devices.
   **Download diagram JSON** preserves the inventory without replacing a project.

Canceling processing or clearing analysis leaves existing tool configurations
intact. Imports are bounded at 64 MiB / 500,000 records. Replacing either tool is an
explicit action after review; merely analyzing a capture does not change it.

See [Sankey investigation](sankey-investigation.md) for hover, pinned details,
keyboard/touch interaction and the distinction between observed traffic and
simulated outcomes.

## IP-side router captures

When only BACnet/IP traffic is available, the importer switches to **Router IP
interface** perspective. Select the **Trunk BACnet network** before a preview can
be applied. Choices come from routed NPDU source/destination network numbers and
I-Am-Router-To-Network announcements. A network number does not prove a link is
MS/TP: choose the serial trunk you intend to model. Networks with only six-byte
IP station addresses cannot be imported as serial stations.

Each candidate lists its observed one-byte station MACs. If several router IP
interfaces serve the selected network, choose one; a sole associated router is
preselected. A network number may also be entered manually when it is known but
not advertised in the capture. Router endpoints use IP:UDP-port notation. An
unused **assumed router MS/TP MAC** is suggested and remains editable.

- Incoming requests for the selected DNET enter the assumed router's queue and
  target the selected network's observed stations.
- Requests originating from that SNET leave through the selected router, with
  replies matched by reversed endpoints/invoke/service. Requests for other
  networks or router interfaces are excluded.
- Globally routed discovery can be included under an explicit forwarding
  assumption or excluded. Local-only IP broadcasts never become trunk traffic.
  I-Am identities and Who-Is ranges inform discovery responders; standalone
  I-Am announcements are not replayed as separate scheduled loads.
- Forwarded BVLL records retain the original sender, so a forwarding BBMD is not
  silently identified as the originating router. PCAPNG sections/interfaces and
  timestamp resolutions remain separate and correct.

This is an **external-load model**, not a reconstructed serial capture. The IP
view cannot observe local trunk-to-trunk requests, invisible devices, token
rotation, PFM scans, Max Master, Max Info Frames, the router's serial MAC, baud
rate or Reply Postponed timing. Stations below MAC 128 are assumed token holders,
reply mode starts as immediate, and timing/queue settings remain reviewable.
APDU lengths are observed; serial NPDU overhead is estimated because routing
rewrites addressing. IP reply latency is retained as reference evidence and does
not become device processing time. The selected network, router and assumptions
are retained in JSON/browser drafts and PDF capture-baseline evidence.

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

External client identities are retained on each detailed schedule, including
when schedules share a heuristic group. In the flow diagram, choose **Source
detail → Individual external sources** to show those clients separately feeding
their ingress router's shared queue. Identities persist in JSON/browser drafts;
older saved imports recover them from capture evidence when available. Unknown
clients remain grouped by router. Source detail does not alter simulation queues,
traffic totals, or the independent destination-detail selection.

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

The exact 0.9.0 release archive is retained in `tools/capture-wasm/vendor/`, with
SHA-256 checked before extraction. `scripts/build-capture-decoder.mjs` extracts the
complete release into an ignored build directory. The adapter uses the unmodified
upstream manifest with `default-features = false`, disabling optional native CLI
and filesystem dependencies. No patched manifest or sibling checkout is needed.
`tools/capture-wasm/src/lib.rs` adapts public observations to the calculator's
internal types; there is no separate CRC or BACnet parser in JavaScript. The IP
size pass uses the same pinned codecs for NPDU payload metadata, retains upstream
control/unknown/malformed observations, and handles IPv4 and IPv6 envelopes.
`src/lib/capture-decoder/provenance.json` records release, source commit and archive
checksum. The release license accompanies the source archive and browser asset.

A batch helper uses the same WASM and inference code:

```sh
npm run capture:import -- capture.pcapng --out trunk.mstp.json --baud 38400
```

Optional flags: `--interface 0`, `--median`, `--repeated-only`, `--finite`, `--detailed`.
For an IP-side capture, specify the selected network and, when ambiguous, router:

```sh
npm run capture:import -- router.pcapng --out trunk-15.mstp.json --ip-network 15 --router 192.0.2.1:47808 --router-mac 0
```

Omitting `--ip-network` on an IP-only capture lists detected choices and stops.
`--no-global` excludes assumed globally routed discovery.
It refuses to overwrite an existing output. Captured metadata/reference evidence
is retained in saved configurations; changing the simulation does not change that
baseline. The JSON baseline is allowlisted and size-validated on restore.
