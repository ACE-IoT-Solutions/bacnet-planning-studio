# Serial-trunk throughput simulator (MS/TP and ARC156)

Open **Calculator → MS/TP Throughput**, or link directly to `#calculator/mstp`. The subnet calculator has its own `#calculator/subnet` route; `#calculator` opens the default subnet view. Switching modes updates browser history without resetting either calculator's inputs.

The supervisor preset models an external supervisor entering through one MS/TP router and polling every other configured station once per second. Device count includes routers. Scenario selection replaces the current device and scheduler configuration.

## Browser persistence and reset

The calculator automatically saves trunk settings, devices, schedulers, timing profiles, and the simulation name in `ace-serial-trunk-simulation-v2` local storage. It restores the draft on reload, including empty or temporarily invalid topology while editing. Incomplete numeric edits retain the last serializable draft. If browser storage is blocked or full, a status message directs you to the downloadable configuration.

**Reset configuration** offers the default eight-station supervisor scenario or an empty trunk. Both replace the saved browser draft and retain the device timing library. An empty trunk needs a station before it can simulate; use Add router or the device-count field. Configuration downloads still require a valid topology.

## Device timing library and presets

Open **Device timing library** to inspect or edit vendor/model identity, link support, and per-service timing records. Records distinguish vendor-reported values, observed samples, and planning estimates, with firmware, dates, source, and conditions. Assign a profile in a device row's **Response profile & timing** section. Automatic selection finds the first applicable processing record for each service; selecting an explicit record restricts application to that record. A manual processing override takes precedence. Missing or inapplicable statistics use the displayed trunk default.

The sample minimum, maximum, mean, and median come only from the selected cohort. Packet-timestamp, end-to-end, and protocol-limit records remain reference-only. A WriteProperty figure cannot silently become a ReadProperty delay. The initial survey includes thirteen profiles, two approximate historical vendor-reported read values, a service-specific write value, and three public capture cohorts. See the [survey, sources, and reproducible capture analysis](device-timing-survey.md).

Timing presets offer minimum and maximum modeled link timers, an explicitly labeled arithmetic range midpoint, or mean/median from each assigned profile. The latter choices do not invent statistics where samples are absent. ASHRAE link-timer limits, controller processing latency, and application deadlines are separate concepts.

## ARC156

Choose **ALC ARC156** in the protocol selector. The model uses 156.25 kb/s and one data packet per token visit, including every application response. The source passes its token after the link exchange; responder processing runs while the token continues circulating. The response then shares its responder's finite FIFO queue with local requests and I-Am. Max Master, PFM scanning, and per-device Max Info Frames are MS/TP concepts and do not govern this mode.

ARC156 addresses are 1–255; 0 is broadcast. The ALC network model allows at most 99 controllers across its logical ring. Physical segments still have separate repeater/length/node limits modeled in Diagram Builder. A non-token responder is not supported in ARC156 because it cannot send application replies. Packet sizes use a conservative unsegmented payload limit and estimated framing overhead.

Token rotation statistics come from simulated visits, including outages. Per-device sent-packet rates include request, reply, and I-Am packets; successful initiated-work latency excludes physical reply jobs. Response queue rejections and link timeouts are shown separately. A full response queue drops that response and leaves the origin request waiting for its application deadline. These response losses appear as in-flight expiration in the request-flow chart when that deadline is reached.

Schedule reconfiguration start times and durations, with a three-second starting estimate from the ALC guide. Intervals pause token use at the next safe dispatch boundary; existing frames are not electrically interrupted. Arrivals, processing, queue limits and application deadlines keep running. Overlapping intervals merge for downtime accounting. Membership is fixed: this models bus unavailability/rebuild effects, not the detailed electrical reconfiguration state machine or individual node departure/rejoin. Mean/maximum observed token rotation includes these pauses.

A deterministic unresponsive-recipient setting can make every Nth directed packet attempt fail its buffer enquiry. No application packet is transmitted on that attempt; the link waits its configured short response timeout and passes the token. The application request still has its separate deadline. Application timeout retries and outstanding-request limits are configurable; hardware retries, collisions and vendor-specific recovery algorithms are not simulated. Generic ARCNET link presets are explicitly scaled approximations, not promised ALC timings.

