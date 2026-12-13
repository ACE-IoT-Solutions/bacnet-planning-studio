import { onMounted, onUnmounted, ref } from 'vue';

export type ThemePreference = 'system' | 'light' | 'dark';
export const THEME_STORAGE_KEY = 'ace-bacnet-theme';
const valid = (value: unknown): value is ThemePreference => ['system', 'light', 'dark'].includes(value as string);

export function useAppearance() {
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const bootstrapped = document.documentElement.dataset.aceThemePreference;
  let initial: ThemePreference = valid(bootstrapped) ? bootstrapped : 'dark';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (valid(saved)) initial = saved;
  } catch { /* Appearance remains usable without storage. */ }
  const preference = ref<ThemePreference>(initial);
  function apply() {
    const theme = preference.value === 'system' ? (media?.matches === false ? 'light' : 'dark') : preference.value;
    document.documentElement.dataset.aceThemePreference = preference.value;
    document.documentElement.dataset.aceTheme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#F4F7FB' : '#11131A');
  }
  function setPreference(value: ThemePreference) {
    preference.value = value;
    apply();
    try { localStorage.setItem(THEME_STORAGE_KEY, value); } catch { /* In-memory switching still works. */ }
  }
  function syncStorage(event: StorageEvent) {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    preference.value = valid(event.newValue) ? event.newValue : 'dark';
    apply();
  }
  apply();
  onMounted(() => {
    media?.addEventListener('change', apply);
    window.addEventListener('storage', syncStorage);
  });
  onUnmounted(() => {
    media?.removeEventListener('change', apply);
    window.removeEventListener('storage', syncStorage);
  });
  return { preference, setPreference };
}
