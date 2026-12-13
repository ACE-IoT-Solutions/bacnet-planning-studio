import type { MstpThroughputInput, MstpTrafficDevice } from './mstp-throughput';
import captureSurvey from './data/device-timing-captures.json';
export type SerialProtocol = 'mstp' | 'arc156';
export type TimingStatistic = 'reported' | 'minimum' | 'maximum' | 'mean' | 'median';
export interface DeviceTimingRecord {
  id: string;
  service: 'read-property' | 'read-property-multiple' | 'who-is' | 'write-property';
  protocol: SerialProtocol;
  evidence: 'specified' | 'observed' | 'estimate';
  basis: 'processing' | 'packet-timestamps' | 'transaction' | 'protocol-limit';
  valueMs: number | null;
  samplesMs: number[];
  source: string;
  notes: string;
  firmware: string;
  sampleDate: string;
}
export interface DeviceTimingProfile { id: string; vendor: string; model: string; protocols: SerialProtocol[]; source: string; notes: string; records: DeviceTimingRecord[] }
export function timingStatistics(record: DeviceTimingRecord) {
  const values = [...record.samplesMs].sort((a, b) => a - b);
  return { reported: record.valueMs, minimum: values.length ? values[0]! : null, maximum: values.length ? values.at(-1)! : null,
    mean: values.length ? values.reduce((s, n) => s + n, 0) / values.length : null,
    median: values.length ? (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2 : null,
    count: values.length };
}
export function responseTiming(input: MstpThroughputInput, device: MstpTrafficDevice | undefined, service: string) {
  const records = input.deviceProfiles?.find(p => p.id === device?.profileId)?.records.filter(r =>
    r.protocol === (input.protocol ?? 'mstp') && r.service === service && r.basis === 'processing');
  const record = device?.timingRecordId ? records?.find(r => r.id === device.timingRecordId) : records?.[0];
  const selected = record ? timingStatistics(record)[device?.timingStatistic ?? 'reported'] : null;
  const value = device?.responseDelayMs ?? selected;
  return { delayMs: value ?? input.replyDelayMs, fallback: value === null || value === undefined, record };
}
const record = (id: string, ms: number, notes: string): DeviceTimingRecord => ({ id, service: 'read-property', protocol: 'mstp', evidence: 'specified', basis: 'processing',
  valueMs: ms, samplesMs: [], source: 'https://iportal2.schneider-electric.com/Contents/docs/SolutionGuide_IA-BACnet.pdf#page=59', notes,
  firmware: 'Not reported in the cited comparison', sampleDate: '2013-09' });
/** Unknown timing is deliberate: protocol support or an APDU timeout is not a latency measurement. */
export const DEVICE_TIMING_SEEDS: DeviceTimingProfile[] = [
  { id: 'alerton-vlc', vendor: 'Alerton', model: 'VLC family', protocols: ['mstp'], source: 'https://alerton.com.au/product/vlcs/', notes: 'Public product documentation confirms MS/TP; no service processing-time guarantee located in this survey.', records: [] },
  { id: 'distech-ecb203', vendor: 'Distech Controls', model: 'ECB-203', protocols: ['mstp'], source: 'https://www.distech-controls.com/en-gb/products/detail/947842/distech-controls/ecb-203-series', notes: 'MS/TP product data. No usable per-service processing-time figure located.', records: [] },
  { id: 'kmc-5900', vendor: 'KMC Controls', model: 'Conquest BAC-5900 (MS/TP variants)', protocols: ['mstp'], source: 'https://www.kmccontrols.com/wp-content/uploads/kmc_documents/DS_BAC-5901_92503501W.pdf', notes: 'Baud rates and interface are specified; startup times and APDU timeouts are not response latency.', records: [] },
  { id: 'delta-dac633', vendor: 'Delta Controls', model: 'DAC-633', protocols: ['mstp'], source: 'https://www.deltacontrols.de/media/DMS/DE-DAC-633.pdf', notes: 'Use MS/TP DAC-633, not Ethernet DAC-633E. No service processing-time figure located.', records: [] },
  { id: 'alc-m0320', vendor: 'Automated Logic', model: 'M0320', protocols: ['mstp', 'arc156'], source: 'https://www.artisantg.com/info/automatedlogic_m0320_manual_2015128111641.pdf', notes: 'Dual-link support is documented. ARC156 timing is a network model, not a measured M0320 processing time.', records: [] },
  { id: 'jci-cgm', vendor: 'Johnson Controls', model: 'CGM09090 / CGM04060', protocols: ['mstp'], source: 'https://docs.johnsoncontrols.com/bas/r/Metasys/en-US/Metasys-CG-CV-Equipment-Controllers-and-XPM-Expansion-Modules-Product-Bulletin/13.0/CG-and-CV-Series-Controllers/CG-series-model-information', notes: 'MS/TP CGM variants only. No controller service-latency guarantee located; APDU timeout and I/O scan times are not substitutes.', records: [] },
  { id: 'trane-uc600', vendor: 'Trane', model: 'Tracer UC600', protocols: ['mstp'], source: 'https://www.trane.com/content/dam/Trane/Commercial/global/controls/equipment-controls/BACnet/UC600/documents/BAS-PRC063-EN_11302012.pdf', notes: 'Product sheet confirms BACnet MS/TP. No usable processing-latency figure located in this public document.', records: [] },
  { id: 'schneider-mnb300', vendor: 'Schneider Electric', model: 'MNB-300', protocols: ['mstp'], source: 'https://iportal2.schneider-electric.com/Contents/docs/SolutionGuide_IA-BACnet.pdf#page=59', notes: 'Historical vendor-reported comparison; approximate values, not guaranteed bounds or sample statistics.', records: [record('mnb300-rp', 1, 'Vendor reports approximately 1 ms to respond to a property read in its 2013 comparison. Measurement boundaries are not fully specified; using this as processing delay is a planning approximation.')] },
  { id: 'schneider-mnb1000', vendor: 'Schneider Electric', model: 'MNB-1000', protocols: ['mstp'], source: 'https://iportal2.schneider-electric.com/Contents/docs/SolutionGuide_IA-BACnet.pdf#page=59', notes: 'Historical vendor-reported comparison; approximate values, not guaranteed bounds or sample statistics.', records: [record('mnb1000-rp', 43, 'Vendor reports approximately 43 ms to respond to a property read in its 2013 comparison. Measurement boundaries are not fully specified; using this as processing delay is a planning approximation.')] },
  { id: 'vaisala-hmd65', vendor: 'Vaisala', model: 'HMD65', protocols: ['mstp'], source: 'https://docs.vaisala.com/r/M212243EN-C/en-US/GUID-E84F1653-2AC4-47AE-B7D1-260ACDA6A2A9', notes: '225 ms applies to WriteProperty, not ReadProperty; it must not silently affect read workloads.', records: [{ ...record('hmd65-wp', 225, 'Vendor specifies approximate WriteProperty reply delay; flash persistence may take nearly as long.'), service: 'write-property', source: 'https://docs.vaisala.com/r/M212243EN-C/en-US/GUID-E84F1653-2AC4-47AE-B7D1-260ACDA6A2A9', sampleDate: '', firmware: 'Document M212243EN-C' }] }
];

for (const capture of captureSurvey) for (const group of capture.stats) {
  const siemens = group.vendorIds.length === 1 && group.vendorIds[0] === '7';
  const stack = group.vendorIds.length === 1 && group.vendorIds[0] === '260';
  DEVICE_TIMING_SEEDS.push({ id: `capture-${capture.capture}-${group.mac}`, vendor: siemens ? 'Siemens Schweiz AG (I-Am vendor 7)' : stack ? 'BACnet Stack at SourceForge (I-Am vendor 260)' : 'Unidentified capture device',
    model: `Unidentified model · MAC ${group.mac} · ${capture.capture}`, protocols: ['mstp'], source: `https://kargs.net/captures/${capture.capture}`,
    notes: 'Historical public trace. Identity comes from I-Am vendor ID, not the capture filename. Host timestamps include unspecified capture/serialization effects; reference statistics cannot be used as controller processing delay.',
    records: [{ id: `trace-${group.mac}-${group.service}`, protocol: 'mstp', service: group.service === '12' ? 'read-property' : 'read-property-multiple', evidence: 'observed', basis: 'packet-timestamps', valueMs: null,
      samplesMs: group.samplesMs, source: `https://kargs.net/captures/${capture.capture}`, notes: `${group.samplesMs.length} unsegmented ComplexACK pairs matched by reversed MS/TP MACs, invoke ID and service. Capture SHA-256 ${capture.sha256}. Frame pairs are retained in the survey data. Baud rate and timestamp convention unverified.`, firmware: 'Unreported; model identity unavailable', sampleDate: '2008' }] });
}

export function validateDeviceProfiles(profiles: DeviceTimingProfile[]) {
  const errors: string[] = [], ids = new Set<string>();
  for (const p of profiles) {
    if (!p.id || ids.has(p.id)) errors.push('Device profile IDs must be unique and nonempty.'); ids.add(p.id);
    if (!p.vendor.trim() || !p.model.trim()) errors.push('Device profiles need a vendor and model.');
    if (!p.protocols.length || p.protocols.some(v => !['mstp', 'arc156'].includes(v))) errors.push(`${p.model}: choose supported protocols.`);
    const records = new Set<string>();
    for (const r of p.records) {
      if (!r.id || records.has(r.id)) errors.push(`${p.model}: timing record IDs must be unique.`); records.add(r.id);
      if (r.valueMs !== null && (!Number.isFinite(r.valueMs) || r.valueMs < 0 || r.valueMs > 60000) || r.samplesMs.some(n => !Number.isFinite(n) || n < 0 || n > 60000)) errors.push(`${p.model}: timing must be 0–60,000 ms.`);
      if (r.evidence === 'observed' && (!r.source.trim() || !r.samplesMs.length)) errors.push(`${p.model}: observations need a source and samples.`);
    }
  }
  return errors;
}