## Independent request schedulers

Add any number of schedulers. Each has an enabled switch, source, destination, service, interval, start offset, run count, and editable APDU sizes. Blank run count repeats through the sample. For directed reads, the interval is **per target**: 20 targets at one second means 20 requests/second. Requests are spaced evenly across that interval; one run visits each target once. Multiple schedulers on one source share its single FIFO queue and token budget.

| Service | Default request APDU | Default response APDU | Behavior |
| --- | ---: | ---: | --- |
| ReadProperty | 16 bytes | 32 bytes | One confirmed request and immediate response |
| ReadPropertyMultiple | 32 bytes | 128 bytes | One confirmed request and immediate response; adjust sizes for the batch |
| Global Who-Is | 2 bytes | 20-byte I-Am | One broadcast per interval; each other token holder queues an I-Am |

These are planning profiles, not exact encodings. APDU sizes include APDU headers. NPDU and MS/TP frame overhead are added separately. Values, object/property identifiers, and batch contents change actual sizes. Frames must fit the modeled unsegmented 501-byte data limit.

An initiated read spends one information frame from its source's Max Info Frames allowance. Its immediate reply bypasses the responder's queue and token allowance. A listening token holder can answer reads and send automatic I-Am messages. Each I-Am waits in that station's own queue, spends its own token allowance, and adds physical traffic. A non-token responder can answer directed reads but cannot originate an unsolicited I-Am; discovery proxies are outside the model. A Who-Is that expires before transmission generates no responses. An already transmitted broadcast can generate responses even after its sender's application deadline.

## Routers and external endpoints

Mark a station as a router or use **Add router**. A router occupies one MAC and participates in the token ring.

- **External source → local destination:** select an ingress router. Scheduled arrivals enter that router's MS/TP queue and use its token budget. Ingress offered/completed counts and queue current, peak, average, rejections, and timeouts are shown for the router. The interval represents arrivals at the router; external transport time before arrival is excluded.
- **Local source → external destination:** select an egress router. The source sends to the router and holds the token while the router forwards externally and returns an immediate reply. Configurable external round-trip delay adds to processing delay. This response bypasses the router's token allowance. Forwarded counts and current, peak, and average forwarding in-flight state are reported separately from its MS/TP waiting queue.

Routed NPDU overhead is an adjustable estimate because address encodings vary. External-to-external schedules are rejected because they would bypass this trunk. External bandwidth, IP transmit queues and per-client IP concurrency are not simulated. The configurable outstanding-request limit is shared by the physical MS/TP source. Schedulers can select Reply Postponed: an 8-byte link-control reply releases the initiator’s token, then the application response shares the recipient’s FIFO queue and consumes its Max Info Frames allowance. Response queue rejection leaves the initiator waiting for its deadline; late replies still consume wire time. Total processing plus external delay must fit the modeled 250 ms immediate-reply limit; postponed routing may take up to 60 seconds. Application expiry does not cancel physical forwarding already underway.

Hover or focus on a Sankey bar/ribbon to inspect it, or click/tap to pin queue,
outcome and contributor details. Search and the connection-data table provide
alternatives to targeting thin ribbons. See [Sankey investigation](sankey-investigation.md).

## Multiple offline devices and healthy-data freshness

Mark **Offline** on any combination of devices in the device table. The comparison
shows the selected N-device failure case against the same configuration with all
devices online. **Set all devices online** clears the selection. Offline stations
do not originate requests, pass the token, answer requests or emit discovery
responses. They remain configured polling destinations. MS/TP requests to them
consume request wire time and the reply-start silence; application timeouts and
retries can continue after the bus resumes other traffic. ARC156 recipients fail
the buffer enquiry, so no application packet is sent to them.

Configure **Retries after an in-flight timeout** (0–10) and **Outstanding confirmed
requests / source** (0–128). Zero outstanding means unlimited; 1 approximates
serialized polling. The limit is shared by a physical source, including all
external clients entering one router. Timeout scope still controls whether each
attempt's deadline includes queue wait or starts after transmission. Retry attempts
rejoin the source FIFO, consume its queue capacity and token budget, and count as
separate offered work. Queued expiry never triggers a retry. Defaults remain zero
retries and unlimited outstanding requests for older configurations.

