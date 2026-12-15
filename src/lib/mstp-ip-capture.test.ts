import { describe, expect, it } from 'vitest';
import { inferIpMstpCapture, ipCaptureNetworks } from './mstp-ip-capture';
import type { DecodedCapture, IpCaptureFrame, IpCaptureAddress } from './mstp-capture';
import { parseMstpConfig } from './mstp-config';

const ip = (last: number): IpCaptureAddress => ({ kind: 'station', network: null, mac: `c00002${last.toString(16).padStart(2,'0')}bac0` });
const station = (network: number, mac: number): IpCaptureAddress => ({ kind: 'station', network, mac: mac.toString(16).padStart(2,'0') });
const router = '192.0.2.1:47808', secondRouter = '192.0.2.9:47808';
const frame = (time: number, changes: Partial<IpCaptureFrame>): IpCaptureFrame => ({ time, interface: 0, outerSource: '192.0.2.2:47808', outerDestination: router, originEndpoint: '192.0.2.2:47808', sourceAddress: ip(2), destinationAddress: station(15,1), kind: 'request', service: 12, invoke: 1, signature: 'AI1.PV', apduBytes: 11, npduBytes: 7, ...changes });
function capture(): DecodedCapture {
  return { decoder: 'ot-pcap-processor', version: '0.4.0', totalPackets: 10, invalidPackets: 0, unsupportedPackets: 0, frames: [], interfaces: [], ipInterfaces: [{ id: 0, linkType: 1 }], ipFrames: [
    frame(0, { kind: 'network', service: null, announcedNetworks: [15,20,30], sourceAddress: ip(1), destinationAddress: { kind: 'local-broadcast', network: null, mac: '' }, outerSource: router, originEndpoint: router }),
    frame(1, {}),
    frame(1.1, { kind: 'reply', sourceAddress: station(15,1), destinationAddress: ip(2), outerSource: router, originEndpoint: router, outerDestination: '192.0.2.2:47808', apduBytes: 23 }),
    frame(3, { invoke: 2 }),
    frame(3.1, { invoke: 2, kind: 'reply', sourceAddress: station(15,1), destinationAddress: ip(2), outerSource: router, originEndpoint: router, outerDestination: '192.0.2.2:47808', apduBytes: 23 }),
    frame(4, { invoke: 3, destinationAddress: station(20,2) }),
    frame(5, { invoke: 4, sourceAddress: station(15,1), destinationAddress: ip(3), outerSource: router, originEndpoint: router, outerDestination: '192.0.2.3:47808' }),
    frame(5.1, { invoke: 4, kind: 'reply', sourceAddress: ip(3), destinationAddress: station(15,1), outerSource: '192.0.2.3:47808', originEndpoint: '192.0.2.3:47808', apduBytes: 31 }),
    frame(7, { invoke: 5, outerDestination: secondRouter }),
    frame(10, { kind: 'network', service: null, destinationAddress: ip(1) }),
  ] };
}
const options = { interfaceId: 0, baudRate: 38400, intervalStatistic: 'mean' as const, includeSingletons: true, repeat: true, network: 15, routerEndpoint: router, routerMac: 0 };
const infer = (data = capture(), changes = {}) => inferIpMstpCapture(data, 'router.pcap', 'a'.repeat(64), { ...options, ...changes });

