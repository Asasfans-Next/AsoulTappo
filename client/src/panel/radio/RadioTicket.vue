<script setup lang="ts">
// A ticket of the radio, lying on its side: the face with what was sung where (the kind of recording, the title, the
// members), a perforation, and the stub with the date in large figures. A real object: white paper on the default look;
// on the dark looks, where white glares, graphite printed in coral, lit faintly from a corner and along its top edge as
// the night bands are (tokens.css); on the circus look, a warm-ivory admission ticket with a velvet stub, rose-gold
// lettering, perforation and hairline. With a seed it slants a little and is set straight under the pointer. The default
// slot adds to the face; the `stub` slot replaces the date.
import { computed } from "vue";
import CoverCard from "./CoverCard.vue";
import { radioTilt } from "./tilt";

const props = defineProps<{
  title: string;
  cover?: string | null;
  kind?: string;
  /** The line under the title (the members, the session). */
  sub?: string;
  /** "YYYY-MM-DD". */
  date?: string;
  seed?: string | number;
}>();

const day = computed(() => props.date?.slice(5, 10).replace("-", ".") ?? "");
const year = computed(() => props.date?.slice(0, 4) ?? "");
const tilt = computed(() => (props.seed == null ? "0deg" : radioTilt(props.seed)));
</script>

<template>
  <article class="radio-ticket" :class="{ tilted: seed != null }" :style="{ '--tilt': tilt }">
    <CoverCard v-if="cover" class="cover" :url="cover" :seed="seed" size="sm" :ratio="1" />
    <div class="face">
      <span v-if="kind" class="kind">{{ kind }}</span>
      <h5 class="title" :title="title">{{ title }}</h5>
      <p v-if="sub" class="sub">{{ sub }}</p>
      <slot />
    </div>
    <i class="perf" aria-hidden="true"></i>
    <div class="stub">
      <slot name="stub">
        <b v-if="day" class="day">{{ day }}</b>
        <span v-if="year" class="year">{{ year }}</span>
      </slot>
    </div>
  </article>
</template>

<style scoped>
/* The bites sit on the perforation, at the top and the bottom edge. */
.radio-ticket {
  --stub-w: 72px;
  --bite: 6px;
  position: relative;
  display: flex;
  box-sizing: border-box;
  min-height: 84px;
  border-radius: var(--radius-m);
  background:
    radial-gradient(140% 90% at 0 0, color-mix(in srgb, var(--c-100) 75%, transparent), transparent 62%),
    var(--surface);
  --paper: 1;
  color: var(--ink);
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.1)) drop-shadow(0 6px 9px rgba(var(--shadow-rgb), 0.09));
  -webkit-mask:
    radial-gradient(circle at calc(100% - var(--stub-w)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--stub-w)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at calc(100% - var(--stub-w)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--stub-w)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
:root[data-theme="aulos"] .radio-ticket {
  background:
    radial-gradient(140% 90% at 0 0, rgb(255 132 92 / 0.12), transparent 62%),
    linear-gradient(180deg, #302F36, #26252B);
  box-shadow: inset 0 1px 0 rgb(255 178 122 / 0.22);
  filter: drop-shadow(0 1px 1px rgb(0 0 0 / 0.35)) drop-shadow(0 6px 10px rgb(0 0 0 / 0.3));
}
:root[data-theme="aulos"] .kind {
  background: rgb(255 178 122 / 0.14);
}
:root[data-theme="aulos"] .perf {
  background: radial-gradient(circle, rgb(255 178 122 / 0.5) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
:root[data-theme="aulos"] .stub {
  background: rgb(255 255 255 / 0.03);
}
:root[data-theme="circus"] .radio-ticket {
  background:
    radial-gradient(140% 90% at 0 0, color-mix(in srgb, var(--c-100) 55%, transparent), transparent 62%),
    var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.14)) drop-shadow(0 6px 10px rgba(var(--c-900-rgb), 0.12));
}
:root[data-theme="circus"] .kind {
  background: var(--c-100);
  color: var(--coral-ink);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .perf {
  z-index: 1;
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
:root[data-theme="circus"] .stub {
  background: var(--velvet-band);
  --paper: 0;
  border-radius: 0 var(--radius-m) var(--radius-m) 0;
  box-shadow:
    inset 0 1px 0 var(--rose-gold-edge),
    inset 0 -1px 0 var(--rose-gold-edge),
    inset -1px 0 0 var(--rose-gold-edge),
    var(--velvet-band-rim);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .day {
  background: var(--rose-gold);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
:root[data-theme="circus"] .year {
  color: var(--rose-gold-ink);
}
.radio-ticket.tilted {
  rotate: var(--tilt);
  transition: rotate var(--dur-fast) var(--ease-out), translate var(--dur-fast) var(--ease-out);
}
.radio-ticket.tilted:hover,
:is(:hover, :focus-visible) > .radio-ticket.tilted {
  rotate: 0deg;
  translate: 0 -3px;
}
p, h5 {
  margin: 0;
}
.cover {
  flex: none;
  align-self: center;
  width: 52px;
  margin-left: 10px;
}
.face {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding: 10px 12px;
}
.kind {
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--c-100);
  color: var(--coral-ink);
  font: 800 var(--fs-caption)/1 var(--font);
  white-space: nowrap;
}
.title {
  max-width: 100%;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font: 800 var(--fs-body)/1.35 var(--font);
  word-break: break-all;
}
.cover + .face .title {
  -webkit-line-clamp: 1;
  line-clamp: 1;
}
.sub {
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font: 700 var(--fs-caption)/1.2 var(--font);
  color: var(--ink-2);
}
/* A column of holes from bite to bite. */
.perf {
  position: absolute;
  top: calc(var(--bite) + 4px);
  bottom: calc(var(--bite) + 4px);
  right: var(--stub-w);
  width: 3px;
  margin-right: -1.5px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
.stub {
  flex: none;
  width: var(--stub-w);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 6px;
  background: color-mix(in srgb, var(--c-50) 70%, transparent);
}
.day {
  font: 800 24px/1 var(--font-latin);
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.year {
  font: 800 var(--fs-caption)/1 var(--font-latin);
  letter-spacing: 0.08em;
  color: var(--ink-3);
}
@media (prefers-reduced-motion: reduce) {
  .radio-ticket.tilted { transition: none; }
}
</style>
