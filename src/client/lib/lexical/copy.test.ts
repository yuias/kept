import { $exportMimeTypeFromSelection } from '@lexical/clipboard'
import { $createTableSelection, $isTableCellNode, $isTableNode } from '@lexical/table'
import { $createNodeSelection, $getRoot, $getSelection, $setSelection, type LexicalEditor } from 'lexical'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestEditor, type TestEditor } from './test-editor'

const open: TestEditor[] = []
afterEach(() => {
  for (const test of open.splice(0)) test.editor.dispose()
})

function create(markdown: string): TestEditor {
  const test = createTestEditor(markdown)
  open.push(test)
  return test
}

/** Selects from `start` characters into the text node `from` to `end` characters into `to`. */
function select(editor: LexicalEditor, from: string, start: number, to: string, end: number): void {
  editor.update(
    () => {
      const nodes = $getRoot().getAllTextNodes()
      const first = nodes.find((node) => node.getTextContent() === from)!
      const last = nodes.find((node) => node.getTextContent() === to)!
      first.select(start, start).focus.set(last.getKey(), end, 'text')
    },
    { discrete: true },
  )
}

/**
 * What copying the selection puts on the clipboard as `type`, through the editor's configured
 * serializers that Lexical's copy uses.
 */
function copied(editor: LexicalEditor, type: 'text/plain' | 'text/html' | 'application/x-lexical-editor' = 'text/plain'): string | null {
  let data: string | null = null
  editor.update(() => void (data = $exportMimeTypeFromSelection(type, $getSelection())), { discrete: true })
  return data
}

describe('copy', () => {
  it('writes the whole note as its markdown on select-all', () => {
    const source = '# Title\n\n- a\n    - **b**\n- c\n\n```js\nx = 1\n```\n'
    const test = create(source)
    test.editor.update(() => void $getRoot().select(0, $getRoot().getChildrenSize()), { discrete: true })
    expect(copied(test.editor)).toBe(test.markdown())
  })

  it('writes a middle item of a nested list with its nesting', () => {
    const test = create('- a\n    - b\n    - c\n- d\n')
    select(test.editor, 'b', 0, 'c', 1)
    expect(copied(test.editor)).toBe('- b\n- c')
  })

  it('writes an item with part of its sublist nested', () => {
    const test = create('- a\n    - b\n    - c\n')
    select(test.editor, 'a', 0, 'b', 1)
    expect(copied(test.editor)).toBe('- a\n  - b')
  })

  it('writes part of a bold word with its markup', () => {
    const test = create('x **bold** y\n')
    select(test.editor, 'bold', 0, 'bold', 3)
    expect(copied(test.editor)).toBe('**bol**')
  })

  it('writes a heading and a paragraph as markdown', () => {
    const test = create('# Title\nbody\n')
    select(test.editor, 'Title', 0, 'body', 4)
    expect(copied(test.editor)).toBe('# Title\nbody')
  })

  it('writes text inside one code block as it is', () => {
    const test = create('```\na *b* `c`\n```\n')
    select(test.editor, 'a *b* `c`', 2, 'a *b* `c`', 9)
    expect(copied(test.editor)).toBe('*b* `c`')
  })

  it('writes no HTML and keeps the Lexical data, which a paste in the editor reads first', () => {
    const test = create('**a** b\n')
    select(test.editor, 'a', 0, ' b', 2)
    expect(copied(test.editor, 'text/html')).toBeNull()
    expect(copied(test.editor, 'application/x-lexical-editor')).toContain('"text":"a"')
  })

  it('writes a link and a bare URL as written', () => {
    const test = create('see [docs](https://e.example/d) and https://e.example/x now\n')
    test.editor.update(() => void $getRoot().select(0, $getRoot().getChildrenSize()), { discrete: true })
    expect(copied(test.editor)).toBe(test.markdown())
    expect(test.markdown()).toBe('see [docs](https://e.example/d) and https://e.example/x now\n')
  })

  it.each([
    ['an image', '![alt](/img/abc)\n'],
    ['a card', '@[card](https://e.example/one)\n'],
  ])('writes a selected %s as its markup', (_name, source) => {
    const test = create(`a\n${source}b\n`)
    test.editor.update(
      () => {
        const selection = $createNodeSelection()
        selection.add($getRoot().getChildAtIndex(1)!.getKey())
        $setSelection(selection)
      },
      { discrete: true },
    )
    expect(copied(test.editor)).toBe(source.trimEnd())
  })

  it('writes the selected cells of a table as a table', () => {
    const test = create('| a | b |\n| --- | --- |\n| c | d |\n')
    test.editor.update(
      () => {
        const table = $getRoot().getChildren().find($isTableNode)!
        const cells = table.getAllTextNodes().map((text) => text.getParents().find($isTableCellNode)!)
        const selection = $createTableSelection()
        selection.set(table.getKey(), cells[0]!.getKey(), cells[3]!.getKey())
        $setSelection(selection)
      },
      { discrete: true },
    )
    expect(copied(test.editor)).toBe('| a | b |\n| --- | --- |\n| c | d |')
  })

  it('writes text inside one cell as text', () => {
    const test = create('| a | b |\n| --- | --- |\n| **cd** | e |\n')
    select(test.editor, 'cd', 0, 'cd', 1)
    expect(copied(test.editor)).toBe('**c**')
  })
})
