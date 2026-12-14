<template>
  <div class="mstp-metric" :data-tone="tone">
    <span class="mstp-metric__label">{{ label }}</span>
    <strong :data-testid="testId">{{ value }}</strong>
    <AceBadge v-if="tone === 'bad'" tone="danger" class="mstp-metric__status"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m9 9 6 6m0-6-6 6" /></svg>{{ status }}</AceBadge>
    <span v-else class="mstp-metric__status"><svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="tone === 'good'" d="m5 12 4 4L19 6" /><path v-else-if="tone === 'warning'" d="M12 8v5m0 3h.01M12 3 2 21h20Z" /><path v-else d="M12 11v6m0-10h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" /></svg>{{ status }}</span>
    <small>{{ hint }}</small>
  </div>
</template>
<script setup lang="ts">
import AceBadge from './AceBadge.vue';
withDefaults(defineProps<{ label: string; value: string; tone?: 'neutral' | 'good' | 'warning' | 'bad'; status: string; hint?: string; testId?: string }>(), { tone: 'neutral', hint: '' });
</script>
<style scoped>
.mstp-metric { --metric-color: var(--ace-text); display: grid; gap: .45rem; align-content: start; padding: 1rem; background: var(--ace-bg-elevated); border: 1px solid var(--ace-border); border-top: 3px solid var(--ace-border-strong); border-radius: var(--ace-radius-md); }
.mstp-metric[data-tone="good"] { --metric-color: var(--ace-success-text); border-top-color: var(--ace-success-border); }
.mstp-metric[data-tone="warning"] { --metric-color: var(--ace-warning-text); border-top-color: var(--ace-warning-border); }
.mstp-metric[data-tone="bad"] { --metric-color: var(--ace-danger-text); border-top-color: var(--ace-danger-border); }
.mstp-metric__label, small { color: var(--ace-text-muted); font-size: .75rem; }
strong { color: var(--metric-color); font: 600 clamp(1.1rem, 2vw, 1.5rem) var(--font-mono); overflow-wrap: anywhere; }
.mstp-metric__status { display: flex; align-items: center; gap: .4rem; color: var(--metric-color); font-size: .75rem; font-weight: 650; }
.mstp-metric__status.ace-badge { justify-self: start; max-width: 100%; line-height: 1.35; }
svg { width: 1rem; height: 1rem; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
</style>
