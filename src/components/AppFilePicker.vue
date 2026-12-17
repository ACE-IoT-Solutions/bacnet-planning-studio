<template>
  <div class="app-file-picker">
    <span :id="`${id}-label`" class="app-file-picker__label">{{ label }}</span>
    <input ref="input" type="file" hidden :accept="accept" :aria-label="label" :disabled="disabled" @change="changed">
    <div class="app-file-picker__row">
      <AppButton variant="secondary" :disabled="disabled" :aria-describedby="`${id}-label ${id}-name${description ? ` ${id}-hint` : ''}`" @click="input?.click()">{{ buttonLabel }}</AppButton>
      <span :id="`${id}-name`" class="app-file-picker__name" role="status">{{ displayedName || 'No file selected' }}</span>
    </div>
    <span v-if="description" :id="`${id}-hint`" class="app-file-picker__hint">{{ description }}</span>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import AppButton from './AppButton.vue';
const props = withDefaults(defineProps<{ label: string; accept?: string; buttonLabel?: string; fileName?: string; description?: string; disabled?: boolean }>(), { accept: '', buttonLabel: 'Choose file', description: '', disabled: false });
const emit = defineEmits<{ change: [event: Event] }>();
const id = useId(), input = ref<HTMLInputElement | null>(null), selectedName = ref('');
const displayedName = computed(() => props.fileName ?? selectedName.value);
function changed(event: Event) {
  const field = event.target as HTMLInputElement;
  if (!field.files?.length) return;
  selectedName.value = field.files[0].name;
  emit('change', event);
  field.value = ''; // Allow the same file to be selected again.
}
</script>
<style scoped>
.app-file-picker { display: grid; gap: .65rem; padding: 1rem; border: 1px solid var(--ace-control-border); border-radius: var(--ace-radius-md); background: var(--ace-control-bg); min-width: 0; }
.app-file-picker input[hidden] { display: none; }
.app-file-picker__label { color: var(--ace-text); font-size: .85rem; font-weight: 700; }
.app-file-picker__row { display: flex; align-items: center; flex-wrap: wrap; gap: .75rem; min-width: 0; }
.app-file-picker__row :deep(.btn) { flex: 0 0 auto; min-width: 0; }
.app-file-picker__name { overflow-wrap: anywhere; min-width: 0; color: var(--ace-text); font-size: .85rem; }
.app-file-picker__hint { color: var(--ace-text-muted); font-size: .8rem; line-height: 1.5; }
</style>