Each **requesting device** has an **Offline backoff** policy in its device
configuration. **None (worst case)** is the default, including restored older files.
**Fixed cooldown** pauses new confirmed polls to a destination after 1–100
consecutive exhausted retry cycles (default 1), for 1–3,600 seconds (default 30).
Failure history is shared across that requester's schedules for the same destination;
a successful confirmed reply resets it. Queue expiry alone does not trigger backoff.
A final sent attempt whose retry cannot enter a full queue also ends its retry cycle.
The policy responds to failed requests, so a slow healthy device can trigger it too.

Already queued and in-flight work keeps its deadlines. During cooldown, new polls
and additional retries to that destination pause; healthy targets remain scheduled.
Failures completing during an active cooldown do not extend it. Normal scheduled
polling resumes after cooldown (there is no separate discovery or probe schedule).
Skipped scheduled polls and cooldown counts are reported separately. Skipped polls
never enter the queue, so they are excluded from offered/outcome counts and the
Sankey, while configured demand remains unchanged. Counts persist in reports;
policy settings persist in browser drafts and downloaded configurations.
A router's policy applies only to requests it originates, not forwarded external
clients; those clients' backoff is not currently modeled. External destinations
are represented at egress-router granularity. The sample covers at most 60 seconds;
a longer cooldown may not end within it.

The comparison tracks each enabled ReadProperty, ReadPropertyMultiple or legacy
confirmed-read stream to a healthy local destination from a healthy source.
It reports the worst stream's mean, time-weighted 95th-percentile, and maximum
**refresh age**, plus streams never refreshed. Expand individual streams for
successful update counts and time before the first update. Refresh age means time
since a successful read completed, not the physical age of a sensor sample.
The initial cache is unknown: time before the first successful update is reported
separately and excluded from age statistics. The final interval without another
update is included. A never-refreshed stream has no numeric age estimate; always
read that count alongside the age figures. Writes, Who-Is and remote destinations
do not refresh this local-read dataset.

Devices are offline throughout the sample. The remaining ring is modeled after
recovery; initial token-loss detection/recovery and
vendor-specific supervisor algorithms are not simulated. ARC156 reconfiguration
outages remain separate configurable events. Both cases use the same polling
schedule and settings. A comparison shortened by the event budget is flagged;
compare actual sample lengths. Offline selections and retry/concurrency settings
persist in browser drafts and downloaded JSON. PDF reports include the comparison.

## Save, restore, and PDF reports

Name the simulation and choose **Save configuration** to download a versioned `.mstp.json` file (current schema 2; schema 1 imports migrate to MS/TP defaults). It includes all trunk/timing/queue settings, device and router configuration, and every scheduler (including disabled ones). **Restore configuration** validates the file and its topology before replacing the current setup. Invalid or incompatible files leave the current simulation intact. Restore accepts files up to 16 MB. Results are recomputed from the saved inputs; the file does not embed historic simulation results.

**Export PDF** opens the same light/print or dark appearance chooser used by Diagram Builder. The first page captures the on-page request-flow diagram with its current traffic selection and node detail, including its labels, theme colors, ribbon opacity, and full height. This drawing-sized page preserves readability rather than shrinking a tall diagram onto A4. The following A4 pages use the selected theme and include configuration, sampled request/latency statistics, searchable outcome counts, scheduler results, device queues, router forwarding statistics, and model limits. The report freezes the configuration when export starts and paginates long station lists. A PDF is a result snapshot; use the JSON file to resume editing. Estimates may change as future simulator versions improve the model.

## Request-flow diagram

The Sankey-style view runs left to right through **request sources → shared source queues → dispatch/destinations → outcomes**. External arrivals and locally initiated requests merge into the same router queue. Queue-full rejections, queued expiry, and pending queued work branch directly from that queue. Completed, expired-in-flight, and pending-in-flight work continue through the destination stage. Dispatch does not guarantee successful physical delivery: an application timeout cannot interrupt frames already in flight.

