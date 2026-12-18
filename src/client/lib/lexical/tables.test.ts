import { getExtensionDependencyFromEditor } from '@lexical/extension'
import { HistoryExtension } from '@lexical/history'
import { $createTableSelectionFrom, $isTableCellNode, $isTableNode, $isTableRowNode, type TableCellNode, type TableNode, type TableRowNode } from '@lexical/table'
import { $createParagraphNode, $createTextNode, $getNodeByKey, $getRoot, $getSelection, $setSelection, UNDO_COMMAND } from 'lexical'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorCore, type EditorCore } from './core'
import { $exportMarkdown, $rootSeams, roundTrip, TRANSFORMERS } from './markdown'
import { canMoveTableLine, cellAtCaret, isHeaderCell, moveTableLine, nearestGap, TABLE_ACTIONS, type TableAction, tableAtCaret } from './tables'

const open: EditorCore[] = []
afterEach(() => {
  for (const core of open.splice(0)) core.destroy()
  vi.useRealTimers()
})

function create(value: string) {
  const onChange = vi.fn<(markdown: string) => void>()
  const core = createEditorCore({
    value,
    readOnly: false,
    tasksToggleable: false,
    onChange,
    onPaste: () => {},
    onUnsupported: () => {},
    onEmptyChange: () => {},
  })
  open.push(core)
  // History is off without a window; the clock lets each step count as its own undo step.
  const history = getExtensionDependencyFromEditor(core.editor, HistoryExtension).output
  history.now.value = () => 0
  history.disabled.value = false
  core.editor.update(() => $getRoot().select(0, 0), { discrete: true })
  return { core, onChange }
}

const exported = (core: EditorCore): string => core.editor.read(() => $exportMarkdown(TRANSFORMERS, $rootSeams()))

const $table = (): TableNode => $getRoot().getChildren().filter($isTableNode)[0]!
const $row = (index: number): TableRowNode => $table().getChildren().filter($isTableRowNode)[index]!

/** Puts the caret in the cell at (`row`, `column`) of the first table. */
function caretIn(core: EditorCore, row: number, column: number): void {
  core.editor.update(
    () => {
      $row(row).getChildren().filter($isTableCellNode)[column]!.selectStart()
    },
    { discrete: true },
  )
}

/** Runs an action on the caret's cell, as the table button does. */
const atCaret = (action: TableAction) => (editor: EditorCore['editor'], gate: EditorCore['gate']): boolean => {
  const cell = cellAtCaret(editor)
  return cell !== null && TABLE_ACTIONS[action](editor, gate, cell)
}
const insertRowBelow = atCaret('insertRowBelow')
const insertColumnRight = atCaret('insertColumnRight')
const deleteRow = atCaret('deleteRow')
const deleteColumn = atCaret('deleteColumn')

const cellKey = (core: EditorCore, row: number, column: number): string =>
  core.editor.read(() => $row(row).getChildren().filter($isTableCellNode)[column]!.getKey())

/** Text of the node the caret is in. */
const caretText = (core: EditorCore): string | undefined => core.editor.read(() => $getSelection()?.getNodes()[0]?.getTextContent())

/** Header state and alignment of every cell, which the editor renders from. */
const cellStates = (core: EditorCore) =>
  core.editor.read(() =>
    $table().getChildren().filter($isTableRowNode).map((row) => row.getChildren().filter($isTableCellNode).map((cell) => [cell.getHeaderStyles(), cell.getFormatType()])),
  )

/** The table the user sees is the one they get after a reload. */
function expectSameAfterReload(core: EditorCore): void {
  const markdown = exported(core)
  expect(roundTrip(markdown)).toBe(markdown)
  expect(cellStates(core)).toEqual(cellStates(create(markdown).core))
}

/** Rows and columns as the export shows them: the delimiter line is not a row. */
function size(markdown: string): { rows: number; columns: number } {
  const lines = markdown.split('\n').filter((line) => line.startsWith('|'))
  return { rows: lines.length - 1, columns: lines[0]!.split(/(?<!\\)\|/).length - 2 }
}

const WITH_HEADER = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'
// An empty header row is how a table without one is stored; every row in the editor is a body row.
const HEADERLESS = '| | |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'

