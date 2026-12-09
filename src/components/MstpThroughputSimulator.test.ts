// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import MstpThroughputSimulator from './MstpThroughputSimulator.vue';

describe('Calculator MS/TP throughput simulator', () => {
  it('applies queue depth and timeout controls to results and validates their ranges', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const count = (id: string) => Number(wrapper.get(`[data-testid="${id}"]`).text().replaceAll(',', ''));
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('1000');
    await wrapper.get('[aria-label="Queue depth per poller"]').setValue('1');
    expect(count('queue-peak')).toBe(1);
    expect(count('queue-rejected')).toBeGreaterThan(0);
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('1');
    expect(count('queue-timeouts')).toBeGreaterThan(0);
    expect(count('completed-rate')).toBe(0);
    expect(wrapper.get('[data-testid="mean-latency"]').text()).toBe('—');
    await wrapper.get('[aria-label="Timeout scope"]').setValue('reply');
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('100');
    expect(count('queue-timeouts')).toBe(0);
    expect(count('completed-rate')).toBeGreaterThan(0);
    await wrapper.get('[aria-label="Queue depth per poller"]').setValue('0');
    expect(wrapper.get('[role="alert"]').text()).toContain('Queue depth');
    await wrapper.get('[aria-label="Queue depth per poller"]').setValue('10');
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('0');
    expect(wrapper.get('[role="alert"]').text()).toContain('Transaction timeout');
    await wrapper.get('[aria-label="Transaction timeout"]').setValue('100');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows successful latency and reports bounded queues under overload', async () => {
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
    expect(mean()).toMatch(/^\d[\d,]*\.\d{2} ms$/);
    expect(latencyCells()[0]!.text()).toBe(mean());
    expect(Number(wrapper.get('[data-testid="queue-rejected"]').text().replaceAll(',', ''))).toBeGreaterThan(0);
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('0');
    expect(mean()).toBe('—');
    expect(wrapper.text()).toContain('no successful completions shows —');
    await wrapper.get('[aria-label="Device 2 MAC"]').setValue('0');
    expect(wrapper.find('[data-testid="mean-latency"]').exists()).toBe(false);
    expect(latencyCells().every(cell => cell.text() === '—')).toBe(true);
    wrapper.unmount();
  });

  it('updates results for device behavior, addresses, count, and polling demand', async () => {
    const wrapper = mount(MstpThroughputSimulator);
    const rate = () => Number(wrapper.get('[data-testid="completed-rate"]').text().replaceAll(',', ''));
    expect(rate()).toBeCloseTo(20, 0);
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('1000');
    expect(rate()).toBeGreaterThan(0);
    expect(Number(wrapper.get('[data-testid="queue-rejected"]').text().replaceAll(',', ''))).toBeGreaterThan(0);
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
