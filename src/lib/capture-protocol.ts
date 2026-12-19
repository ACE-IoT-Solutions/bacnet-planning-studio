import type { CaptureBvlc, CaptureFrame, IpCaptureFrame } from './mstp-capture';

export interface CaptureFact { label: string; value: string }
export function protocolName(name: string) {
  const discovery: Record<string, string> = { i_am: 'I-Am', i_have: 'I-Have', who_is: 'Who-Is', who_has: 'Who-Has', who_am_i: 'Who-Am-I', you_are: 'You-Are' };
  return discovery[name] ?? name.split('_').map(word => /^(cov|utc|vt|bvlc|npdu|bdt|fdt|bbmd)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)).join('');
}
export function bvlcLabel(envelope?: CaptureBvlc) {
  if (!envelope) return 'BVLC metadata unavailable';
  const family = envelope.bvlc_type === 0x81 ? 'IPv4' : envelope.bvlc_type === 0x82 ? 'IPv6' : `type ${envelope.bvlc_type ?? '?'}`;
  const fn = envelope.function;
  return `BVLC ${family} · ${fn?.defined ? protocolName(fn.name.replace(/^bvlc_/, '')) : `Function ${fn?.code ?? '?'}`}`;
}
export function malformedCategory(f: CaptureFrame | IpCaptureFrame) {
  if ('bvlc' in f && f.bvlc?.details.status === 'malformed') return 'Malformed BVLC';
  if (f.npduError) return 'Malformed BACnet NPDU';
  return 'Malformed BACnet APDU';
}
export function bvlcRejected(f: CaptureFrame | IpCaptureFrame) {
  const data = 'bvlc' in f ? f.bvlc?.details.data : undefined;
  return data?.kind === 'result' && data.code !== undefined && data.code !== 0;
}
/** Bounded observed facts for hover/pinned inspection; never infer BBMD roles or delivery success. */
export function captureProtocolFacts(f: CaptureFrame | IpCaptureFrame): CaptureFact[] {
  const facts: CaptureFact[] = [];
  const add = (label: string, value: unknown) => { if (value !== undefined && value !== null) facts.push({ label, value: String(value) }); };
  const vmac = (v: number[]) => v.map(n => n.toString(16).padStart(2, '0')).join(':');
  if (f.messageType) add('Message type', f.messageType);
  if (f.networkMessageName) add('Network message', protocolName(f.networkMessageName.toLowerCase()));
  if (f.segmented || f.messageType === 'segment-ack') {
    add('Segment sequence', f.segmentation?.sequence_number);
    add('Segment window', f.segmentation?.proposed_window_size);
    add('More segments follow', f.segmentation?.more_follows);
  }
  if (!('bvlc' in f) || !f.bvlc) return facts;
  const e = f.bvlc, d = e.details.data;
  add('BVLC function', `${bvlcLabel(e)} (code ${e.function?.code ?? '?'})`);
  add('BVLC decode', e.details.status);
  add('BVLC declared / captured bytes', `${e.declared_length ?? '?'} / ${e.captured_length}`);
  if (e.source_vmac) add('Source VMAC', vmac(e.source_vmac));
  if (e.destination_vmac) add('Destination VMAC', vmac(e.destination_vmac));
  if (d.kind === 'result') add('BVLC result', `${d.name ? protocolName(d.name) : 'Unknown result'} (code ${d.code})`);
  add('Registration TTL (seconds)', d.ttl);
  add('Forwarded origin', d.original_address);
  add('Foreign device address', d.address);
  if (d.target_vmac) add('Target VMAC', vmac(d.target_vmac));
  add('BVLC error', d.error);
  add('NPDU error', e.npdu_error);
  if (d.entries) {
    add('Table entries', d.entries.length);
    for (const entry of d.entries.slice(0, 10)) add('Observed table entry', `${entry.address}${entry.mask ? ` · mask ${entry.mask}` : ` · TTL ${entry.ttl}s · remaining ${entry.remaining}s`}`);
    if (d.entries.length > 10) add('Additional table entries', `${d.entries.length - 10} omitted from inspection`);
  }
  return facts;
}