describe('tableAtCaret', () => {
  // It runs from focusin, which an update can fire; a committing read would freeze that update.
  it('leaves an update it runs inside uncommitted', () => {
    const { core } = create('| a |\n| --- |\n| b |')
    core.editor.update(
      () => {
        tableAtCaret(core.editor)
        $getRoot().append($createParagraphNode().append($createTextNode('after')))
      },
      { discrete: true },
    )
    expect(exported(core)).toContain('after')
  })
})

describe('table operations', () => {
  it('changes the row or column count by one, in one change and one undo step', () => {
    const operations = [
      [insertRowBelow, { rows: 3, columns: 2 }],
      [insertColumnRight, { rows: 2, columns: 3 }],
      [deleteRow, { rows: 1, columns: 2 }],
      [deleteColumn, { rows: 2, columns: 1 }],
    ] as const
    for (const [operation, expected] of operations) {
      const { core, onChange } = create('| a | b |\n| --- | --- |\n| 1 | 2 |')
      caretIn(core, 1, 0)
      onChange.mockClear()
      expect(operation(core.editor, core.gate)).toBe(true)
      expect(size(exported(core))).toEqual(expected)
      expect(onChange).toHaveBeenCalledTimes(1)
      core.editor.dispatchCommand(UNDO_COMMAND, undefined)
      expect(exported(core)).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |')
    }
  })

  it('puts the new row below the caret as a body row, also under the header', () => {
    const { core } = create(WITH_HEADER)
    caretIn(core, 0, 0)
    insertRowBelow(core.editor, core.gate)
    expect(exported(core)).toBe('| a | b |\n| --- | --- |\n|  |  |\n| 1 | 2 |\n| 3 | 4 |')
  })

  it('puts the new column right of the caret, with header cells in the header row', () => {
    const { core } = create(WITH_HEADER)
    caretIn(core, 1, 0)
    insertColumnRight(core.editor, core.gate)
    expect(exported(core)).toBe('| a |  | b |\n| --- | --- | --- |\n| 1 |  | 2 |\n| 3 |  | 4 |')
  })

  it('keeps the caret in its cell after an insert, so a delete acts on the row the user was on', () => {
    const { core } = create(WITH_HEADER)
    caretIn(core, 1, 1)
    insertColumnRight(core.editor, core.gate)
    expect(core.editor.read(() => $getSelection()?.getNodes().map((node) => node.getTextContent()))).toEqual(['2'])
    deleteRow(core.editor, core.gate)
    expect(exported(core)).toBe('| a | b |  |\n| --- | --- | --- |\n| 3 | 4 |  |')
    caretIn(core, 1, 0)
    insertRowBelow(core.editor, core.gate)
    deleteColumn(core.editor, core.gate)
    expect(exported(core)).toBe('| b |  |\n| --- | --- |\n| 4 |  |\n|  |  |')
  })

  it('keeps the header row when the only body row is deleted, and the export round-trips', () => {
    const { core } = create('| a | b |\n| --- | --- |\n| 1 | 2 |')
    caretIn(core, 1, 1)
    expect(deleteRow(core.editor, core.gate)).toBe(true)
    const markdown = exported(core)
    expect(markdown).toBe('| a | b |\n| --- | --- |')
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it('removes the table with its last row, and the caret stays usable', () => {
    const { core } = create('| a |\n| --- |')
    caretIn(core, 0, 0)
    expect(deleteRow(core.editor, core.gate)).toBe(true)
    expect(exported(core)).toBe('')
    expect(core.editor.read(() => $getRoot().getChildren().map((node) => node.getType()))).toEqual(['paragraph'])
    expect(core.editor.read(() => $getSelection()?.getNodes().map((node) => node.getType()))).toEqual(['paragraph'])
  })

  it('removes the table with its last column', () => {
    const { core } = create('| a |\n| --- |\n| 1 |')
    caretIn(core, 0, 0)
    expect(deleteColumn(core.editor, core.gate)).toBe(true)
    expect(exported(core)).toBe('')
  })

  it('returns false and changes nothing with the caret outside a table', () => {
    const { core, onChange } = create('intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
    core.editor.update(() => $getRoot().getFirstChildOrThrow().selectStart(), { discrete: true })
    const before = exported(core)
    const state = core.editor.getEditorState()
    onChange.mockClear()
    for (const operation of [insertRowBelow, insertColumnRight, deleteRow, deleteColumn]) {
      expect(operation(core.editor, core.gate)).toBe(false)
    }
    expect(exported(core)).toBe(before)
    expect(core.editor.getEditorState()).toBe(state)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('names the table holding the caret, and none elsewhere', () => {
    const { core } = create('intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
    expect(tableAtCaret(core.editor)).toBeNull()
    caretIn(core, 1, 1)
    expect(tableAtCaret(core.editor)).toBe(core.editor.read(() => $table().getKey()))
    core.editor.update(() => $setSelection(null), { discrete: true })
    expect(tableAtCaret(core.editor)).toBeNull()
  })

  it('returns false without a selection', () => {
    const { core } = create(WITH_HEADER)
    core.editor.update(() => $setSelection(null), { discrete: true })
    expect(insertRowBelow(core.editor, core.gate)).toBe(false)
    expect(exported(core)).toBe(WITH_HEADER)
  })

  it('waits out a composition', () => {
    vi.useFakeTimers()
    const { core } = create(WITH_HEADER)
    caretIn(core, 1, 0)
    core.gate.begin()
    expect(insertRowBelow(core.editor, core.gate)).toBe(true)
    expect(size(exported(core)).rows).toBe(3)
    core.gate.end()
    vi.runAllTimers()
    expect(size(exported(core)).rows).toBe(4)
  })

  it('splits a merged cell back, keeping the column count', () => {
    const { core } = create(WITH_HEADER)
    // A pasted merged cell: one cell that spans the width of the table.
    core.editor.update(
      () => {
        const row = $row(1)
        row.getLastChildOrThrow().remove()
        row.getChildren().filter($isTableCellNode)[0]!.setColSpan(2)
      },
      { discrete: true },
    )
    expect(size(exported(core)).columns).toBe(2)
    expect(core.editor.read(() => $row(1).getChildrenSize())).toBe(2)
  })
})

describe('table operations on a table without a header', () => {
  it('inserts a row and a column and keeps every row a body row', () => {
    const { core } = create(HEADERLESS)
    caretIn(core, 0, 0)
    insertRowBelow(core.editor, core.gate)
    expect(exported(core)).toBe('|  |  |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n| 3 | 4 |')
    caretIn(core, 0, 1)
    insertColumnRight(core.editor, core.gate)
    const markdown = exported(core)
    expect(markdown).toBe('|  |  |  |\n| --- | --- | --- |\n| 1 | 2 |  |\n|  |  |  |\n| 3 | 4 |  |')
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it('removes the table with its only body row, and keeps the rest when a row is left', () => {
    const only = create('| | |\n| --- | --- |\n| 1 | 2 |')
    caretIn(only.core, 0, 0)
    deleteRow(only.core.editor, only.core.gate)
    expect(exported(only.core)).toBe('')

    const { core } = create(HEADERLESS)
    caretIn(core, 0, 0)
    deleteRow(core.editor, core.gate)
    const markdown = exported(core)
    expect(markdown).toBe('|  |  |\n| --- | --- |\n| 3 | 4 |')
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it('deletes a column and round-trips', () => {
    const { core } = create(HEADERLESS)
    caretIn(core, 1, 0)
    deleteColumn(core.editor, core.gate)
    const markdown = exported(core)
    expect(markdown).toBe('|  |\n| --- |\n| 2 |\n| 4 |')
    expect(roundTrip(markdown)).toBe(markdown)
  })
})

describe('table operations and alignment', () => {
  const ALIGNED = '| a | b |\n| :-: | --: |\n| 1 | 2 |'

  it('gives a new row the alignment of its column, which survives deleting row 0', () => {
    const { core } = create(ALIGNED)
    caretIn(core, 1, 0)
    insertRowBelow(core.editor, core.gate)
    caretIn(core, 0, 0)
    deleteRow(core.editor, core.gate)
    expect(exported(core)).toBe('|  |  |\n| :---: | ---: |\n| 1 | 2 |\n|  |  |')
  })

  it('adds an unaligned column and keeps the others aligned', () => {
    const { core } = create(ALIGNED)
    caretIn(core, 1, 0)
    insertColumnRight(core.editor, core.gate)
    expect(exported(core)).toBe('| a |  | b |\n| :---: | --- | ---: |\n| 1 |  | 2 |')
  })

  it('moves the alignment with a deleted column', () => {
    const { core } = create(ALIGNED)
    caretIn(core, 1, 0)
    deleteColumn(core.editor, core.gate)
    expect(exported(core)).toBe('| b |\n| ---: |\n| 2 |')
  })
})

describe('table operations on a cell without the caret', () => {
  const ALIGNED = '| a | b |\n| :---: | ---: |\n| 1 | 2 |\n| 3 | 4 |'

  it('inserts next to the given cell and leaves the caret where it was', () => {
    const cases = [
      ['insertRowAbove', '| a | b |\n| :---: | ---: |\n| 1 | 2 |\n|  |  |\n| 3 | 4 |'],
      ['insertRowBelow', '| a | b |\n| :---: | ---: |\n| 1 | 2 |\n| 3 | 4 |\n|  |  |'],
      ['insertColumnLeft', '|  | a | b |\n| --- | :---: | ---: |\n|  | 1 | 2 |\n|  | 3 | 4 |'],
      ['insertColumnRight', '| a |  | b |\n| :---: | --- | ---: |\n| 1 |  | 2 |\n| 3 |  | 4 |'],
    ] as const
    for (const [action, expected] of cases) {
      const { core, onChange } = create(ALIGNED)
      caretIn(core, 1, 1)
      onChange.mockClear()
      expect(TABLE_ACTIONS[action](core.editor, core.gate, cellKey(core, 2, 0))).toBe(true)
      expect(exported(core)).toBe(expected)
      expect(caretText(core)).toBe('2')
      expect(onChange).toHaveBeenCalledTimes(1)
      expectSameAfterReload(core)
      core.editor.dispatchCommand(UNDO_COMMAND, undefined)
      expect(exported(core)).toBe(ALIGNED)
    }
  })

  it('deletes the row or column of the given cell and keeps a caret outside it', () => {
    const { core } = create(ALIGNED)
    caretIn(core, 1, 1)
    TABLE_ACTIONS.deleteRow(core.editor, core.gate, cellKey(core, 2, 0))
    expect(exported(core)).toBe('| a | b |\n| :---: | ---: |\n| 1 | 2 |')
    TABLE_ACTIONS.deleteColumn(core.editor, core.gate, cellKey(core, 1, 0))
    expect(exported(core)).toBe('| b |\n| ---: |\n| 2 |')
    expect(caretText(core)).toBe('2')
  })

  it('moves a caret inside the deleted row or column to a cell that is left', () => {
    for (const action of ['deleteRow', 'deleteColumn'] as const) {
      const { core } = create(ALIGNED)
      caretIn(core, 2, 1)
      TABLE_ACTIONS[action](core.editor, core.gate, cellKey(core, 2, 1))
      expect(cellAtCaret(core.editor)).not.toBeNull()
    }
  })

  it('deletes every selected row when the given cell is selected, else only its own', () => {
    const source = '| a |\n| --- |\n| 1 |\n| 2 |\n| 3 |'
    for (const [row, expected] of [[1, '| a |\n| --- |\n| 3 |'], [3, '| a |\n| --- |\n| 1 |\n| 2 |']] as const) {
      const { core } = create(source)
      const [from, to] = [cellKey(core, 1, 0), cellKey(core, 2, 0)]
      core.editor.update(
        () => $setSelection($createTableSelectionFrom($table(), $getNodeByKey(from) as TableCellNode, $getNodeByKey(to) as TableCellNode)),
        { discrete: true },
      )
      TABLE_ACTIONS.deleteRow(core.editor, core.gate, cellKey(core, row, 0))
      expect(exported(core)).toBe(expected)
    }
  })

  it('works without a selection and does not create one', () => {
    const { core } = create(ALIGNED)
    core.editor.update(() => $setSelection(null), { discrete: true })
    for (const action of ['insertRowBelow', 'insertColumnLeft', 'deleteRow', 'deleteColumn'] as const) {
      expect(TABLE_ACTIONS[action](core.editor, core.gate, cellKey(core, 1, 0))).toBe(true)
      expect(core.editor.read(() => $getSelection())).toBeNull()
    }
  })

  it('inserts no row above the header, but does above the first row of a headerless table', () => {
    const { core } = create(ALIGNED)
    expect(isHeaderCell(core.editor, cellKey(core, 0, 1))).toBe(true)
    expect(isHeaderCell(core.editor, cellKey(core, 1, 1))).toBe(false)
    expect(TABLE_ACTIONS.insertRowAbove(core.editor, core.gate, cellKey(core, 0, 0))).toBe(false)
    expect(exported(core)).toBe(ALIGNED)

    const headerless = create('|  |  |\n| :---: | --- |\n| 1 | 2 |').core
    expect(isHeaderCell(headerless.editor, cellKey(headerless, 0, 0))).toBe(false)
    expect(TABLE_ACTIONS.insertRowAbove(headerless.editor, headerless.gate, cellKey(headerless, 0, 0))).toBe(true)
    expect(exported(headerless)).toBe('|  |  |\n| :---: | --- |\n|  |  |\n| 1 | 2 |')
    expectSameAfterReload(headerless)
  })

  it('does nothing in a read-only editor or for a cell that is gone', () => {
    const { core } = create(ALIGNED)
    const key = cellKey(core, 1, 0)
    core.editor.setEditable(false)
    expect(TABLE_ACTIONS.deleteRow(core.editor, core.gate, key)).toBe(false)
    expect(moveTableLine(core.editor, core.gate, key, 'column', 2)).toBe(false)
    core.editor.setEditable(true)
    TABLE_ACTIONS.deleteRow(core.editor, core.gate, key)
    expect(TABLE_ACTIONS.deleteRow(core.editor, core.gate, key)).toBe(false)
    expect(moveTableLine(core.editor, core.gate, key, 'row', 1)).toBe(false)
  })
})

describe('moving rows and columns', () => {
  const SOURCE = '| a | b | c |\n| :---: | ---: | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |'

  it('moves a row into a gap, in one change and one undo step, and keeps the caret', () => {
    const { core, onChange } = create(SOURCE)
    caretIn(core, 1, 1)
    onChange.mockClear()
    expect(moveTableLine(core.editor, core.gate, cellKey(core, 1, 0), 'row', 4)).toBe(true)
    expect(exported(core)).toBe('| a | b | c |\n| :---: | ---: | --- |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n| 1 | 2 | 3 |')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(caretText(core)).toBe('2')
    expectSameAfterReload(core)
    core.editor.dispatchCommand(UNDO_COMMAND, undefined)
    expect(exported(core)).toBe(SOURCE)
    moveTableLine(core.editor, core.gate, cellKey(core, 3, 0), 'row', 1)
    expect(exported(core)).toBe('| a | b | c |\n| :---: | ---: | --- |\n| 7 | 8 | 9 |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |')
  })

  it('moves a column with its header and alignment', () => {
    const { core } = create(SOURCE)
    caretIn(core, 1, 1)
    moveTableLine(core.editor, core.gate, cellKey(core, 2, 0), 'column', 3)
    expect(exported(core)).toBe('| b | c | a |\n| ---: | --- | :---: |\n| 2 | 3 | 1 |\n| 5 | 6 | 4 |\n| 8 | 9 | 7 |')
    expect(caretText(core)).toBe('2')
    expectSameAfterReload(core)
    core.editor.dispatchCommand(UNDO_COMMAND, undefined)
    expect(exported(core)).toBe(SOURCE)
  })

  it('keeps the header row first', () => {
    const { core } = create(SOURCE)
    const before = core.editor.getEditorState()
    for (const gap of [0, 1, 2, 4]) expect(moveTableLine(core.editor, core.gate, cellKey(core, 0, 0), 'row', gap)).toBe(false)
    expect(moveTableLine(core.editor, core.gate, cellKey(core, 2, 0), 'row', 0)).toBe(false)
    expect(core.editor.getEditorState()).toBe(before)
  })

  it('moves any row of a headerless table, also to the top', () => {
    const { core } = create(HEADERLESS)
    moveTableLine(core.editor, core.gate, cellKey(core, 1, 0), 'row', 0)
    expect(exported(core)).toBe('|  |  |\n| --- | --- |\n| 3 | 4 |\n| 1 | 2 |')
    expectSameAfterReload(core)
  })

  it('rejects the gaps around the line itself and gaps outside the table', () => {
    const { core } = create(SOURCE)
    const allowed = (axis: 'row' | 'column') => [-1, 0, 1, 2, 3, 4, 5].filter((gap) => canMoveTableLine(core.editor, cellKey(core, 2, 1), axis, gap))
    expect(allowed('row')).toEqual([1, 4])
    expect(allowed('column')).toEqual([0, 3])
  })

  it('finds the gap nearest to the pointer', () => {
    const edges = [10, 50, 70]
    expect([0, 29, 31, 59, 61, 500].map((position) => nearestGap(edges, position))).toEqual([0, 0, 1, 1, 2, 2])
  })
})
