// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MstpThroughputSimulator from './MstpThroughputSimulator.vue';
import NumberField from './primer/PrimerNumberField.vue';

function required(wrapper: ReturnType<typeof mount>, label: string) {
  return wrapper.findAllComponents(NumberField).find(field => field.props('label') === label)!.get('input');
}
const metricNumber = (wrapper: ReturnType<typeof mount>, id: string) => Number(wrapper.get(`[data-testid="${id}"]`).text().replaceAll(',', ''));

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: vi.fn() });
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('MS/TP scheduler and router calculator', () => {
  it('keeps the one-request/sec/device default and allows multiple typed schedules with finite runs', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    expect(wrapper.text()).toContain('7.00 requests/sec');
    expect(metricNumber(wrapper, 'completed-rate')).toBeCloseTo(7, 0);
    await wrapper.get('[aria-label="Device count"]').setValue('21');
    await wrapper.findAll('label').find(label => label.text() === 'Max Master')!.get('input').setValue('20');
    expect(wrapper.text()).toContain('20.00 requests/sec');
    await required(wrapper, 'Scheduler 1 interval seconds').setValue('2');
    expect(wrapper.text()).toContain('10.00 requests/sec');
    await wrapper.findAll('button').find(b => b.text() === 'Add ReadPropertyMultiple')!.trigger('click');
    expect(wrapper.findAll('.scheduler-card')).toHaveLength(2);
    expect(wrapper.get('[aria-label="Scheduler 2 service"]').element).toHaveProperty('value', 'read-property-multiple');
    expect(required(wrapper, 'Scheduler 2 response bytes').element).toHaveProperty('value', '128');
    await wrapper.findAll('button').find(b => b.text() === 'Add global Who-Is')!.trigger('click');
    await wrapper.get('[aria-label="Scheduler 3 runs"]').setValue('1');
    expect(wrapper.get('[data-testid="discovery-sent"]').text()).toBe('20 / 20');
    await wrapper.get('[aria-label="Remove scheduler 3"]').trigger('click');
    expect(wrapper.findAll('.scheduler-card')).toHaveLength(2);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('uses icons, status text and error tones for queue losses rather than lime success coloring', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    await required(wrapper, 'Scheduler 1 interval seconds').setValue('0.01');
    await wrapper.get('[aria-label="Queue depth per device"]').setValue('1');
    expect(metricNumber(wrapper, 'queue-rejected')).toBeGreaterThan(0);
    const rateCard = wrapper.get('[data-testid="completed-rate"]').element.closest('[data-tone]')!;
    expect(rateCard.getAttribute('data-tone')).toBe('bad');
    expect(rateCard.textContent).toContain('Requests lost or expired');
    expect(rateCard.querySelector('svg')).not.toBeNull();
    expect(wrapper.get('[data-testid="queue-rejected"]').element.closest('[data-tone]')!.getAttribute('data-tone')).toBe('bad');
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('1');
    expect(metricNumber(wrapper, 'completed-rate')).toBe(0);
    expect(metricNumber(wrapper, 'queue-timeouts')).toBeGreaterThan(0);
    expect(wrapper.get('[data-testid="mean-latency"]').text()).toBe('—');
    await wrapper.get('[aria-label="Timeout scope"]').setValue('reply');
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('100');
    expect(metricNumber(wrapper, 'completed-rate')).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('allows external sources and destinations and distinguishes router queueing from forwarding', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    expect(wrapper.get('[aria-label="Scheduler 1 source endpoint"]').element).toHaveProperty('value', 'external');
    expect(wrapper.get('[data-testid="router-load-0"]').text()).toContain('External ingress:');
    await wrapper.get('[aria-label="Device 2 behavior"]').setValue('poller');
    await wrapper.findAll('button').find(b => b.text() === 'Add ReadProperty')!.trigger('click');
    await wrapper.get('[aria-label="Scheduler 2 source endpoint"]').setValue('local');
    await wrapper.get('[aria-label="Scheduler 2 source"]').setValue('1');
    await wrapper.get('[aria-label="Scheduler 2 targets"]').setValue('external');
    await required(wrapper, 'Scheduler 2 external reply delay').setValue('20');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="router-load-0"]').text()).toMatch(/External egress: [1-9]\d* requests forwarded/);
    expect(wrapper.get('[data-testid="router-load-0"]').text()).toContain('MS/TP waiting queue:');
    await wrapper.findAll('button').find(b => b.text() === 'Add router')!.trigger('click');
    expect(wrapper.findAll('.router-load')).toHaveLength(2);
    wrapper.unmount();
  });

  it('supports idle presets, individual sources/targets, disabled schedules and invalid MAC validation', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const preset = wrapper.findAll('select')[0]!;
    for (const name of ['distributed', 'sparse', 'quiet', 'supervisor']) {
      await preset.setValue(name);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    }
    await wrapper.get('[aria-label="Scheduler 1 source endpoint"]').setValue('local');
    await wrapper.get('[aria-label="Scheduler 1 targets"]').setValue('single');
    await wrapper.get('[aria-label="Scheduler 1 target MAC"]').setValue('2');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await wrapper.get('[role="switch"]').setValue(false);
    expect(metricNumber(wrapper, 'completed-rate')).toBe(0);
    expect(wrapper.text()).toContain('No requests in sample');
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('0');
    expect(wrapper.get('[role="alert"]').text()).toContain('duplicate MAC');
    expect(wrapper.find('[data-testid="completed-rate"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('Serial configuration persistence', () => {
  it('restores the full browser draft and can reset to empty or default without losing the library', async () => {
    let wrapper = mount(MstpThroughputSimulator);
    await wrapper.get('[aria-label="Simulation name"]').setValue('Saved trunk');
    await wrapper.get('[aria-label="Trunk protocol"]').setValue('arc156');
    await wrapper.findAll('button').find(b => b.text() === 'Add bus reconfiguration')!.trigger('click');
    await wrapper.get('[aria-label="Device 2 timing profile"]').setValue('alc-m0320');
    await wrapper.findAll('button').find(b => b.text() === 'Add device profile')!.trigger('click');
    await wrapper.findAll('label').find(label => label.text() === 'Vendor')!.get('input').setValue('Commissioning vendor');
    wrapper.unmount(); // flush pending autosave
    wrapper = mount(MstpThroughputSimulator);
    expect(wrapper.get('[aria-label="Simulation name"]').element).toHaveProperty('value', 'Saved trunk');
    expect(wrapper.get('[aria-label="Trunk protocol"]').element).toHaveProperty('value', 'arc156');
    expect(wrapper.get('[aria-label="Reconfiguration 1 duration"]').element).toHaveProperty('value', '3');
    expect(wrapper.get('[aria-label="Device 2 timing profile"]').element).toHaveProperty('value', 'alc-m0320');
    const profiles = wrapper.findAll('[aria-label="Library profile"] option').length;
    await wrapper.findAll('button').find(b => b.text() === 'Start with an empty trunk')!.trigger('click');
    expect(wrapper.get('[aria-label="Device count"]').element).toHaveProperty('value', '0');
    expect(wrapper.findAll('.scheduler-card')).toHaveLength(0);
    wrapper.unmount(); wrapper = mount(MstpThroughputSimulator);
    expect(wrapper.get('[aria-label="Device count"]').element).toHaveProperty('value', '0');
    await wrapper.findAll('button').find(b => b.text() === 'Restore default scenario')!.trigger('click');
    expect(wrapper.get('[aria-label="Trunk protocol"]').element).toHaveProperty('value', 'mstp');
    expect(wrapper.get('[aria-label="Device count"]').element).toHaveProperty('value', '8');
    expect(wrapper.findAll('[aria-label="Library profile"] option')).toHaveLength(profiles);
    expect(wrapper.get('[aria-label="Library profile"]').text()).toContain('Commissioning vendor');
    wrapper.unmount();
  });
});
