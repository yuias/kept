<script lang="ts">
  import { messages } from '../../lib/i18n.svelte'
  import type { PasteOption } from '../../lib/lexical/url-paste'

  const {
    subscribe,
    onlink,
    oncard,
    onhover,
  }: {
    subscribe: (listener: (active: PasteOption) => void) => () => void
    onlink: () => void
    oncard: () => void
    onhover: (option: PasteOption) => void
  } = $props()

  const m = $derived(messages().editor)

  let active = $state<PasteOption>('link')
  $effect(() => subscribe((next) => (active = next)))
</script>

<!-- mousedown is prevented so the editor keeps its focus until the click lands; the keys reach the editor. -->
<div class="paste-choice" role="listbox" tabindex="-1" aria-label={m.pasteAsLabel} aria-orientation="horizontal">
  <button
    type="button"
    role="option"
    tabindex="-1"
    aria-selected={active === 'link'}
    onmousedown={(event) => event.preventDefault()}
    onmouseenter={() => onhover('link')}
    onclick={onlink}>{m.pasteAsLink}</button
  >
  <button
    type="button"
    role="option"
    tabindex="-1"
    aria-selected={active === 'card'}
    onmousedown={(event) => event.preventDefault()}
    onmouseenter={() => onhover('card')}
    onclick={oncard}>{m.pasteAsCard}</button
  >
</div>

<style>
  .paste-choice {
    display: flex;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.15);
  }

  button {
    min-width: 0;
    min-height: 0;
    padding: 4px 10px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 0.9em;
    cursor: pointer;
  }

  button[aria-selected='true'] {
    background: var(--surface-muted);
  }
</style>
