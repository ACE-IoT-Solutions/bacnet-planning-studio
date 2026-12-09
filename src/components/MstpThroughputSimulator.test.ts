// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import MstpThroughputSimulator from './MstpThroughputSimulator.vue';

describe('Calculator MS/TP throughput simulator', () => {
  it('shows live average latency and distinguishes idle devices from overloaded queues', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const mean = () => wrapper.get('[data-testid="mean-latency"]').text();
    expect(mean()).toMatch(/^\d+\.\d{2} ms$/);
    const latencyCells = () => wrapper.findAll('td.mstp-device-latency');
    expect(latencyCells()[0]!.text()).toBe(mean());
    expect(latencyCells()[1]!.text()).toBe('—');
    const initial = mean();
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('1');
    expect(mean()).not.toBe(initial);
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('1000');
    expect(mean()).toBe('Unbounded');
    expect(latencyCells()[0]!.text()).toBe('Unbounded');
    expect(wrapper.text()).toContain('No finite steady-state mean');
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('0');
    expect(mean()).toBe('—');
    expect(wrapper.text()).toContain('No initiated transactions to average');
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('0');
    expect(wrapper.find('[data-testid="mean-latency"]').exists()).toBe(false);
    expect(latencyCells().every(cell => cell.text() === '—')).toBe(true);
    wrapper.unmount();
  });

  it('updates results for device behavior, addresses, count, and polling demand', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const rate = () => Number(wrapper.get('[data-testid="completed-rate"]').text().replaceAll(',', ''));
    expect(rate()).toBe(20);
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('1000');
    expect(rate()).toBeGreaterThan(20);
    expect(wrapper.text()).toContain('Demand exceeds');
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('0');
    expect(wrapper.get('[role="alert"]').text()).toContain('duplicate MAC');
    expect(wrapper.find('[data-testid="completed-rate"]').exists()).toBe(false);
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('1');
    await wrapper.findAll('button').find(button => button.text() === 'All listening')!.trigger('click');
    expect(rate()).toBe(0);
    expect(wrapper.text()).toContain('Idle application traffic');
    await wrapper.get('[aria-label="Device count"]').setValue('10');
    expect(wrapper.findAll('tbody tr')).toHaveLength(10);
    expect(wrapper.get('[role="alert"]').text()).toContain('exceeds Max Master');
    wrapper.unmount();
  });

  it('loads valid scenarios and applies responder roles and frame budget overrides', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const scenario = wrapper.findAll('select')[0];
    for (const preset of ['distributed', 'sparse', 'quiet', 'supervisor']) {
      await scenario!.setValue(preset);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    }
    await wrapper.get('[aria-label="Device 2 behavior"]').setValue('responder');
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('200');
    await wrapper.get('[aria-label="Device 1 target MAC"]').setValue('200');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    const override = wrapper.get('[aria-label="Device 1 Max Info Frames override"]');
    await override.setValue('1');
    expect(wrapper.text()).toContain('Demand exceeds');
    await override.setValue('');
    expect(wrapper.text()).toContain('Configured polling demand fits');
    wrapper.unmount();
  });
});
