# MS/TP throughput simulator

Open **Calculator → MS/TP Throughput**, or link directly to `#calculator/mstp`. The subnet calculator has its own `#calculator/subnet` route; `#calculator` opens the default subnet view. Switching modes updates browser history without resetting either calculator's inputs.

The supervisor preset models an external supervisor entering through one MS/TP router and polling every other configured station once per second. Device count includes routers. Scenario selection replaces the current device and scheduler configuration.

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

Routed NPDU overhead is an adjustable estimate because address encodings vary. External-to-external schedules are rejected because they would bypass this trunk. External bandwidth, IP transmit queues, concurrency limits, and Reply Postponed are not simulated. Total processing plus external delay must fit the modeled 250 ms immediate-reply limit. Application expiry does not cancel physical forwarding already underway.

## Save, restore, and PDF reports

Name the simulation and choose **Save configuration** to download a versioned `.mstp.json` file. It includes all trunk/timing/queue settings, device and router configuration, and every scheduler (including disabled ones). **Restore configuration** validates the file and its topology before replacing the current setup. Invalid or incompatible files leave the current simulation intact. Restore accepts files up to 2 MB. Results are recomputed from the saved inputs; the file does not embed historic simulation results.

**Export PDF** opens the same light/print or dark appearance chooser used by Diagram Builder. The first page captures the on-page request-flow diagram with its current traffic selection and node detail, including its labels, theme colors, ribbon opacity, and full height. This drawing-sized page preserves readability rather than shrinking a tall diagram onto A4. The following A4 pages use the selected theme and include configuration, sampled request/latency statistics, searchable outcome counts, scheduler results, device queues, router forwarding statistics, and model limits. The report freezes the configuration when export starts and paginates long station lists. A PDF is a result snapshot; use the JSON file to resume editing. Estimates may change as future simulator versions improve the model.

## Request-flow diagram

The Sankey-style view runs left to right through **request sources → shared source queues → dispatch/destinations → outcomes**. External arrivals and locally initiated requests merge into the same router queue. Queue-full rejections, queued expiry, and pending queued work branch directly from that queue. Completed, expired-in-flight, and pending-in-flight work continue through the destination stage. Dispatch does not guarantee successful physical delivery: an application timeout cannot interrupt frames already in flight.

Select **Scheduled requests**, **Generated I-Am**, or **All work**. The detail selector switches between representative device groups and every configured destination station, including idle stations. Routers remain individually visible in the representative view. Broadcasts are separate destinations; Who-Is response traffic appears as generated I-Am. Ribbon widths are proportional to work-item counts, and exact counts remain available in the outcome summary and accessible table. The diagram expands vertically to show every node; horizontal scrolling remains available on narrow screens.

## Metrics and interpretation

Results precede scheduler and device configuration. Scheduled requests and generated I-Am work have separate accounting. Each scheduler shows its own request counts, successful mean latency, and mean queue wait. Device work statistics include generated I-Am.

- Any observed rejection or timeout is an error, with a color, icon, and explicit status. Queue-limit and backlog indicators use warnings. Idle and raw traffic measurements use informational styling.
- Request success is completed / (completed + rejected + timed out). Pending requests are excluded. Mean latency and queue wait include successful requests only; expired requests can make these averages look deceptively low, so their exclusion is flagged. Who-Is latency ends at the last broadcast bit, not discovery completion.
- APDUs/sec counts frames physically transmitted, including late replies and I-Am. It is distinct from successful request throughput. Wire occupancy counts serialized frame bits, token traffic, and amortized maintenance; it excludes silent waits. High occupancy warns at 90%; mean latency near a whole-transaction deadline warns at 80%. These are planning thresholds, not protocol limits.
- Queue depth counts waiting work per station, excluding in-flight work. The whole-transaction deadline includes queue wait. Reply-only deadlines start at the last confirmed request bit. Expired work is not retried, and application expiry cannot interrupt bytes already being sent.
- The discovery metric counts physically sent I-Am versus expected responses after actual Who-Is transmissions. A late I-Am can be physically sent while also counted as expired work.

The deterministic simulation starts empty and samples at most 60 seconds or 200,000 events. Arrivals use a half-open sample window; completions at its end count. Longer estimate windows project the observed completion rate. Counts and queue depths always describe the displayed sample. Future schedules may offer no work in that sample. The optional unconstrained token-budget reference includes expected discovery fan-out and mixed frame sizes; it is not a successful request capacity guarantee.

The model includes 8N1 serial framing, data-frame overhead, token frames, 40-bit turnaround, and amortized Poll For Master gap scans with Npoll=50. A sole token holder uses a virtual-visit maintenance approximation. Segmentation, retries, CRC faults, lost tokens, proxy discovery, external network contention, and delayed-response state machines remain outside scope.

Protocol background: [BACnet-stack discussion of I-Am token use](https://sourceforge.net/p/bacnet/discussion/402141/thread/df097814/) and [MS/TP subordinate discovery and proxies](https://bacnet.org/wp-content/uploads/sites/4/2022/06/Karg_2010.pdf).
