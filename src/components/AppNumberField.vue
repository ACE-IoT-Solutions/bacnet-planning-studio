<template>
  <div class="app-number-field" @focusout="restore">
    <label :for="id">{{ label }}</label>
    <AceNumberInput :id="id" v-bind="$attrs" :model-value="draft" :min="min" :max="max" :step="step" :precision="precision" :unit="unit" :increment-label="`Increase ${label}`" :decrement-label="`Decrease ${label}`" :aria-describedby="hint ? `${id}-hint` : undefined" @update:model-value="update" />
    <small v-if="hint" :id="`${id}-hint`">{{ hint }}</small>
  </div>
</template>
<script setup lang="ts">
import { ref, useId, watch } from 'vue';
import AceNumberInput from './AceNumberInput.vue';
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ modelValue: number; label: string; min?: number; max?: number; step?: number; precision?: number; unit?: string; hint?: string }>(), { step: 1, precision: 0, unit: '', hint: '' });
const emit = defineEmits<{ 'update:modelValue': [value: number] }>();
const id = useId(), draft = ref<number | null>(props.modelValue);
watch(() => props.modelValue, value => draft.value = value);
function update(value: number | null) { draft.value = value; if (value !== null) emit('update:modelValue', value); }
function restore() { if (draft.value === null) draft.value = props.modelValue; }
</script>
<style scoped>
.app-number-field { display: grid; gap: .4rem; align-content: start; min-width: 0; }
label { color: var(--ace-text); font-size: .8rem; font-weight: 700; }
small { color: var(--ace-text-muted); font-size: .75rem; }
.app-number-field :deep(.ace-number-input) { min-width: 0; }
</style>
