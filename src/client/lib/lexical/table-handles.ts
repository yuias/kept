import { $isTableCellNode } from '@lexical/table'
import { $findMatchingParent, mergeRegister } from '@lexical/utils'
import { $getNearestNodeFromDOMNode, type LexicalEditor, type NodeKey } from 'lexical'
import { mount, unmount } from 'svelte'
import TableHandle from '../../components/editor/TableHandle.svelte'
import type { CompositionGate } from './composition'
import { canMoveTableLine, isHeaderCell, moveTableLine, nearestGap, TABLE_ACTIONS, type TableAxis } from './tables'

// A press that moves less than this is a click, which opens the menu.
const DRAG_THRESHOLD = 4

const AXES = ['row', 'column'] as const

export interface TableHandlesOptions {
  editor: LexicalEditor
  gate: CompositionGate
  root: HTMLElement
  /** The positioned parent of the root, which the handles are placed in. */
  wrapper: HTMLElement
  /** Whether handles may show now. */
  allowed: () => boolean
}

export interface TableHandles {
  /** Re-places the handles, or hides them when they are no longer allowed. */
  refresh(): void
  /** Whether a row or column is being dragged. */
  dragging(): boolean
  destroy(): void
}

/**
 * A handle on the left border of the hovered row and one on the top border of the hovered
 * column. They straddle the border, because the gutter beside the first row belongs to the
 * block handle. Dragging one moves the row or column; a click or right-click opens its menu.
 */
