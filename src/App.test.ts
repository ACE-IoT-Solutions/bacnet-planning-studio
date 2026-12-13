// @vitest-environment jsdom
import { shallowMount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App.vue';
import CalculatorPage from './components/CalculatorPage.vue';

afterEach(() => window.history.replaceState(null, '', '/'));

describe('Calculator hash routes', () => {
  it.each([
    ['#calculator', 'ip'],
    ['#calculator/subnet', 'ip'],
    ['#calculator/mstp', 'mstp'],
    ['#calculator/unknown', 'ip']
  ])('opens %s in the calculator panel', (hash, mode) => {
    window.history.replaceState(null, '', hash);
    const wrapper = shallowMount(App);
    expect(wrapper.get('#tab-calculator').attributes('aria-selected')).toBe('true');
    expect(wrapper.findComponent(CalculatorPage).props('mode')).toBe(mode);
    wrapper.unmount();
  });

  it('updates the URL on mode selection and follows history without remounting the calculator', async () => {
    window.history.replaceState(null, '', '#calculator');
    const wrapper = shallowMount(App);
    const calculator = wrapper.findComponent(CalculatorPage);
    calculator.vm.$emit('update:mode', 'mstp');
    await nextTick();
    expect(window.location.hash).toBe('#calculator/mstp');
    expect(calculator.props('mode')).toBe('mstp');
    calculator.vm.$emit('update:mode', 'ip');
    await nextTick();
    expect(window.location.hash).toBe('#calculator/subnet');
    // Hashchange is what native back/forward navigation delivers to the app.
    window.history.replaceState(null, '', '#calculator/mstp');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await nextTick();
    expect(calculator.props('mode')).toBe('mstp');
    expect(wrapper.findComponent(CalculatorPage).vm).toBe(calculator.vm);
    await wrapper.get('#tab-primer').trigger('click');
    await wrapper.get('#tab-calculator').trigger('click');
    expect(window.location.hash).toBe('#calculator');
    expect(calculator.props('mode')).toBe('ip');
    wrapper.unmount();
  });
});
