<script lang="ts">
  import { messages } from '../../lib/i18n.svelte'
  import type { TableAction, TableAxis } from '../../lib/lexical/tables'
  import TableMenu from './TableMenu.svelte'

  const {
    axis,
    ondrag,
    onaction,
    onopenchange,
  }: {
    axis: TableAxis
    /** Called for a primary press; returns whether the press turned into a drag, once it has ended. */
    ondrag: (event: PointerEvent) => () => boolean
    onaction: (action: TableAction) => void
    onopenchange: (open: boolean) => void
  } = $props()

  const m = $derived(messages().editor)

  let root = $state<HTMLDivElement>()
  let button = $state<HTMLButtonElement>()
  let open = $state(false)
  let header = $state(false)
  let dragged = (): boolean => false

  const label = $derived(axis === 'column' ? m.tableColumnHandle : header ? m.tableHeaderHandle : m.tableRowHandle)
  const actions = $derived<readonly TableAction[]>(
    axis === 'column'
      ? ['insertColumnLeft', 'insertColumnRight', 'deleteColumn']
      : header
        ? ['insertRowBelow', 'deleteRow']
        : ['insertRowAbove', 'insertRowBelow', 'deleteRow'],
  )

  function setOpen(next: boolean): void {
    if (open === next) return
    open = next
    onopenchange(next)
  }

  export function closeMenu(): void {
    setOpen(false)
  }

  /** The header row does not move, and no row goes above it. */
  export function setHeader(next: boolean): void {
    header = next
  }

  // A native listener: the pointer has to be captured while the press is being dispatched,
  // and Svelte's delegated handlers run after it.
  $effect(() => {
    if (!button) return
    const target = button
    const press = (event: PointerEvent): void => {
      // Ctrl-click opens the context menu on macOS.
      if (event.button === 0 && !event.ctrlKey) dragged = ondrag(event)
    }
    target.addEventListener('pointerdown', press)
    return () => target.removeEventListener('pointerdown', press)
  })

  function click(event: MouseEvent): void {
    // A drag ends in a click as well.
    if (!event.ctrlKey && !dragged()) setOpen(!open)
  }

  function contextmenu(event: MouseEvent): void {
    event.preventDefault()
    setOpen(true)
  }

  function choose(action: TableAction): void {
    setOpen(false)
    onaction(action)
  }
</script>

<!-- mousedown is prevented so the editor keeps its focus and its selection while the handle is used. -->
<div class="table-handle" bind:this={root} role="presentation" onmousedown={(event) => event.preventDefault()} oncontextmenu={contextmenu}>
  <button
    type="button"
    class="grip {axis}"
    class:header={axis === 'row' && header}
    tabindex="-1"
    aria-label={label}
    title={label}
    aria-haspopup="menu"
    aria-expanded={open}
    bind:this={button}
    onclick={click}
  >
    <svg viewBox="0 0 4 14" width="4" height="14" aria-hidden="true" fill="currentColor">
      <circle cx="2" cy="3" r="1.1" />
      <circle cx="2" cy="7" r="1.1" />
      <circle cx="2" cy="11" r="1.1" />
    </svg>
  </button>
  {#if open && root}
    <TableMenu {actions} {label} {root} align="left" onaction={choose} onclose={() => setOpen(false)} />
  {/if}
</div>

<style>
  .table-handle {
    position: relative;
    display: flex;
    user-select: none;
    -webkit-user-select: none;
  }

  .grip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 10px;
    min-width: 0;
    height: 22px;
    min-height: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text-muted);
    cursor: grab;
    /* The drag is the handle's own; the browser must not scroll or select instead. */
    touch-action: none;
  }

  .grip.column {
    width: 22px;
    height: 10px;
  }

  .grip.column svg {
    transform: rotate(90deg);
  }

  .grip.header {
    cursor: pointer;
  }

  .grip:hover,
  .grip[aria-expanded='true'] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-contrast);
  }
</style>
