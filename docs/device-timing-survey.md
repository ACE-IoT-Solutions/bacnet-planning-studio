# Device response-time survey

Surveyed public documentation and captures on 2026-12-13. This is an initial, reproducible survey, not a complete inventory or certification of any vendor's products. Device identity, data-link capability, an application timeout, I/O scan rate, and actual service processing delay are different facts.

The calculator includes 13 editable profiles: ten documentation-backed product/family entries and three historical capture-device entries. An unknown processing time stays unknown and uses the visible trunk default unless the user supplies applicable evidence or an override. Every record keeps its service, link, evidence class, measurement basis, firmware/scope, date, source, notes, reported value, and optional raw samples.

## Documentation findings

| Vendor / family | Reviewed public source | Usable service timing found |
| --- | --- | --- |
| Alerton VLC family | [Regional vendor product/document library](https://alerton.com.au/product/vlcs/) | No verified processing figure located. MS/TP capability is documented. |
| Distech ECB-203 | [Vendor product page and specification sheet](https://www.distech-controls.com/en-gb/products/detail/947842/distech-controls/ecb-203-series) | No verified per-service processing figure located. |
| KMC Conquest BAC-5900 | [Vendor data sheet 925-035-01W](https://www.kmccontrols.com/wp-content/uploads/kmc_documents/DS_BAC-5901_92503501W.pdf) | No processing figure located; link speeds and controller startup time are not response latency. |
| Delta DAC-633 | [Delta Controls Germany specification](https://www.deltacontrols.de/media/DMS/DE-DAC-633.pdf) | No processing figure located. DAC-633 is the MS/TP model; DAC-633E has a different interface. |
| Automated Logic M0320 | [Vendor manual hosted by Artisan](https://www.artisantg.com/info/automatedlogic_m0320_manual_2015128111641.pdf) | No processing figure located; both MS/TP and ARC156 support are documented. |
| Johnson Controls CGM09090 / CGM04060 | [Vendor controller specifications](https://docs.johnsoncontrols.com/bas/r/Metasys/en-US/Metasys-CG-CV-Equipment-Controllers-and-XPM-Expansion-Modules-Product-Bulletin/13.0/CG-and-CV-Series-Controllers/CG-series-model-information) | No verified service processing figure located. CGM and Ethernet CGE variants must not be conflated. |
| Trane Tracer UC600 | [Vendor product data BAS-PRC063-EN](https://www.trane.com/content/dam/Trane/Commercial/global/controls/equipment-controls/BACnet/UC600/documents/BAS-PRC063-EN_11302012.pdf) | No processing figure located in the public product sheet. |
| Schneider MNB-300 | [Vendor solution guide, printed page 59, September 2013](https://iportal2.schneider-electric.com/Contents/docs/SolutionGuide_IA-BACnet.pdf#page=59) | Approximately 1 ms response to a property read in a historical comparison. |
| Schneider MNB-1000 | [Same vendor comparison](https://iportal2.schneider-electric.com/Contents/docs/SolutionGuide_IA-BACnet.pdf#page=59) | Approximately 43 ms response to the compared property read. |
| Vaisala HMD65 | [Vendor BACnet implementation reference, M212243EN-C](https://docs.vaisala.com/r/M212243EN-C/en-US/GUID-E84F1653-2AC4-47AE-B7D1-260ACDA6A2A9) | Approximately 225 ms for **WriteProperty**, not reads. |

Schneider's numbers are approximate vendor-reported response figures from a particular comparison. Its measurement boundaries and firmware are not fully specified. Applying them as processing delays is explicitly a planning approximation; they are not guaranteed minimum/maximum values or sample means/medians. Do not generalize them to RPM batches, other models, or other firmware. The Vaisala record is reference-only for the current read/Who-Is scheduler set.

## Public capture observations

Sources are Steve Karg's [public Wireshark capture archive](https://kargs.net/captures/index.html). Only numerical summaries and frame references are included in this repository, not the raw capture files.

| Capture / MS/TP recipient | Identity evidence | Matched reads | Timestamp-difference mean | Median |
| --- | --- | ---: | ---: | ---: |
| [cimetrics_mstp.pcap](https://kargs.net/captures/cimetrics_mstp.pcap), MAC 99 | I-Am vendor 7: Siemens Schweiz AG; model unreported | 4 | 76.433 ms | 30.378 ms |
| [BACnet-MSTP-SNAP-Mixed.cap](https://kargs.net/captures/BACnet-MSTP-SNAP-Mixed.cap), MAC 114 | I-Am vendor 260: BACnet Stack at SourceForge; model unreported | 31 | 10.671 ms | 10.448 ms |
| [BACnetIP-MSTP-Mix.cap](https://kargs.net/captures/BACnetIP-MSTP-Mix.cap), MAC 114 | Same vendor ID; kept as a separate capture cohort | 31 | 8.802 ms | 9.988 ms |

These are **packet timestamp differences**, not verified processing delays. The capture filenames do not establish device manufacturer: `cimetrics_mstp.pcap` describes capture equipment/encapsulation, while its responding device advertises vendor 7. Some values in the mixed captures are shorter than plausible full wire exchanges, reinforcing that host timestamp semantics and buffering must be established before deriving wire or processing timing. The two mixed captures are not pooled; their traffic may overlap. No inferred baud rate or guessed serialization subtraction is applied.

An Alerton-named plugfest capture was also inspected. Its decoded traffic was Ethernet/IP, without MS/TP source/destination fields, so it was excluded from the trunk cohorts. A public ARCNET capture exists, but it does not establish ALC ARC156 speed or firmware and is not treated as an ARC156 benchmark.

The analyzer matches unsegmented ReadProperty/ReadPropertyMultiple ConfirmedRequest and ComplexACK pairs using reversed MS/TP endpoints, invoke ID, and service. It excludes ambiguous retransmitted requests and does not use IP-side copies of the same exchange. The bundled cohorts contain 66 pairs. Full frame pairs, sample arrays, capture SHA-256 hashes, and summary statistics are in [device-timing-captures.json](../src/lib/data/device-timing-captures.json).

To reproduce with locally downloaded public captures and Wireshark's `tshark` installed:

```bash
uv run --frozen python scripts/survey-device-captures.py \
  /path/to/cimetrics_mstp.pcap \
  /path/to/BACnet-MSTP-SNAP-Mixed.cap \
  /path/to/BACnetIP-MSTP-Mix.cap > /tmp/device-timing-captures.json
```

No files are uploaded. To turn another observation into an applicable processing record, establish the capture timestamp convention, link speed, frame serialization boundaries, device identity, service, and whether router delay, token wait, deferred replies, or retransmission is included. Store those conditions with the samples. End-to-end and packet-timestamp cohorts remain reference-only in the simulator.

## Default timing choices

MS/TP minimum/maximum link presets use the model's BACnet timing ranges: a reply-start deadline of 255–300 ms, token-use delay up to 15 ms, PFM response timeout of 20–100 ms, and an immediate reply-start limit up to 250 ms. Required 40-bit turnaround is still enforced even if processing or token-use settings are zero. The range midpoint is labeled as a midpoint, not a measured mean or median. These presets are planning scenarios, not declarations that a controller will achieve a specified latency. Application deadlines remain a separate choice.

References: [BACnet protocol description, ANSI/ASHRAE 135-2020](https://studylib.net/doc/25780653/ansiashrae-standard-135-2020--ashrae-special-publications...) and [ASHRAE's published 135-2012 MS/TP addenda](https://resourcecenter.ashrae.org/File%20Library/Technical%20Resources/Standards%20and%20Guidelines/Standards%20Addenda/135_2012_an_at_au_av_aw_ax_az_Final.pdf).

ARC156 link presets are a separate approximation: [ATA 878.1-1999](https://www.arcnet.cc/resources/ata8781.pdf), level-0 turnaround of 12–13.6 microseconds and response timeout of 74.6–77.6 microseconds, scaled by 16 from 2.5 Mb/s to 156.25 kb/s. They are **not verified ALC firmware guarantees**. ARCNET acknowledgment timeouts must not be substituted for BACnet application response timeouts. ARC156 processing delay has no manufactured 250 ms MS/TP limit in this model.

For ARC156 behavior and recovery, see [ALC ARC156 Wiring, revision 2011-04-06](https://www.cypressenvirosystems.com/wp-content/uploads/ARC156-Wiring.pdf) and [NISTIR 7038, section 4.2](https://bacnet.org/wp-content/uploads/sites/4/2022/06/NISTIR-7038.pdf). ALC describes one packet per token visit and approximately three seconds for reconfiguration. NIST describes application replies waiting for the responder's token while processing proceeds without holding it.
