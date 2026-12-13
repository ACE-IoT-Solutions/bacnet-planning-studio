<template>
  <div class="appearance-control" role="group" aria-label="Appearance">
    <span aria-hidden="true">Appearance</span>
    <div class="appearance-options">
      <button v-for="option in options" :key="option.value" type="button" :aria-pressed="preference === option.value" @click="setPreference(option.value)">{{ option.label }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAppearance } from '../composables/useAppearance';
const { preference, setPreference } = useAppearance();
const options = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;
</script>

<style scoped>
.appearance-control { display: flex; flex-wrap: wrap; align-items: center; gap: .65rem; margin-top: 1rem; color: var(--ace-text-muted); font: 600 .8rem var(--ace-font-heading); }
.appearance-options { display: flex; gap: .25rem; padding: .25rem; border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); background: var(--ace-bg-elevated); }
button { min-height: 44px; padding: .45rem .8rem; border: 1px solid transparent; border-radius: var(--ace-radius-sm); background: transparent; color: var(--ace-text-muted); cursor: pointer; }
button:hover { background: var(--ace-surface-hover); color: var(--ace-text); }
button[aria-pressed="true"] { background: var(--ace-primary); border-color: var(--ace-primary-border); color: var(--ace-on-primary); }
button:focus-visible { outline: 2px solid var(--ace-focus-border); outline-offset: 2px; }
</style>
