import { createDefaultProject, createSubnet, createDevice, type DiagramSubnet } from './network-diagram';
import { getSubnetDetails } from './subnet';
import { selectedCaptureFrames, type CaptureScope } from './capture-analysis';
import type { DecodedCapture } from './mstp-capture';

/** Generate observed address inventory. A capture does not establish masks or physical topology. */
export function captureDiagram(decoded: DecodedCapture, filename: string, scope: CaptureScope, cidr = 24) {
  if (!Number.isInteger(cidr) || cidr < 1 || cidr > 30) throw Error('Choose an IPv4 grouping prefix from 1 to 30.');
  const selected = selectedCaptureFrames(decoded, scope), project = createDefaultProject();
  project.title = `${filename.replace(/\.(pcapng|pcap|cap)$/i, '').slice(0, 120)} · capture inventory`;
  project.subnets = []; project.infrastructure = []; project.paths = [];
  project.notes = `Address inventory from decoded BACnet frames in ${filename}; other/unclassified packets supply no device addresses. IP /${cidr} groups are assumptions, not captured subnet masks. Network numbers, gateway placement, switches, BDTs, VLANs, cables and serial wiring are not inferred. Serial baud rate 38,400 and Max Master 127 are editable defaults, not measurements. Routed BACnet endpoints are not assumed to share the capture interface. Review before using connectivity tests.`;
  const serial = new Map<number, DiagramSubnet>();
  const macs = new Map<number, Set<number>>();
  const serialSources = new Set(selected.serial.map(f => `${f.interface}:${f.source}`));
  for (const f of selected.serial) {
    let subnet = serial.get(f.interface);
    if (!subnet) { subnet = createSubnet(project.subnets.length + 1); subnet.name = `Observed MS/TP interface ${f.interface}`; subnet.networkType = 'mstp'; subnet.address = ''; subnet.vlan = ''; subnet.bacnetNetworkNumber = ''; project.subnets.push(subnet); serial.set(f.interface, subnet); macs.set(f.interface, new Set()); }
    macs.get(f.interface)!.add(f.source);
    // Poll For Master probes do not establish a device at the probed address.
    if ([0, 5, 6, 32, 33].includes(f.type) && f.destination !== 255) macs.get(f.interface)!.add(f.destination);
  }
  for (const [id, addresses] of macs) for (const mac of [...addresses].filter(m => m < 255).sort((a, b) => a - b)) {
    const subnet = serial.get(id)!, device = createDevice(subnet.devices.length + 1, subnet.id);
    const sent = serialSources.has(`${id}:${mac}`);
    device.name = `MS/TP MAC ${mac}`; device.notes = sent ? 'Observed transmitting in the capture. Availability outside the capture is unknown.' : 'Observed token/data destination only; presence and availability need confirmation.';
    device.nics[0].bacnetIpEnabled = false; device.nics[0].physical = { media: 'rs485', poePowered: false };
    device.nics[0].addresses[0].ip = String(mac); subnet.devices.push(device);
  }
  const groups = new Map<string, DiagramSubnet>(), seen = new Set<string>();
  const endpoints = new Set(selected.ip.flatMap(f => [f.outerSource, f.outerDestination, f.originEndpoint]));
  const portsByIp = new Map<string, Set<string>>(), advertised = new Map<string, Set<number>>();
  for (const endpoint of endpoints) { const m = /^(\d+\.\d+\.\d+\.\d+):(\d+)$/.exec(endpoint); if (!m) continue; if (!portsByIp.has(m[1])) portsByIp.set(m[1], new Set()); portsByIp.get(m[1])!.add(m[2]); }
  for (const f of selected.ip) { const ip = f.originEndpoint.split(':')[0]; if (!advertised.has(ip)) advertised.set(ip, new Set()); for (const network of f.announcedNetworks ?? []) advertised.get(ip)!.add(network); }
  let unsupportedEndpoints = 0;
  for (const endpoint of endpoints) {
    const match = /^(\d+\.\d+\.\d+\.\d+):(\d+)$/.exec(endpoint);
    if (!match) { unsupportedEndpoints++; continue; }
    const ip = match[1], octets = ip.split('.').map(Number);
    if (octets.some(n => n > 255) || octets[0] >= 224 || ip === '0.0.0.0') continue;
    const details = getSubnetDetails(ip, cidr);
    if (!details) { unsupportedEndpoints++; continue; }
    const key = details.network;
    let subnet = groups.get(key);
    if (!subnet) { subnet = createSubnet(project.subnets.length + 1); subnet.name = `Assumed ${key}/${cidr}`; subnet.address = key; subnet.cidr = cidr; subnet.vlan = ''; subnet.udpPort = ''; groups.set(key, subnet); project.subnets.push(subnet); }
    if (seen.has(ip)) continue; seen.add(ip);
    if (seen.size > 2000) throw Error('This inventory exceeds 2,000 IPv4 hosts. Select a narrower capture interface.');
    const device = createDevice(subnet.devices.length + 1, subnet.id);
    device.name = `Observed ${ip}`; device.nics[0].addresses[0].ip = ip;
    const ports = [...(portsByIp.get(ip) ?? [])];
    const networks = advertised.get(ip) ?? new Set<number>();
    device.notes = `Observed IPv4 endpoint (destination addresses may be broadcasts; confirm with the actual mask); UDP port(s): ${ports.join(', ')}. /${cidr} grouping is an assumption; confirm subnet, port and device role.${networks.size ? ` Announces BACnet router networks: ${[...networks].join(', ')}.` : ''}`;
    subnet.devices.push(device);
  }
  if (unsupportedEndpoints) project.notes += ` ${unsupportedEndpoints} non-IPv4 endpoint(s) were omitted because the diagram's IP addressing model is IPv4.`;
  const count = project.subnets.reduce((n, s) => n + s.devices.length, 0);
  if (!count) throw Error('No supported device addresses are available in this scope. Choose another capture interface.');
  if (count > 2000) throw Error('This inventory exceeds 2,000 devices. Select a narrower capture interface before generating a diagram.');
  return project;
}
