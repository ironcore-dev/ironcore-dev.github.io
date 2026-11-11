<template>
  <!-- Rendered via el.innerHTML (see render()), not v-html: the SVG can be
       byte-identical to the previous render (theme switch + quick toggle back),
       and v-html skips unknown-string updates while mermaid removes the live
       SVG out-of-band during re-render. -->
  <div class="mermaid" ref="el"></div>
</template>

<script setup lang="ts">
import { onMounted, ref, useId, watch } from 'vue'
import { useData } from 'vitepress'
import type { MermaidConfig } from 'mermaid'

const props = defineProps<{
  graph: string
}>()

// Written imperatively via innerHTML; Vue only owns the div itself, we own
// its (markdown-external, mermaid-generated) contents.
const el = ref<HTMLElement>()

// Per-instance id: two components showing the same diagram on one page must
// not race over mermaid's shared temp element, which it keys by this id.
const diagramId = `mermaid-${useId()}`

// Reactive VitePress site state; isDark flips when the appearance is toggled.
const { isDark } = useData()

// Mirrors the defaults the vitepress-plugin-mermaid used: loose security allows
// <img>/fonts inside labels, startOnLoad off because we render imperatively.
// 'loose' permits script execution in labels — safe here because every diagram
// is reviewed markdown in this repo; don't reuse verbatim with untrusted sources.
const baseConfig: MermaidConfig = {
  securityLevel: 'loose',
  startOnLoad: false,
  suppressErrorRendering: true,
  flowchart: {
    // Let diagrams shrink to the content width instead of being clamped to the
    // parent, which keeps long labels inside their node boxes.
    useMaxWidth: false,
    // Default is 120, which wraps long quoted labels (e.g.
    // "Infrastructure as a Service (IaaS)") to >2 lines and lets them spill
    // out of the node rect. Widen so the rect fits the label.
    wrappingWidth: 220,
  },
}

// Race guard: stale renders bail out. Plain counter, deliberately not a ref —
// this must not trigger re-renders.
let renderSeq = 0

onMounted(render)

// graph is static in practice (markdown-generated attribute), but if it ever
// changes the rendered SVG must follow rather than silently go stale.
watch(() => props.graph, render)

// Re-render when the site theme changes so the diagram theme follows. Unlike
// a MutationObserver on <html class>, this only fires on actual appearance
// changes, not unrelated class mutations.
watch(isDark, render)

async function render(): Promise<void> {
  const seq = ++renderSeq

  let rendered: string
  try {
    // Dynamic import keeps mermaid (~2MB core; layout backends like elkjs are
    // lazy-loaded chunks of their own) out of the main bundle and out of the
    // Node SSR build (this component never runs there anyway, onMounted is
    // client-only, but the import specifier must still resolve). Failures
    // (e.g. a stale chunk URL after a redeploy) are covered by the inline error
    // display below instead of an unhandled rejection.
    const mermaid = (await import('mermaid')).default
    if (seq !== renderSeq) return // superseded by a newer render

    const config: MermaidConfig = { ...baseConfig }
    if (isDark.value) {
      config.theme = 'dark'
    }

    // Re-initializing with the same config on every render is intentional and
    // supported by mermaid v12; render() applies theme changes, there is no
    // separate "set theme" API.
    mermaid.initialize(config)

    // Note: the returned bindFunctions is intentionally dropped — callback-style
    // click handlers would not survive the string round-trip into innerHTML
    // anyway. URL-style clicks (click A "https://...") are plain SVG <a> and
    // keep working.
    rendered = (await mermaid.render(diagramId, decodeURIComponent(props.graph))).svg
  } catch (err) {
    if (seq !== renderSeq || !el.value) return
    console.error(`[mermaid] render failed:`, err)
    const escaped = String(err).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    el.value.innerHTML = `<pre class="mermaid-error">mermaid render failed: ${escaped}</pre>`
    return
  }
  if (seq !== renderSeq || !el.value) return

  el.value.innerHTML = rendered
}
</script>
