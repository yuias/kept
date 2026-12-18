import {
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $getTableColumnIndexFromTableCellNode,
  $getTableNodeFromLexicalNodeOrThrow,
  $getTableRowIndexFromTableCellNode,
  $insertTableColumnAtNode,
  $insertTableRowAtNode,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
  $moveTableColumn,
  $moveTableRow,
  TableCellHeaderStates,
  type TableCellNode,
  type TableNode,
  type TableRowNode,
} from '@lexical/table'
import { $findMatchingParent } from '@lexical/utils'
import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  $setSelection,
  type BaseSelection,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
  type NodeKey,
} from 'lexical'
import type { CompositionGate } from './composition'

export type TableAxis = 'row' | 'column'

export type TableAction =
  | 'insertRowAbove'
  | 'insertRowBelow'
  | 'insertColumnLeft'
  | 'insertColumnRight'
  | 'deleteRow'
  | 'deleteColumn'

function $caretCell(): TableCellNode | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) && !$isTableSelection(selection)) return null
  return $findMatchingParent(selection.anchor.getNode(), $isTableCellNode)
}

/** Key of the table cell holding the selection anchor, or null. */
export const cellAtCaret = (editor: LexicalEditor): NodeKey | null => editor.read(() => $caretCell()?.getKey() ?? null)

/**
 * Key of the table the caret is in, or null. Reads 'latest' for the same reason as
 * `formatBarState`: it runs from focusin, which can fire in the middle of an update.
 */
export const tableAtCaret = (editor: LexicalEditor): NodeKey | null =>
  editor.read('latest', () => {
    const cell = $caretCell()
    return cell ? ($findMatchingParent(cell, $isTableNode)?.getKey() ?? null) : null
  })

function $cellByKey(key: NodeKey): TableCellNode | null {
  const node = $getNodeByKey(key)
  return $isTableCellNode(node) && node.isAttached() ? node : null
}

const $cellsOf = (row: TableRowNode): TableCellNode[] => row.getChildren().filter($isTableCellNode)

/** The same test as the export's: without a header cell the first row is a body row. */
function $hasHeaderRow(table: TableNode): boolean {
  const row = table.getFirstChild()
  return $isTableRowNode(row) && $cellsOf(row).some((cell) => cell.hasHeaderState(TableCellHeaderStates.ROW))
}

/** GFM only has a header in the first row, so the header row neither moves nor gets a row above it. */
const $isHeaderRow = (cell: TableCellNode): boolean =>
  $getTableRowIndexFromTableCellNode(cell) === 0 && $hasHeaderRow($getTableNodeFromLexicalNodeOrThrow(cell))

/** Whether the cell is in the header row. */
export const isHeaderCell = (editor: LexicalEditor, cellKey: NodeKey): boolean =>
  editor.read(() => {
    const cell = $cellByKey(cellKey)
    return cell !== null && $isHeaderRow(cell)
  })

/**
 * Puts back the selection from before an operation, unless the operation deleted what it
 * was in. A selection of cells shrinks to a caret in its anchor cell, because the rectangle
 * it covers may now hold other cells.
 */
function $restoreSelection(selection: BaseSelection | null): void {
  const attached = (key: NodeKey): boolean => $getNodeByKey(key)?.isAttached() ?? false
  if ($isTableSelection(selection)) $cellByKey(selection.anchor.key)?.selectStart()
  else if ($isRangeSelection(selection)) {
    if (attached(selection.anchor.key) && attached(selection.focus.key)) $setSelection(selection)
  } else if (!$isNodeSelection(selection) || [...selection._nodes].every(attached)) $setSelection(selection)
}

/**
 * Runs `operation` on a cell. False, with the document untouched, when the editor is
 * read-only, the cell is gone, or `$allowed` rejects it. The answer is decided now;
 * the update may wait out a composition, and then checks again. One discrete update that
 * is its own undo step, so it cannot merge with typing.
 */
function runOnCell(
  editor: LexicalEditor,
  gate: CompositionGate,
  cellKey: NodeKey,
  operation: (cell: TableCellNode) => void,
  $allowed: (cell: TableCellNode) => boolean = () => true,
): boolean {
  const $target = (): TableCellNode | null => {
    const cell = editor.isEditable() ? $cellByKey(cellKey) : null
    return cell && $allowed(cell) ? cell : null
  }
  if (editor.read($target) === null) return false
  gate.run(() =>
    editor.update(
      () => {
        const cell = $target()
        if (!cell) return
        const selection = $getSelection()?.clone() ?? null
        operation(cell)
        $restoreSelection(selection)
        // Deleting the last row or column of a lone table leaves a root nothing can be typed into.
        const root = $getRoot()
        if (root.isEmpty()) root.append($createParagraphNode()).select()
      },
      { discrete: true, tag: [HISTORY_PUSH_TAG] },
    ),
  )
  return true
}

