<script lang="ts">
  import { messages } from '../../lib/i18n.svelte'
  import type { TableAction } from '../../lib/lexical/tables'
  import TableMenu from './TableMenu.svelte'

  const { onaction, onfocuseditor }: { onaction: (action: TableAction) => void; onfocuseditor: () => void } = $props()

  const m = $derived(messages().editor)
  const ACTIONS: readonly TableAction[] = ['insertRowBelow', 'insertColumnRight', 'deleteRow', 'deleteColumn']

  let open = $state(false)
  let root = $state<HTMLDivElement>()

  function choose(action: TableAction): void {
    open = false
    onaction(action)
    onfocuseditor()
  }

  function close(reason: 'escape' | 'outside'): void {
    open = false
    if (reason === 'escape') onfocuseditor()
  }
</script>

<!-- mousedown is prevented so the editor keeps its focus and its caret, which the actions act on. -->
<div class="table-actions" bind:this={root} role="presentation" onmousedown={(event) => event.preventDefault()}>
  <button
    type="button"
    class="trigger"
    aria-label={m.tableActions}
    title={m.tableActions}
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2 7h12M7 3v10" />
    </svg>
  </button>
  {#if open && root}
    <TableMenu actions={ACTIONS} label={m.tableActions} {root} align="right" onaction={choose} onclose={close} />
  {/if}
</div>

<style>
  .table-actions {
    position: relative;
    display: flex;
    user-select: none;
    -webkit-user-select: none;
  }

  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    min-width: 0;
    height: 24px;
    min-height: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text-muted);
    cursor: pointer;
  }

  .trigger:hover,
  .trigger[aria-expanded='true'] {
    background: var(--surface-muted);
    color: var(--text);
  }

  @media (pointer: coarse) {
    .trigger {
      width: 32px;
      height: 32px;
    }
  }
</style>
