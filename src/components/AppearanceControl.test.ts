// @vitest-environment jsdom
import html from '../../index.html?raw';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppearanceControl from './AppearanceControl.vue';
import { THEME_STORAGE_KEY } from '../composables/useAppearance';

const bootstrap = html.match(/<script id="ace-theme-bootstrap">([\s\S]*?)<\/script>/)![1];
let dark = false;
let mediaChanged: (() => void) | undefined;
let wrapper: VueWrapper | undefined;
const removeListener = vi.fn();
const theme = () => document.documentElement.dataset.aceTheme;
const boot = () => window.eval(bootstrap);
const render = () => { wrapper = mount(AppearanceControl); return wrapper; };

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key: string) => saved.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { saved.set(key, value); }),
    clear: vi.fn(() => saved.clear())
  });
  localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#2a2e3c">';
  delete document.documentElement.dataset.aceTheme;
  delete document.documentElement.dataset.aceThemePreference;
  dark = false;
  mediaChanged = undefined;
  removeListener.mockClear();
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    get matches() { return dark; },
    addEventListener: (_event: string, callback: () => void) => { mediaChanged = callback; },
    removeEventListener: removeListener
  })));
});
afterEach(() => {
  wrapper?.unmount(); wrapper = undefined;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('App appearance', () => {
  it('keeps the dark default and resolves it before styles load', () => {
    boot();
    expect(theme()).toBe('dark');
    expect(html.indexOf('ace-theme-bootstrap')).toBeLessThan(html.indexOf('rel="stylesheet"'));
    expect(render().get('button:last-child').attributes('aria-pressed')).toBe('true');
  });
  it.each(['light', 'dark'] as const)('restores saved %s before mount', saved => {
    localStorage.setItem(THEME_STORAGE_KEY, saved);
    boot();
    expect(theme()).toBe(saved);
    render();
    expect(theme()).toBe(saved);
  });
  it.each([false, true])('follows System before mount and when the OS changes (dark: %s)', isDark => {
    dark = isDark;
    localStorage.setItem(THEME_STORAGE_KEY, 'system');
    boot();
    expect(theme()).toBe(isDark ? 'dark' : 'light');
    render();
    dark = !isDark;
    mediaChanged!();
    expect(theme()).toBe(isDark ? 'light' : 'dark');
  });
  it('persists explicit choices and ignores OS changes until System is selected', async () => {
    const app = render();
    await app.get('button:nth-child(2)').trigger('click');
    expect(theme()).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(app.get('button:nth-child(2)').attributes('aria-pressed')).toBe('true');
    expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe('#F4F7FB');
    dark = true; mediaChanged!();
    expect(theme()).toBe('light');
    await app.get('button:first-child').trigger('click');
    expect(theme()).toBe('dark');
    wrapper!.unmount(); wrapper = undefined;
    expect(removeListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
  it('ignores corrupt preferences and works when storage is blocked', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'unexpected');
    boot(); expect(theme()).toBe('dark');
    vi.mocked(localStorage.getItem).mockImplementation(() => { throw new Error('Blocked'); });
    vi.mocked(localStorage.setItem).mockImplementation(() => { throw new Error('Blocked'); });
    boot();
    const app = render();
    await app.get('button:nth-child(2)').trigger('click');
    expect(theme()).toBe('light');
  });
  it('syncs theme preference changes from another tab', () => {
    render();
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }));
    expect(theme()).toBe('light');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: null }));
    expect(theme()).toBe('dark');
  });
});
