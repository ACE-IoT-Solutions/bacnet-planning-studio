import { ref, shallowRef } from 'vue';
import type { DecodedCapture } from '../lib/mstp-capture';

// One in-memory analysis shared across tools. Raw capture bytes are never persisted.
const decoded = shallowRef<DecodedCapture | null>(null);
const filename = ref(''), sha256 = ref(''), busy = ref(false), error = ref('');
let worker: Worker | null = null, generation = 0;
function cancel() { generation++; worker?.terminate(); worker = null; busy.value = false; }
function clear() { cancel(); decoded.value = null; filename.value = ''; sha256.value = ''; error.value = ''; }
async function read(file: File) {
  clear(); const current = generation;
  filename.value = file.name;
  if (file.size > 64 * 1024 * 1024) { error.value = 'Choose a capture no larger than 64 MiB.'; return; }
  busy.value = true;
  try {
    const buffer = await file.arrayBuffer(); if (current !== generation) return;
    worker = new Worker(new URL('../lib/mstp-capture.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = event => {
      if (current !== generation) return;
      busy.value = false; worker?.terminate(); worker = null;
      if (event.data.error) { error.value = String(event.data.error); return; }
      sha256.value = event.data.sha256; decoded.value = event.data.decoded;
    };
    worker.onerror = () => { if (current !== generation) return; cancel(); error.value = 'The capture decoder could not start. Choose the file again to retry.'; };
    worker.postMessage(buffer, [buffer]);
  } catch (e) { if (current === generation) { cancel(); error.value = e instanceof Error ? e.message : String(e); } }
}
export function useCaptureSession() { return { decoded, filename, sha256, busy, error, read, clear, cancel }; }
