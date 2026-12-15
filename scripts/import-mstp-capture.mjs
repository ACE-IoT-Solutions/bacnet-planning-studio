#!/usr/bin/env node
// Local batch equivalent of the browser import. No packet data leaves this process.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { initSync, decode_mstp_capture } from '../src/lib/capture-decoder/capture_decoder.js';

const args = process.argv.slice(2);
if (!args[0] || args.includes('--help')) {
  console.log('Usage: node scripts/import-mstp-capture.mjs capture.pcapng --out simulation.mstp.json [--baud 38400] [--interface 0] [--median] [--repeated-only] [--finite] [--detailed] [--ip-network 15] [--router 192.0.2.1:47808] [--router-mac 0] [--no-global]');
  process.exit(args.includes('--help') ? 0 : 1);
}
const value = (flag, fallback) => args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback;
const output = value('--out');
if (!output || output.startsWith('--')) throw new Error('Specify --out for the generated configuration.');
const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const bytes = await readFile(resolve(args[0]));
  initSync({ module: await readFile(new URL('../src/lib/capture-decoder/capture_decoder_bg.wasm', import.meta.url)) });
  const decoded = JSON.parse(decode_mstp_capture(bytes));
  const { inferMstpCapture } = await server.ssrLoadModule('/src/lib/mstp-capture.ts');
  const { inferIpMstpCapture, ipCaptureNetworks } = await server.ssrLoadModule('/src/lib/mstp-ip-capture.ts');
  const { mstpWorkloadGroups } = await server.ssrLoadModule('/src/lib/mstp-workload-groups.ts');
  const { parseMstpConfig } = await server.ssrLoadModule('/src/lib/mstp-config.ts');
  const interfaceId = Number(value('--interface', '0'));
  const ipMode = args.includes('--ip-network') || !decoded.frames.length && decoded.ipFrames?.length;
  const network = args.includes('--ip-network') ? Number(value('--ip-network')) : null;
  const networks = ipCaptureNetworks(decoded, interfaceId);
  if (ipMode && !network) throw new Error(`Select --ip-network. Detected network numbers: ${networks.map(n => n.network).join(', ') || 'none; enter the known trunk network number'}.`);
  const routers = networks.find(n => n.network === network)?.routers ?? [];
  const routerEndpoint = value('--router', routers.length === 1 ? routers[0] : null);
  if (ipMode && !routerEndpoint) throw new Error(`Select --router IP:port. Candidates: ${routers.join(', ') || 'none observed'}.`);
  const macs = new Set(networks.find(n => n.network === network)?.macs);
  const routerMac = Number(value('--router-mac', Array.from({ length: 128 }, (_, i) => i).find(i => !macs.has(i)) ?? 0));
  const { config, evidence } = (ipMode ? inferIpMstpCapture : inferMstpCapture)(decoded, basename(args[0]), createHash('sha256').update(bytes).digest('hex'), {
    interfaceId, network, routerEndpoint, routerMac, perspective: ipMode ? 'ip' : 'mstp', includeGlobalBroadcasts: !args.includes('--no-global'), baudRate: Number(value('--baud', '38400')),
    intervalStatistic: args.includes('--median') ? 'median' : 'mean', includeSingletons: !args.includes('--repeated-only'), repeat: !args.includes('--finite'), grouping: args.includes('--detailed') ? 'detailed' : 'aggressive',
  });
  const validated = parseMstpConfig(config);
  await writeFile(resolve(output), `${JSON.stringify(validated, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ output: resolve(output), durationSeconds: evidence.durationSeconds, packets: evidence.packets,
    devices: config.input.devices.length, workloads: mstpWorkloadGroups(config.input.schedulers).length, detailedSchedules: config.input.schedulers.length, requests: evidence.requests, retries: evidence.retries,
    unsupportedRequests: evidence.unsupportedRequests, postponedFrames: evidence.postponedFrames,
    byService: evidence.workloads.reduce((counts, w) => { counts[w.service] = (counts[w.service] ?? 0) + w.count; return counts; }, {}),
  }, null, 2));
} finally { await server.close(); }
