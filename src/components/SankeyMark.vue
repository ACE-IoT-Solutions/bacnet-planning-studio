<template>
  <g
    :data-sankey-id="id"
    :data-sankey-kind="kind"
    :data-inspection="interaction.state(id,kind)"
    role="button"
    :tabindex="interaction.tabIndex(id)"
    :aria-label="label"
    :aria-pressed="interaction.pinned.value?.id === id"
    :aria-describedby="interaction.hovered.value?.id === id && !interaction.pinned.value ? interaction.tooltipId : undefined"
    @pointerenter="interaction.enter(id,$event)"
    @pointerleave="interaction.leave(id)"
    @focus="interaction.enter(id,$event)"
    @blur="interaction.leave(id)"
    @click="interaction.pin(id)"
  ><slot /></g>
</template>
<script setup lang="ts">
import type { useSankeyInspection } from '../composables/useSankeyInspection';
defineProps<{id:string;kind:'node'|'link';label:string;interaction:ReturnType<typeof useSankeyInspection>}>();
</script>
