<template>
  <dialog ref="dialog" class="nmap-import-dialog app-confirm-dialog" :aria-labelledby="`${id}-title`" :aria-describedby="`${id}-message`" @cancel.prevent="$emit('cancel')" @close="closed">
    <div class="pdf-export-dialog-header"><div><p class="eyebrow">REVIEW REPLACEMENT</p><h3 :id="`${id}-title`">{{ title }}</h3></div></div>
    <p :id="`${id}-message`">{{ message }}</p><slot />
    <div class="pdf-export-dialog-actions"><AppButton autofocus @click="$emit('cancel')">Cancel</AppButton><AppButton variant="danger" @click="$emit('confirm')">{{ confirmText }}</AppButton></div>
  </dialog>
</template>
<script setup lang="ts">
import { nextTick, ref, useId, watch } from 'vue';
import AppButton from './AppButton.vue';
const props = withDefaults(defineProps<{ open: boolean; title: string; message: string; confirmText?: string }>(), { confirmText: 'Replace' });
const emit = defineEmits<{ confirm: []; cancel: [] }>();
const dialog = ref<HTMLDialogElement | null>(null), id = useId();
watch(() => props.open, async open => { await nextTick(); if (props.open !== open) return; if (open && !dialog.value?.open) dialog.value?.showModal(); else if (!open && dialog.value?.open) dialog.value.close(); }, { immediate: true });
function closed() { if (props.open) emit('cancel'); }
</script>
<style scoped>
.app-confirm-dialog { max-width: 560px; }
p { color: var(--ace-text-muted); line-height: 1.6; overflow-wrap: anywhere; }
</style>
