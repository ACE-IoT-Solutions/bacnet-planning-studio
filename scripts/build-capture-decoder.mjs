import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const directory = `${root}/tools/capture-wasm`;
const archive = `${directory}/vendor/ot-pcap-processor-0.9.0.crate`;
const sha256 = '7c77bd3da324a643fa3ab712dde22824c0abc3f56f0e312fdc2be44b7ac2cb35';
if (createHash('sha256').update(await readFile(archive)).digest('hex') !== sha256) throw new Error('Upstream crate checksum mismatch.');
const buildEnv = { ...process.env };
if (process.platform === 'darwin') {
  const sysroot = spawnSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).stdout?.trim();
  if (sysroot) buildEnv.DYLD_FALLBACK_LIBRARY_PATH = [buildEnv.DYLD_FALLBACK_LIBRARY_PATH, `${sysroot}/lib`].filter(Boolean).join(':');
}
const run = (cmd, args, cwd = root) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: buildEnv }); if (r.error) throw r.error; if (r.status !== 0) throw new Error(`${cmd} failed (${r.status}).`); };
// Extract the checksum-verified release unchanged; disable its optional CLI in Cargo.toml.
await rm(`${directory}/upstream`, { recursive: true, force: true });
await mkdir(`${directory}/upstream`, { recursive: true });
run('tar', ['-xzf', archive, '--strip-components=1', '-C', `${directory}/upstream`]);
if (!process.argv.includes('--prepare-only')) {
  run('wasm-pack', ['build', 'tools/capture-wasm', '--target', 'web', '--out-dir', '../../src/lib/capture-decoder', '--out-name', 'capture_decoder', '--no-pack', '--no-opt', '--locked']);
  await rm(`${root}/src/lib/capture-decoder/.gitignore`, { force: true });
  await writeFile(`${root}/src/lib/capture-decoder/provenance.json`, `${JSON.stringify({ package: 'ot-pcap-processor', version: '0.9.0', sourceCommit: 'cac14d110c18d2a35928716d72bee607c5d8e67b', archiveSha256: sha256, adapter: 'tools/capture-wasm/src/lib.rs', adapterModules: ['tools/capture-wasm/src/ip_capture.rs'], manifest: 'unmodified upstream manifest; default-features=false' }, null, 2)}\n`);
}
