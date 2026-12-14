import init, { decode_mstp_capture } from './capture-decoder/capture_decoder';
import wasmUrl from './capture-decoder/capture_decoder_bg.wasm?url';

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    await init({ module_or_path: wasmUrl });
    const hash = await crypto.subtle.digest('SHA-256', event.data);
    const sha256 = [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, '0')).join('');
    const decoded = JSON.parse(decode_mstp_capture(new Uint8Array(event.data)));
    self.postMessage({ decoded, sha256 });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
