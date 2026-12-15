import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const directory = `${root}/tools/capture-wasm`;
const archive = `${directory}/vendor/ot-pcap-processor-0.4.1.crate`;
const sha256 = '4f226a1a3cff2e8d5f87ae1d7b14c6aafe81f35dffe7e6e3b5178b8a7361fdad';
if (createHash('sha256').update(await readFile(archive)).digest('hex') !== sha256) throw new Error('Upstream crate checksum mismatch.');
const buildEnv = { ...process.env };
if (process.platform === 'darwin') {
  const sysroot = spawnSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).stdout?.trim();
  if (sysroot) buildEnv.DYLD_FALLBACK_LIBRARY_PATH = [buildEnv.DYLD_FALLBACK_LIBRARY_PATH, `${sysroot}/lib`].filter(Boolean).join(':');
}
const run = (cmd, args, cwd = root) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: buildEnv }); if (r.error) throw r.error; if (r.status !== 0) throw new Error(`${cmd} failed (${r.status}).`); };
await mkdir(`${directory}/upstream`, { recursive: true });
// Extract only the library sources and license from the unmodified release archive.
run('tar', ['-xzf', archive, '--strip-components=1', '-C', `${directory}/upstream`, ...['src/lib.rs','src/capture.rs','src/mstp.rs','src/observations.rs','src/corona_compat.rs','LICENSE'].map(p => `ot-pcap-processor-0.4.1/${p}`)]);
// 0.4.1 couples CLI networking dependencies to its package. This build-only
// manifest compiles the same library source with just its portable dependencies.
await writeFile(`${directory}/upstream/Cargo.toml`, `[package]
name = "ot-pcap-processor"
version = "0.4.1"
edition = "2024"
license = "MIT"
[dependencies]
bacnet-bip-codec = "=0.14.0"
bacnet-encoding = "=0.14.0"
bacnet-mstp-codec = "=0.14.0"
bacnet-npdu = "=0.14.0"
bacnet-services = "=0.14.0"
bacnet-types = "=0.14.0"
etherparse = "0.19"
pcap-file = "2.0"
rustmod-core = "0.2"
serde_json = "1.0"
`);
if (!process.argv.includes('--prepare-only')) {
  run('wasm-pack', ['build', 'tools/capture-wasm', '--target', 'web', '--out-dir', '../../src/lib/capture-decoder', '--out-name', 'capture_decoder', '--no-pack', '--no-opt', '--locked']);
  await rm(`${root}/src/lib/capture-decoder/.gitignore`, { force: true });
  await writeFile(`${root}/src/lib/capture-decoder/provenance.json`, `${JSON.stringify({ package: 'ot-pcap-processor', version: '0.4.1', sourceCommit: '126bdbc991cb4e5742440bc1fb7b2a91d8c17364', archiveSha256: sha256, adapter: 'tools/capture-wasm/src/lib.rs', adapterModules: ['tools/capture-wasm/src/ip_capture.rs'], manifest: 'portable library dependencies only; upstream Rust source unchanged' }, null, 2)}\n`);
}
