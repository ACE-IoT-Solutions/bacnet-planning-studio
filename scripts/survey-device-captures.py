"""Summarize unsegmented MS/TP RP/RPM exchanges using local tshark.

No uploads. Packet timestamp differences are NOT controller processing delays.
Run: uv run python scripts/survey-device-captures.py capture.pcap ... > summary.json
"""

import csv
import hashlib
import io
import json
import statistics
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

FIELDS = [
    "frame.number",
    "frame.time_epoch",
    "mstp.src",
    "mstp.dst",
    "bacapp.type",
    "bacapp.invoke_id",
    "bacapp.confirmed_service",
    "bacapp.vendor_identifier",
    "mstp.len",
    "bacapp.segmented_request",
]


def survey(path: Path) -> dict:
    args = ["tshark", "-r", str(path), "-Y", "bacapp", "-T", "fields"]
    for field in FIELDS:
        args.extend(["-e", field])
    output = subprocess.run(args, check=True, capture_output=True, text=True).stdout
    pending, samples, pairs, vendors = {}, {}, [], {}
    ambiguous = 0
    for row in csv.reader(io.StringIO(output), delimiter="\t"):
        if len(row) != len(FIELDS) or not row[2]:
            continue
        (
            frame,
            timestamp,
            source,
            target,
            kind,
            invoke,
            service,
            vendor,
            length,
            segmented,
        ) = row
        if vendor and kind == "1":
            vendors.setdefault(source, set()).add(vendor)
        if (
            not invoke
            or service not in ("12", "14")
            or segmented in ("1", "True", "true")
        ):
            continue
        key = (source, target, invoke, service)
        if kind == "0":
            if key in pending:
                pending[key] = None  # do not select a convenient retry timestamp
                ambiguous += 1
            else:
                pending[key] = row
        elif kind == "3":
            request = pending.pop((target, source, invoke, service), None)
            if request is None:
                continue
            elapsed = float((Decimal(timestamp) - Decimal(request[1])) * 1000)
            if elapsed < 0:
                continue
            samples.setdefault((source, service), []).append(elapsed)
            pairs.append(
                {
                    "requestFrame": int(request[0]),
                    "responseFrame": int(frame),
                    "mac": int(source),
                    "service": service,
                    "elapsedMs": elapsed,
                    "replyDataBytes": int(length or 0),
                }
            )
    return {
        "capture": path.name,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "basis": "packet-timestamps",
        "ambiguousRequestsExcluded": ambiguous,
        "pairs": pairs,
        "stats": [
            {
                "mac": int(mac),
                "vendorIds": sorted(vendors.get(mac, set())),
                "service": service,
                "samplesMs": values,
                "minimumMs": min(values),
                "maximumMs": max(values),
                "meanMs": statistics.mean(values),
                "medianMs": statistics.median(values),
            }
            for (mac, service), values in samples.items()
        ],
    }


if __name__ == "__main__":
    print(json.dumps([survey(Path(arg)) for arg in sys.argv[1:]], indent=2))
