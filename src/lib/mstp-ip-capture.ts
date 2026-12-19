import { inferMstpCapture, type CaptureAddress, type CaptureFrame, type CaptureOptions, type DecodedCapture, type IpCaptureAddress, type IpCaptureFrame } from './mstp-capture';

const validNetwork = (n: number | null | undefined): n is number => Number.isInteger(n) && n! >= 1 && n! <= 65534;
const serialMac = (a: IpCaptureAddress) => a.kind === 'station' && /^[\da-f]{2}$/i.test(a.mac) && parseInt(a.mac, 16) < 255 ? parseInt(a.mac, 16) : null;
export function ipCaptureNetworks(decoded: DecodedCapture, interfaceId: number) {
  const networks = new Map<number, { network: number; macs: Set<number>; routers: Set<string>; frames: number }>();
  const get = (network: number) => { let item = networks.get(network); if (!item) { item = { network, macs: new Set(), routers: new Set(), frames: 0 }; networks.set(network, item); } return item; };
  for (const f of decoded.ipFrames ?? []) {
    if (f.interface !== interfaceId) continue;
    for (const [a, router] of [[f.sourceAddress, f.originEndpoint], [f.destinationAddress, f.broadcastDelivery ? '' : f.outerDestination]] as const) {
      if (!validNetwork(a.network)) continue;
      const item = get(a.network); item.frames++; if (router) item.routers.add(router);
      const mac = serialMac(a); if (mac !== null) item.macs.add(mac);
    }
    for (const network of f.announcedNetworks ?? []) if (validNetwork(network)) get(network).routers.add(f.originEndpoint);
  }
  return [...networks.values()].sort((a, b) => a.network - b.network).map(n => ({ network: n.network, macs: [...n.macs].sort((a,b) => a-b), routers: [...n.routers].sort(), frames: n.frames }));
}

function externalAddress(a: IpCaptureAddress): CaptureAddress {
  let label: string | undefined;
  if (a.network === null) {
    if (/^[\da-f]{12}$/i.test(a.mac)) {
      const bytes = a.mac.match(/../g)!.map(v => parseInt(v,16));
      label = `${bytes.slice(0,4).join('.')}:${bytes[4]! * 256 + bytes[5]!}`;
    } else label = `External IP ${a.mac}`;
  }
  return { network: a.network, mac: a.mac, ...(label ? { label } : {}) };
}

/** Project traffic crossing one selected router/network onto its assumed serial
 * interface. This is an external-load model, never a recovered token trace. */
