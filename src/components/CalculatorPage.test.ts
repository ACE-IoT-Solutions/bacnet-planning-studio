// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import CalculatorPage from './CalculatorPage.vue';
import MstpThroughputSimulator from './MstpThroughputSimulator.vue';

describe('Calculator modes', () => {
  it('preserves subnet and MS/TP inputs while switching calculators', async () => {
    const wrapper = mount(CalculatorPage, { attachTo: document.body });
    const ipInput = wrapper.get('input[placeholder="e.g. 192.168.0.5"]');
    await ipInput.setValue('10.0.0.10');
    const modeButtons = wrapper.get('[aria-label="Calculator mode"]').findAll('button');
    expect(modeButtons[0]!.attributes('aria-pressed')).toBe('true');
    expect(wrapper.findComponent(MstpThroughputSimulator).isVisible()).toBe(false);
    await modeButtons[1]!.trigger('click');
    expect(wrapper.findComponent(MstpThroughputSimulator).isVisible()).toBe(true);
    expect(ipInput.isVisible()).toBe(false);
    await wrapper.get('[aria-label="Device 1 polling targets"]').setValue('single');
    await wrapper.get('[aria-label="Device 1 demand per second"]').setValue('5');
    await modeButtons[0]!.trigger('click');
    expect(ipInput.isVisible()).toBe(true);
    expect((ipInput.element as HTMLInputElement).value).toBe('10.0.0.10');
    await modeButtons[1]!.trigger('click');
    expect(wrapper.get('[data-testid="completed-rate"]').text()).toBe('5.00');
    wrapper.unmount();
  });
});