Select **Scheduled requests**, **Generated I-Am**, or **All work**. **Destination detail** switches between representative device groups and **Individual active nodes**. Only stations with dispatched traffic appear; idle stations and destinations whose requests all failed in the source queue are omitted. Routers remain individually visible in the representative view. Broadcasts are separate destinations; Who-Is response traffic appears as generated I-Am. Ribbon widths are proportional to work-item counts, and exact counts remain available in the outcome summary and accessible table. The diagram expands vertically to show every node; horizontal scrolling remains available on narrow screens.

**Source detail** independently switches from grouping external arrivals by ingress router to **Individual external sources**. Captured client addresses, or the **External source identity** entered on an externally routed scheduler, identify each source. Multiple services from the same client share a source node; their arrivals still feed the actual router's shared queue. Unidentified external traffic remains grouped by router. Older saved capture imports recover identities from their capture evidence when available. Generated I-Am stays attributed to its sending station. PDF exports preserve both detail selections.

## Metrics and interpretation

Results precede scheduler and device configuration. Scheduled requests and generated I-Am work have separate accounting. Each scheduler shows its own request counts, successful mean latency, and mean queue wait. Device work statistics include generated I-Am.

- Any observed rejection or timeout is an error, with a color, icon, and explicit status. Queue-limit and backlog indicators use warnings. Idle and raw traffic measurements use informational styling.
- Request success is completed / (completed + rejected + timed out). Pending requests are excluded. Mean latency and queue wait include successful requests only; expired requests can make these averages look deceptively low, so their exclusion is flagged. Who-Is latency ends at the last broadcast bit, not discovery completion.
- APDUs/sec counts frames physically transmitted, including late replies and I-Am. It is distinct from successful request throughput. Wire occupancy counts serialized frame bits, token traffic, and amortized maintenance; it excludes silent waits. High occupancy warns at 90%; mean latency near a whole-transaction deadline warns at 80%. These are planning thresholds, not protocol limits.
- Queue depth counts waiting work per station, excluding in-flight work. The whole-transaction deadline includes queue wait. Reply-only deadlines start at the last confirmed request bit. In-flight confirmed requests may retry up to the configured count, rejoining the source FIFO with a new deadline; queued expiry does not retry. Each attempt is counted separately in offered/outcome totals. Application expiry cannot interrupt bytes already being sent.
- The discovery metric counts physically sent I-Am versus expected responses after actual Who-Is transmissions. A late I-Am can be physically sent while also counted as expired work.

The deterministic simulation starts empty and samples at most 60 seconds or 200,000 events. Arrivals use a half-open sample window; completions at its end count. Longer estimate windows project the observed completion rate. Counts and queue depths always describe the displayed sample. Future schedules may offer no work in that sample. The optional unconstrained token-budget reference includes expected discovery fan-out and mixed frame sizes; it is not a successful request capacity guarantee.

The model includes 8N1 serial framing, data-frame overhead, token frames, 40-bit turnaround, and amortized Poll For Master gap scans with Npoll=50. A sole token holder uses a virtual-visit maintenance approximation. Segmentation, retries, CRC faults, lost tokens, proxy discovery, external network contention, and delayed-response state machines remain outside scope.

Protocol background: [BACnet-stack discussion of I-Am token use](https://sourceforge.net/p/bacnet/discussion/402141/thread/df097814/) and [MS/TP subordinate discovery and proxies](https://bacnet.org/wp-content/uploads/sites/4/2022/06/Karg_2010.pdf).

## Packet capture import

Open **Packet Capture** (or **Analyze packet capture** from the simulator) to read an MS/TP or BACnet/IP PCAP/PCAPNG entirely in a browser Web Worker using `ot-pcap-processor` 0.9.0 compiled to WebAssembly. First inspect observed traffic in the capture Sankey, then choose **Configure MS/TP simulator**. Its separate request-outcome Sankey continues to show simulated queues and failures. IP-side captures require a trunk network selection and model only its externally visible traffic; serial settings remain assumptions. Imports default to heuristic workload families by service, source role and traffic direction; expand a family to edit its individual schedules, or select detailed grouping. Review devices, router evidence, intervals, APDU sizes and unsupported frames before replacing the simulation. Mean/median interval and one-off/continuous choices are available. Baud rate and application queue/timeout settings remain reviewable assumptions. Capture evidence is saved with JSON, browser drafts and PDF reports. See [capture inference and build details](mstp-capture-integration.md).
