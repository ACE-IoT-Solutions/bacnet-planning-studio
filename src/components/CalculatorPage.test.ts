// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CalculatorPage from './CalculatorPage.vue';
import MstpThroughputSimulator from './MstpThroughputSimulator.vue';
import NumberField from './primer/PrimerNumberField.vue';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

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
    const interval = wrapper.findAllComponents(NumberField).find(field => field.props('label') === 'Scheduler 1 interval seconds')!.get('input');
    await interval.setValue('0.5');
    await modeButtons[0]!.trigger('click');
    expect(ipInput.isVisible()).toBe(true);
    expect((ipInput.element as HTMLInputElement).value).toBe('10.0.0.10');
    await modeButtons[1]!.trigger('click');
    expect(Number((interval.element as HTMLInputElement).value)).toBe(0.5);
    expect(wrapper.get('[data-testid="completed-rate"]').text()).toBe('14.00');
    wrapper.unmount();
  });
});