/**
 * Alignment lives on every cell but the export reads it from row 0, so a new row takes it
 * from the row it was inserted next to. Otherwise a new first row, or deleting row 0 later,
 * would drop the column alignment.
 */
function $insertRow(cell: TableCellNode, after: boolean): void {
  const row = $insertTableRowAtNode(cell, after)
  const neighbour = after ? row?.getPreviousSibling() : row?.getNextSibling()
  if (!row || !$isTableRowNode(neighbour)) return
  const formats = $cellsOf(neighbour).map((source) => source.getFormatType())
  $cellsOf(row).forEach((target, column) => void target.setFormat(formats[column] ?? ''))
}

/** The delete helpers act on the selection: the selected cells when `cell` is one of them, else `cell` alone. */
function $selectForDelete(cell: TableCellNode): void {
  const selection = $getSelection()
  if (!$isTableSelection(selection) || !selection.getNodes().some((node) => node.is(cell))) cell.selectStart()
}

/** What the table menus do to the row or column of the given cell. */
export const TABLE_ACTIONS: Record<TableAction, (editor: LexicalEditor, gate: CompositionGate, cellKey: NodeKey) => boolean> = {
  insertRowAbove: (editor, gate, key) => runOnCell(editor, gate, key, (cell) => $insertRow(cell, false), (cell) => !$isHeaderRow(cell)),
  insertRowBelow: (editor, gate, key) => runOnCell(editor, gate, key, (cell) => $insertRow(cell, true)),
  insertColumnLeft: (editor, gate, key) => runOnCell(editor, gate, key, (cell) => void $insertTableColumnAtNode(cell, false, false)),
  insertColumnRight: (editor, gate, key) => runOnCell(editor, gate, key, (cell) => void $insertTableColumnAtNode(cell, true, false)),
  deleteRow: (editor, gate, key) =>
    runOnCell(editor, gate, key, (cell) => {
      $selectForDelete(cell)
      $deleteTableRowAtSelection()
    }),
  deleteColumn: (editor, gate, key) =>
    runOnCell(editor, gate, key, (cell) => {
      $selectForDelete(cell)
      $deleteTableColumnAtSelection()
    }),
}

/**
 * Index the row or column of `cell` gets when it is dropped into `gap` (gap `i` is in front
 * of row or column `i`, the last gap is behind all of them). Null when it would stay where
 * it is or would displace the header row.
 */
function $dropIndex(cell: TableCellNode, axis: TableAxis, gap: number): number | null {
  const table = $getTableNodeFromLexicalNodeOrThrow(cell)
  const first = axis === 'row' && $hasHeaderRow(table) ? 1 : 0
  const from = axis === 'row' ? $getTableRowIndexFromTableCellNode(cell) : $getTableColumnIndexFromTableCellNode(cell)
  const count = axis === 'row' ? table.getChildrenSize() : table.getColumnCount()
  if (from < first || gap < first || gap > count) return null
  const to = gap > from ? gap - 1 : gap
  return to === from ? null : to
}

/** Whether `moveTableLine` with these arguments would change the document; the drop line shows only for those. */
export const canMoveTableLine = (editor: LexicalEditor, cellKey: NodeKey, axis: TableAxis, gap: number): boolean =>
  editor.isEditable() &&
  editor.read(() => {
    const cell = $cellByKey(cellKey)
    return cell !== null && $dropIndex(cell, axis, gap) !== null
  })

/** Moves the row or column of a cell into a gap between the others. False when nothing would change. */
export const moveTableLine = (editor: LexicalEditor, gate: CompositionGate, cellKey: NodeKey, axis: TableAxis, gap: number): boolean =>
  runOnCell(
    editor,
    gate,
    cellKey,
    (cell) => {
      const table = $getTableNodeFromLexicalNodeOrThrow(cell)
      const to = $dropIndex(cell, axis, gap)!
      if (axis === 'row') $moveTableRow(table, $getTableRowIndexFromTableCellNode(cell), to)
      else $moveTableColumn(table, $getTableColumnIndexFromTableCellNode(cell), to)
    },
    (cell) => $dropIndex(cell, axis, gap) !== null,
  )

/** Index of the gap nearest to `position`. `edges` are the client coordinates of the gaps. */
export function nearestGap(edges: readonly number[], position: number): number {
  let best = 0
  edges.forEach((edge, index) => {
    if (Math.abs(edge - position) < Math.abs(edges[best]! - position)) best = index
  })
  return best
}