describe('IP-side trunk external traffic', () => {
  it('preserves skipped-record and incomplete-capture warnings through IP projection and save/restore', () => {
    const decoded = capture();
    Object.assign(decoded, { version: '0.4.1', skippedPackets: 1, skipReasons: { 'invalid capture record': 1 }, captureStoppedEarly: true });
    const { config, evidence } = inferIpMstpCapture(decoded, 'router.pcapng', 'a'.repeat(64), options);
    expect(evidence.warnings).toContainEqual(expect.stringContaining('skipped 1 damaged packet'));
    expect(evidence.warnings).toContainEqual(expect.stringContaining('number of remaining packets is unknown'));
    expect(parseMstpConfig(JSON.parse(JSON.stringify(config))).capture).toEqual(evidence);
  });
  it('offers routed and advertised network numbers, associating each router and observed one-byte MACs', () => {
    const networks = ipCaptureNetworks(capture(),0);
    expect(networks.map(n => n.network)).toEqual([15,20,30]);
    expect(networks[0]).toMatchObject({ macs: [1], routers: [router, secondRouter] });
    expect(networks[2]).toMatchObject({ macs: [], routers: [router] });
  });
  it('requires network and router choices and does not silently assign an observed station the router identity', () => {
    expect(() => infer(capture(), { network: null })).toThrow('Select the BACnet network');
    expect(() => infer(capture(), { routerEndpoint: null })).toThrow('Select the router IP');
    expect(() => infer(capture(), { routerMac: 1 })).toThrow('already an observed station');
  });
  it('isolates one router/network, matches both directions and retains the full capture window', () => {
    const { config, evidence } = infer();
    expect(config.input.devices.map(d => d.mac)).toEqual([0,1]);
    expect(config.input.devices[0]).toMatchObject({ kind: 'router', role: 'poller' });
    expect(config.input.schedulers).toHaveLength(2);
    expect(config.input.schedulers[0]).toMatchObject({ sourceId: 0, sourceEndpoint: 'external', externalSourceLabel: '192.0.2.2:47808', targetMode: 'single', targetMac: 1, intervalSeconds: 2, responseBytes: 23 });
    expect(config.input.schedulers[1]).toMatchObject({ sourceId: 1, sourceEndpoint: 'local', targetMode: 'external', targetMac: 0, responseBytes: 31 });
    expect(evidence).toMatchObject({ perspective: 'ip', network: 15, routerEndpoint: router, routerMac: 0, durationSeconds: 10, requests: 3 });
    expect(evidence.nodes.every(n => !n.tokenSeen && n.maxMasterWrap === null)).toBe(true);
    expect(parseMstpConfig(JSON.parse(JSON.stringify(config))).capture).toEqual(evidence);
  });
  it('restores external identities from old capture evidence and preserves explicit source edits', () => {
    const { config } = infer();
    const expected = config.input.schedulers[0].externalSourceLabel;
    delete config.input.schedulers[0].externalSourceLabel;
    expect(parseMstpConfig(config).input.schedulers[0].externalSourceLabel).toBe(expected);
    config.input.schedulers[0].externalSourceLabel = 'Supervisor A';
    expect(parseMstpConfig(config).input.schedulers[0].externalSourceLabel).toBe('Supervisor A');
    config.input.schedulers[0].externalSourceLabel = '';
    expect(parseMstpConfig(config).input.schedulers[0].externalSourceLabel).toBe('');
  });
  it('can choose another detected network without mixing its stations into the first trunk', () => {
    const { config, evidence } = infer(capture(), { network: 20 });
    expect(config.input.devices.map(d => d.mac)).toEqual([0,2]);
    expect(evidence.requests).toBe(1); expect(config.input.schedulers[0].targetMac).toBe(2);
  });
  it('handles a one-way request capture without inventing response timings or token observations', () => {
    const data = capture();
    data.ipFrames = data.ipFrames!.filter(f => f.kind !== 'reply' && !(f.kind === 'request' && f.sourceAddress.network === 15));
    const { config, evidence } = infer(data);
    expect(config.input.devices.find(d => d.mac === 1)).toMatchObject({ role: 'listener', responseDelayMs: null });
    expect(evidence.workloads).toHaveLength(1);
    expect(evidence.workloads[0]).toMatchObject({ count: 2, replies: 0, meanResponseMs: null, responseSizeObserved: false });
    expect(parseMstpConfig(config).capture?.perspective).toBe('ip');
  });
  it('includes only globally or selected-network routed discovery, with a switch to exclude global traffic', () => {
    const data = capture();
    data.ipFrames!.push(frame(6, { kind: 'unconfirmed', service: 8, invoke: null, destinationAddress: { kind: 'global-broadcast', network: 65535, mac: '' }, signature: '', broadcastDelivery: true }));
    data.ipFrames!.push(frame(6.5, { kind: 'unconfirmed', service: 8, invoke: null, destinationAddress: { kind: 'local-broadcast', network: null, mac: '' }, signature: '', broadcastDelivery: true }));
    data.ipFrames!.push(frame(7, { kind: 'unconfirmed', service: 8, invoke: null, destinationAddress: { kind: 'remote-broadcast', network: 15, mac: '' }, signature: '', broadcastDelivery: true }));
    data.ipFrames!.push(frame(8, { kind: 'unconfirmed', service: 8, invoke: null, destinationAddress: { kind: 'global-broadcast', network: 65535, mac: '' }, signature: '', outerDestination: secondRouter }));
    expect(infer(data).config.input.schedulers.filter(s => s.service === 'who-is')).toHaveLength(1);
    expect(infer(data).evidence.workloads.find(w => w.service === 'who-is')?.count).toBe(2);
    expect(infer(data, { includeGlobalBroadcasts: false }).evidence.workloads.find(w => w.service === 'who-is')?.count).toBe(1);
  });
  it('does not treat a routed IP network with six-byte station addresses as a serial trunk', () => {
    const data = capture();
    data.ipFrames = [frame(0, { destinationAddress: { ...ip(4), network: 99 } }), frame(1, { destinationAddress: { ...ip(4), network: 99 } })];
    expect(() => infer(data, { network: 99 })).toThrow('does not expose one-byte MS/TP');
  });
  it('keeps interfaces isolated and rejects untimestamped-only captures', () => {
    expect(ipCaptureNetworks(capture(),1)).toEqual([]);
    expect(() => infer(capture(), { interfaceId: 1 })).toThrow('at least two timestamped');
    const data = capture(); data.ipFrames!.forEach(f => f.time = null);
    expect(() => infer(data)).toThrow('at least two timestamped');
  });
});
