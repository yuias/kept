<script lang="ts">
  import { messages } from '../../lib/i18n.svelte'
  import type { TableAction } from '../../lib/lexical/tables'

  const {
    actions,
    label,
    root,
    align,
    onaction,
    onclose,
  }: {
    actions: readonly TableAction[]
    label: string
    /** The positioned element around the menu and its trigger; a press inside it does not close the menu. */
    root: HTMLElement
    align: 'left' | 'right'
    onaction: (action: TableAction) => void
    onclose: (reason: 'escape' | 'outside') => void
  } = $props()

  const m = $derived(messages().editor)
  const LABELS = {
    insertRowAbove: 'tableInsertRowAbove',
    insertRowBelow: 'tableInsertRow',
    insertColumnLeft: 'tableInsertColumnLeft',
    insertColumnRight: 'tableInsertColumn',
    deleteRow: 'tableDeleteRow',
    deleteColumn: 'tableDeleteColumn',
  } as const satisfies Record<TableAction, string>

  let menu = $state<HTMLDivElement>()
  // The trigger follows the table, so it can sit near any edge of the dialog; the menu
  // starts out below it.
  let flip = $state({ side: false, up: false })

  $effect(() => {
    if (!menu) return
    const box = menu.getBoundingClientRect()
    const trigger = root.getBoundingClientRect()
    const bounds = root.closest('dialog')?.getBoundingClientRect()
    const edges = { left: bounds?.left ?? 0, right: bounds?.right ?? innerWidth, top: bounds?.top ?? 0, bottom: bounds?.bottom ?? innerHeight }
    flip = {
      side: align === 'right' ? box.left < edges.left : box.right > edges.right,
      up: box.bottom > edges.bottom && trigger.top - edges.top > box.height,
    }
  })

  // Esc and an outside press are handled here, in the capture phase: Lexical would blur the
  // editor on Esc, and the note's dialog would close unless its default is prevented. Native
  // listeners, because Svelte's delegated ones run after the ancestors'.
  $effect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onclose('escape')
    }
    const pointerdown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node && root.contains(event.target))) onclose('outside')
    }
    document.addEventListener('keydown', keydown, true)
    document.addEventListener('pointerdown', pointerdown, true)
    return () => {
      document.removeEventListener('keydown', keydown, true)
      document.removeEventListener('pointerdown', pointerdown, true)
    }
  })
</script>

<div class="menu" class:left={(align === 'left') !== flip.side} class:up={flip.up} bind:this={menu} role="menu" aria-label={label}>
  {#each actions as action (action)}
    <button type="button" role="menuitem" onclick={() => onaction(action)}>{m[LABELS[action]]}</button>
  {/each}
</div>

<style>
  .menu {
    position: absolute;
    z-index: 1;
    top: calc(100% + 4px);
    right: 0;
    display: flex;
    flex-direction: column;
    min-width: max-content;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.15);
  }

  .menu.left {
    right: auto;
    left: 0;
  }

  .menu.up {
    top: auto;
    bottom: calc(100% + 4px);
  }

  .menu button {
    min-width: 0;
    min-height: 0;
    padding: 6px 10px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 0.9em;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .menu button:hover {
    background: var(--surface-muted);
  }

  @media (pointer: coarse) {
    .menu button {
      padding: 10px 12px;
    }
  }
</style>