export function inferIpMstpCapture(decoded: DecodedCapture, filename: string, sha256: string, options: CaptureOptions) {
  if (!validNetwork(options.network)) throw new Error('Select the BACnet network number of the trunk to model.');
  if (!options.routerEndpoint) throw new Error('Select the router IP interface serving this trunk.');
  const network = options.network, router = options.routerEndpoint, routerMac = options.routerMac ?? 0;
  if (!Number.isInteger(routerMac) || routerMac < 0 || routerMac > 127) throw new Error('The assumed router MS/TP MAC must be 0–127.');
  const visible = (decoded.ipFrames ?? []).filter(f => f.interface === options.interfaceId);
  const times = visible.flatMap(f => f.time === null ? [] : [f.time]);
  if (times.length < 2) throw new Error('This interface needs at least two timestamped BACnet/IP packets.');
  const start = times.reduce((n,v) => Math.min(n,v), Infinity), end = times.reduce((n,v) => Math.max(n,v), -Infinity);
  const frames: CaptureFrame[] = [];
  const stationMacs = new Set<number>();
  let excluded = 0, unmappable = 0, global = 0;
  for (const f of visible) {
    const a = f.sourceAddress, b = f.destinationAddress;
    const fromNetwork = a.network === network, toNetwork = b.network === network;
    const outgoing = fromNetwork && f.originEndpoint === router;
    const incoming = toNetwork && (f.outerDestination === router || f.broadcastDelivery);
    const broadcast = b.kind === 'global-broadcast';
    const globalIncoming = !fromNetwork && broadcast && (f.broadcastDelivery || f.outerDestination === router) && options.includeGlobalBroadcasts !== false && (f.kind === 'unconfirmed' && [0,8].includes(f.service ?? -1));
    if (!outgoing && !incoming && !globalIncoming || fromNetwork && toNetwork) { excluded++; continue; }
    const local = outgoing ? serialMac(a) : toNetwork ? serialMac(b) : null;
    if ((outgoing || toNetwork && b.kind === 'station') && local === null) { unmappable++; continue; }
    if (globalIncoming) global++;
    if (local !== null) stationMacs.add(local);
    const discovery = f.kind === 'unconfirmed' && f.service === 8 && (broadcast || b.kind === 'remote-broadcast');
    const iam = f.kind === 'unconfirmed' && f.service === 0;
    if (!outgoing && local === null && !discovery && !iam) { unmappable++; continue; }
    if (!['request', 'unconfirmed', 'reply', 'error'].includes(f.kind ?? '') || f.malformed) continue;
    const { sourceAddress: _source, destinationAddress: _destination, outerSource: _os, outerDestination: _od, originEndpoint: _origin, ...metadata } = f;
    const projected: CaptureFrame = { ...metadata, source: outgoing ? local! : routerMac, destination: discovery || iam ? 255 : outgoing ? routerMac : local!,
      type: f.kind === 'request' ? 5 : 6, length: (f.apduBytes ?? 0) + 12, npduBytes: Math.max(12, f.npduBytes ?? 2) };
    if (incoming || globalIncoming) projected.logicalSource = externalAddress(a);
    else if (!discovery && !iam) projected.logicalDestination = externalAddress(b);
    if (discovery) projected.logicalDestination = { network: 65535, mac: '' };
    frames.push(projected);
  }
  if (stationMacs.has(routerMac)) throw new Error(`Router MAC ${routerMac} is already an observed station on network ${network}. Choose an unused assumed router MAC.`);
  if (unmappable && !stationMacs.size) throw new Error(`Network ${network} does not expose one-byte MS/TP station addresses. Select a serial trunk network, rather than an IP network.`);
  // Window anchors preserve the interface capture span without claiming token
  // observations or manufacturing additional station identities.
  const anchor = (time: number): CaptureFrame => ({ time, interface: options.interfaceId, type: 8, source: routerMac, destination: 255, length: 0 });
  const projected: DecodedCapture = { ...decoded, frames: [anchor(start), ...frames, anchor(end)] };
  const result = inferMstpCapture(projected, filename, sha256, { ...options, perspective: 'ip' });
  const { evidence, config } = result;
  const routerNode = config.input.devices.find(d => d.mac === routerMac)!;
  routerNode.kind = 'router'; routerNode.name = `Router ${router} (assumed MAC ${routerMac})`;
  config.title = `${config.title.slice(0,120)} · network ${network}`;
  Object.assign(evidence, { perspective: 'ip', network, routerEndpoint: router, routerMac, validFrames: frames.length, timestampMissing: frames.filter(f => f.time === null).length });
  evidence.warnings = [
    `IP-side external-load model for BACnet network ${network} through ${router}. Other networks and router interfaces are excluded (${excluded} packets); ${unmappable} packets had unsupported serial addresses.`,
    `Router MS/TP MAC ${routerMac}, baud rate, Max Master 127, Max Info Frames 1, token-holder roles, processing delays and queues are assumptions. The IP capture contains no observed token rotation, Poll For Master or Reply Postponed timing. Confirmed replies default to immediate; adjust reply mode if the router defers them.`,
    'Incoming IP requests are observed offered load at the router; outgoing requests are observed forwarded traffic. Periodic workloads are an approximation, not a packet replay. Earlier or unseen queues remain unknown.',
    'Only externally visible traffic is represented. Local trunk-to-trunk requests, invisible devices, token maintenance and electrical/reconfiguration behavior cannot be recovered from this capture.',
    'APDU sizes come from IP packets. Serial NPDU overhead is an editable routing estimate because the router rewrites network-layer addressing. IP response latency includes routing/transport and must not be treated as device processing time.',
    `${global} globally routed Who-Is/I-Am observations were used for discovery inference on this IP segment. Standalone I-Am emissions are not replayed. This assumes the selected router receives and forwards those broadcasts; disable global broadcasts if it does not. Local-only IP broadcasts are excluded.`,
    ...evidence.warnings.filter(w => !w.startsWith('Max Info Frames') && !w.startsWith('Reply Postponed') && !w.startsWith('Baud rate,') && !w.startsWith('Captured transmission frequency')),
  ];
  return result;
}
