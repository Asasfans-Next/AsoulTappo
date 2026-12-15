<script setup lang="ts">
// The back of a sealed result. It fills with the parent's --tone-fill, so the colour alone says how
// rare the front is; a band of light keeps crossing it because it is waiting to be pressed.
// Tiers below legendary bring --seal-fill, --seal-mark and --seal-rule instead (tokens.css): the rarity ladder.
// On the dealt reveal board, RevealTile sets a uniform coral --seal-fill so every sealed back stays identical.
import Icon from "../ui/Icon.vue";

defineProps<{ calm?: boolean }>();
</script>

<template>
  <span class="back" :class="{ calm }" aria-hidden="true">
    <i class="rule"></i>
    <Icon name="spark" :size="14" class="star" />
    <i class="mark"></i>
    <b class="word">RESONANCE</b>
    <i class="sheen"></i>
  </span>
</template>

<style scoped>
.back {
  position: absolute;
  inset: 0;
  display: block;
  overflow: hidden;
  border-radius: var(--radius-m);
  background: var(--seal-fill, var(--tone-fill, var(--c-500)));
  --paper: 0;
  box-shadow: inset 0 0 0 3px #fff, inset 0 1px 0 4px rgba(255, 255, 255, 0.35);
  color: var(--seal-mark, #fff);
  container-type: inline-size;
}
.rule {
  position: absolute;
  inset: 9px;
  border-radius: var(--radius-s);
  box-shadow: inset 0 0 0 1px var(--seal-rule, rgba(255, 255, 255, 0.55));
}
.star {
  position: absolute;
  right: 15px;
  top: 15px;
  width: 10cqw;
  height: auto;
  stroke-width: 0;
  fill: currentColor;
}
.mark {
  position: absolute;
  left: 22%;
  right: 22%;
  top: 50%;
  aspect-ratio: 3.172;
  background: currentColor;
  transform: translateY(-50%);
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.18));
  mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
  -webkit-mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
}
.word {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 15%;
  text-align: center;
  font: 800 max(8px, 8.5cqw)/1 var(--font-latin);
  letter-spacing: 0.16em;
  opacity: 0.85;
}
.sheen {
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 38%, rgba(255, 255, 255, 0.5) 50%, transparent 62%) 160% 0 / 260% 100% no-repeat;
  animation: back-sheen 3.2s var(--ease-in-out) infinite;
}
.calm .sheen {
  animation: none;
}

/* Under the circus look (and outside an Aulos pool draw), the sealed back turns to red velvet framed in a thin double
 * rose-gold border, centred on the circus logo above a dark filmstrip carrying RESONANCE. */
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .back {
  background: var(--velvet-band);
  box-shadow:
    inset 0 0 0 1.5px var(--rose-gold-edge),
    inset 0 0 16px rgb(20 3 6 / 0.36);
  color: var(--rose-gold-ink);
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .rule {
  inset: clamp(5px, 4cqw, 9px);
  border-radius: var(--radius-s);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rose-gold-edge) 75%, transparent);
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .star {
  right: clamp(11px, 8cqw, 18px);
  top: clamp(11px, 8cqw, 18px);
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .mark {
  left: 13%;
  right: 13%;
  top: 47%;
  aspect-ratio: 2.009;
  background: url("../assets/brand/logo-circus.webp") center / contain no-repeat;
  filter: drop-shadow(0 1px 0 rgb(70 8 16 / 0.6)) drop-shadow(0 2px 6px rgb(20 3 6 / 0.45));
  mask: none;
  -webkit-mask: none;
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .word {
  left: clamp(8px, 6.5cqw, 14px);
  right: clamp(8px, 6.5cqw, 14px);
  bottom: 11%;
  padding: clamp(7px, 5.2cqw, 11px) 4px clamp(7px, 5.2cqw, 11px) calc(4px + 0.16em);
  border-radius: 2px;
  background: linear-gradient(180deg, #2b0910, #1b0409 55%, #24070d);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--rose-gold-edge) 45%, transparent),
    inset 0 -1px 0 color-mix(in srgb, var(--rose-gold-edge) 45%, transparent),
    0 1px 3px rgb(15 2 5 / 0.45);
  color: var(--rose-gold-ink);
  font-size: max(8px, 8cqw);
  white-space: nowrap;
  opacity: 1;
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .word::before,
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .word::after {
  content: "";
  position: absolute;
  left: 4px;
  right: 4px;
  height: clamp(2px, 1.8cqw, 3.5px);
  background-image: linear-gradient(
    90deg,
    transparent 30%,
    color-mix(in srgb, var(--rose-gold-ink) 68%, transparent) 30% 70%,
    transparent 70%
  );
  background-size: clamp(6px, 4.8cqw, 9.5px) 100%;
  background-repeat: round no-repeat;
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .word::before {
  top: clamp(2.5px, 1.8cqw, 4px);
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .word::after {
  bottom: clamp(2.5px, 1.8cqw, 4px);
}
:root[data-brand="circus"]:not(:has(.reveal.night, .tile.night)) .sheen {
  background-image: linear-gradient(105deg, transparent 38%, rgb(255 224 200 / 0.24) 50%, transparent 62%);
}
@keyframes back-sheen {
  0%, 55% { background-position: 160% 0; }
  100% { background-position: -60% 0; }
}
</style>