export function createTableHandles({ editor, gate, root, wrapper, allowed }: TableHandlesOptions): TableHandles {
  type Handle = { host: HTMLElement; component: ReturnType<typeof mountHandle> }
  let handles: Record<TableAxis, Handle> | null = null
  let hovered: NodeKey | null = null
  // While a menu is open the handles stay on its cell.
  let menuOpen = false
  let cancelDrag: (() => void) | null = null

  const mountHandle = (axis: TableAxis, target: HTMLElement) =>
    mount(TableHandle, {
      target,
      props: {
        axis,
        ondrag: (event) => startDrag(axis, event),
        onaction: (action) => {
          if (hovered !== null) TABLE_ACTIONS[action](editor, gate, hovered)
        },
        onopenchange: (open) => {
          menuOpen = open
        },
      },
    })
  const createHandle = (axis: TableAxis): Handle => {
    const host = document.createElement('div')
    host.style.position = 'absolute'
    host.style.zIndex = '5'
    wrapper.append(host)
    return { host, component: mountHandle(axis, host) }
  }

  const hide = (): void => {
    hovered = null
    if (!handles) return
    for (const axis of AXES) {
      handles[axis].component.closeMenu()
      handles[axis].host.hidden = true
    }
  }

  /** The elements of a cell's table, and the part of the table that is scrolled into view. */
  const layoutOf = (key: NodeKey) => {
    const cell = editor.getElementByKey(key)
    const row = cell?.parentElement
    const table = cell?.closest('table')
    const scroller = table?.parentElement
    if (!cell || !row || !table || !scroller) return null
    const box = table.getBoundingClientRect()
    const clip = scroller.getBoundingClientRect()
    const area = root.getBoundingClientRect()
    return {
      cell,
      row,
      table,
      visible: {
        left: Math.max(box.left, clip.left),
        right: Math.min(box.right, clip.right),
        top: Math.max(box.top, area.top),
        bottom: Math.min(box.bottom, area.bottom),
      },
    }
  }

  const refresh = (): void => {
    // Hiding the pressed handle would end its pointer capture.
    if (cancelDrag) return
    const layout = hovered !== null && allowed() ? layoutOf(hovered) : null
    if (!layout) return hide()
    handles ??= { row: createHandle('row'), column: createHandle('column') }
    handles.row.component.setHeader(isHeaderCell(editor, hovered!))
    const frame = wrapper.getBoundingClientRect()
    const { visible } = layout
    const place = ({ host }: Handle, shown: boolean, x: number, y: number): void => {
      host.hidden = !shown
      host.style.left = `${x - frame.left}px`
      host.style.top = `${y - frame.top}px`
      host.style.transform = 'translate(-50%, -50%)'
    }
    // Centred on the part of the row or column that is in view.
    const row = layout.row.getBoundingClientRect()
    const [top, bottom] = [Math.max(row.top, visible.top), Math.min(row.bottom, visible.bottom)]
    place(handles.row, top < bottom, visible.left, (top + bottom) / 2)
    const column = layout.cell.getBoundingClientRect()
    const [left, right] = [Math.max(column.left, visible.left), Math.min(column.right, visible.right)]
    place(handles.column, left < right && visible.top < visible.bottom, (left + right) / 2, visible.top)
  }

  const onPointerMove = (event: PointerEvent): void => {
    const { target } = event
    if (cancelDrag || menuOpen || !(target instanceof Element)) return
    if (handles && AXES.some((axis) => handles![axis].host.contains(target))) return
    const element = root.contains(target) && allowed() ? target.closest('td, th') : null
    if (!element) return hide()
    hovered = editor.read(() => {
      const node = $getNearestNodeFromDOMNode(element)
      return node && ($findMatchingParent(node, $isTableCellNode)?.getKey() ?? null)
    })
    refresh()
  }
  const onPointerLeave = (): void => {
    if (!cancelDrag && !menuOpen) hide()
  }

  // As with the block handle: the button captures the pointer, a line shows the gap, the move
  // happens on release, and Esc is taken in the capture phase because Lexical would blur the
  // editor and the note's dialog would close otherwise.
  function startDrag(axis: TableAxis, event: PointerEvent): () => boolean {
    const key = hovered
    const layout = key !== null && !cancelDrag && allowed() ? layoutOf(key) : null
    // The header row stays first, so a press on its handle can only be a click.
    if (key === null || !layout || (axis === 'row' && isHeaderCell(editor, key))) return () => false
    const button = event.currentTarget as HTMLElement
    const isRow = axis === 'row'
    const start = isRow ? event.clientY : event.clientX
    let pointer = start
    let started = false
    let gap: number | null = null
    button.setPointerCapture(event.pointerId)

    const { table } = layout
    const index = isRow ? [...table.rows].indexOf(layout.row as HTMLTableRowElement) : (layout.cell as HTMLTableCellElement).cellIndex
    const dragged = isRow ? [layout.row] : [...table.rows].flatMap((row) => row.cells[index] ?? [])
    const line = document.createElement('div')
    line.className = isRow ? 'rich-drop-line' : 'rich-drop-line rich-drop-line-column'
    line.hidden = true

    const update = (): void => {
      const now = started ? layoutOf(key) : null
      gap = null
      line.hidden = true
      if (!now) return
      const boxes = (isRow ? [...now.table.rows] : [...(now.table.rows[0]?.cells ?? [])]).map((element) => element.getBoundingClientRect())
      if (boxes.length === 0) return
      const edges = isRow ? [boxes[0]!.top, ...boxes.map((box) => box.bottom)] : [boxes[0]!.left, ...boxes.map((box) => box.right)]
      const nearest = nearestGap(edges, pointer)
      // A drop that would change nothing shows no line.
      if (!canMoveTableLine(editor, key, axis, nearest)) return
      gap = nearest
      const { visible } = now
      const edge = edges[nearest]!
      line.hidden = isRow ? edge < visible.top - 1 || edge > visible.bottom + 1 : edge < visible.left - 1 || edge > visible.right + 1
      const frame = wrapper.getBoundingClientRect()
      line.style.top = `${(isRow ? edge : visible.top) - frame.top}px`
      line.style.left = `${(isRow ? visible.left : edge) - frame.left}px`
      if (isRow) line.style.width = `${visible.right - visible.left}px`
      else line.style.height = `${visible.bottom - visible.top}px`
    }
    const onMove = (move: PointerEvent): void => {
      pointer = isRow ? move.clientY : move.clientX
      if (!started) {
        if (Math.abs(pointer - start) < DRAG_THRESHOLD) return
        started = true
        handles?.[axis].component.closeMenu()
        for (const element of dragged) element.classList.add('rich-dragging')
        wrapper.append(line)
      }
      update()
    }
    const finish = (apply: boolean): void => {
      button.removeEventListener('pointermove', onMove)
      button.removeEventListener('pointerup', onUp)
      button.removeEventListener('pointercancel', onCancel)
      root.removeEventListener('scroll', update, true)
      document.removeEventListener('keydown', onEscape, true)
      if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId)
      line.remove()
      for (const element of dragged) element.classList.remove('rich-dragging')
      cancelDrag = null
      if (!started) return
      const target = gap
      hide()
      if (apply && target !== null) moveTableLine(editor, gate, key, axis, target)
    }
    const onUp = (): void => finish(true)
    const onCancel = (): void => finish(false)
    const onEscape = (press: KeyboardEvent): void => {
      if (press.key !== 'Escape' || !started) return
      press.preventDefault()
      press.stopPropagation()
      finish(false)
    }
    button.addEventListener('pointermove', onMove)
    button.addEventListener('pointerup', onUp)
    button.addEventListener('pointercancel', onCancel)
    // Capture: scrolling the table sideways does not bubble.
    root.addEventListener('scroll', update, true)
    document.addEventListener('keydown', onEscape, true)
    cancelDrag = onCancel
    return () => started
  }

  const stopUpdates = mergeRegister(editor.registerUpdateListener(refresh), editor.registerEditableListener(refresh))
  wrapper.addEventListener('pointermove', onPointerMove)
  wrapper.addEventListener('pointerleave', onPointerLeave)
  root.addEventListener('compositionstart', refresh)
  root.addEventListener('scroll', refresh, true)
  window.addEventListener('resize', refresh)

  return {
    refresh,
    dragging: () => cancelDrag !== null,
    destroy() {
      cancelDrag?.()
      stopUpdates()
      wrapper.removeEventListener('pointermove', onPointerMove)
      wrapper.removeEventListener('pointerleave', onPointerLeave)
      root.removeEventListener('compositionstart', refresh)
      root.removeEventListener('scroll', refresh, true)
      window.removeEventListener('resize', refresh)
      if (!handles) return
      for (const axis of AXES) {
        void unmount(handles[axis].component)
        handles[axis].host.remove()
      }
      handles = null
    },
  }
}
