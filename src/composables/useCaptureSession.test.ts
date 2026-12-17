// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useCaptureSession } from './useCaptureSession';
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn(); terminate = vi.fn();
  constructor() { FakeWorker.instances.push(this); }
}
const file = (name: string, bytes: Promise<ArrayBuffer> = Promise.resolve(new ArrayBuffer(24))) => ({ name, size: 24, arrayBuffer: () => bytes }) as File;
beforeEach(() => { useCaptureSession().clear(); FakeWorker.instances=[]; vi.stubGlobal('Worker',FakeWorker); });
afterEach(() => { useCaptureSession().clear(); vi.unstubAllGlobals(); });
describe('shared capture analysis lifecycle',()=>{
  it('shares one decoded analysis across tools without starting another worker', async()=>{
    const a=useCaptureSession(),b=useCaptureSession();await a.read(file('one.pcap'));
    const decoded={totalPackets:2,frames:[],interfaces:[]};FakeWorker.instances[0].onmessage!({data:{decoded,sha256:'hash'}});
    expect(b.decoded.value).toBe(decoded);expect(b.filename.value).toBe('one.pcap');expect(b.sha256.value).toBe('hash');
    expect(FakeWorker.instances).toHaveLength(1);expect(a.busy.value).toBe(false);
    a.clear();expect(b.decoded.value).toBeNull();
  });
  it('ignores an older file read and stale worker callbacks after a replacement', async()=>{
    let finish!: (b:ArrayBuffer)=>void;const slow=new Promise<ArrayBuffer>(resolve=>finish=resolve);
    const session=useCaptureSession();const pending=session.read(file('slow.pcap',slow));await session.read(file('current.pcap'));
    finish(new ArrayBuffer(24));await pending;expect(FakeWorker.instances).toHaveLength(1);expect(session.filename.value).toBe('current.pcap');
    const old=FakeWorker.instances[0];await session.read(file('newest.pcap'));
    old.onmessage!({data:{decoded:{totalPackets:999},sha256:'stale'}});old.onerror!();
    expect(session.busy.value).toBe(true);expect(session.decoded.value).toBeNull();expect(session.error.value).toBe('');
    FakeWorker.instances[1].onmessage!({data:{error:'Invalid header'}});expect(session.error.value).toBe('Invalid header');expect(session.busy.value).toBe(false);
  });
  it('rejects oversized files and cancels without keeping a partial analysis',async()=>{
    const session=useCaptureSession();await session.read({...file('large.pcap'),size:65*1024*1024} as File);
    expect(FakeWorker.instances).toHaveLength(0);expect(session.error.value).toContain('64 MiB');
    await session.read(file('reading.pcap'));const worker=FakeWorker.instances[0];session.cancel();
    expect(worker.terminate).toHaveBeenCalled();expect(session.busy.value).toBe(false);
    worker.onmessage!({data:{decoded:{totalPackets:1}}});expect(session.decoded.value).toBeNull();
  });
});
