// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import MstpSchedulerEditor from './MstpSchedulerEditor.vue';
import { createMstpScheduler } from '../lib/mstp-schedulers';
import { groupCaptureSchedule } from '../lib/mstp-workload-groups';
import type { MstpTrafficDevice } from '../lib/mstp-throughput';

describe('capture workload group controls', () => {
  it('lazily opens editable members, toggles the whole family and ungroups without deleting schedules', async () => {
    const devices: MstpTrafficDevice[] = [1,2].map(id => ({ id, mac: id, name: `Device ${id}`, role: 'poller', pollsPerSecond: 0, maxInfoFrames: 1, targetMac: id === 1 ? 2 : 1 }));
    const schedulers = [createMstpScheduler(1,1), createMstpScheduler(2,2)];
    schedulers.forEach(s => groupCaptureSchedule(s, devices));
    const editor = mount(MstpSchedulerEditor, { props: { schedulers, devices } });
    expect(editor.findAll('.scheduler-group')).toHaveLength(1);
    expect(editor.findAll('.scheduler-card:not(.scheduler-group)')).toHaveLength(0);
    const details = editor.get('.scheduler-group details');
    (details.element as HTMLDetailsElement).open = true;
    await details.trigger('toggle');
    expect(editor.findAll('.scheduler-card:not(.scheduler-group)')).toHaveLength(2);
    await editor.get('.scheduler-group > .scheduler-heading input[role="switch"]').setValue(false);
    expect(schedulers.every(s => !s.enabled)).toBe(true);
    await editor.get('.scheduler-group > .scheduler-heading input[role="switch"]').setValue(true);
    expect(schedulers.every(s => s.enabled)).toBe(true);
    const ungroup = editor.findAll('button').find(b => b.text() === 'Ungroup into individual schedules')!;
    await ungroup.trigger('click');
    expect(editor.findAll('.scheduler-group')).toHaveLength(0);
    expect(editor.findAll('.scheduler-card')).toHaveLength(2);
    expect(schedulers).toHaveLength(2);
    editor.unmount();
  });
});
