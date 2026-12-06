import { $getRoot, KEY_TAB_COMMAND, type LexicalEditor } from 'lexical'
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

/** Puts the caret after `offset` characters of the text node whose content is `text`. */
function caret(editor: LexicalEditor, text: string, offset = 1): void {
  editor.update(() => $getRoot().getAllTextNodes().find((node) => node.getTextContent() === text)!.select(offset, offset), { discrete: true })
}

/** Selects from the start of the text node `from` to the end of `to`. */
function select(editor: LexicalEditor, from: string, to: string): void {
  editor.update(
    () => {
      const nodes = $getRoot().getAllTextNodes()
      const start = nodes.find((node) => node.getTextContent() === from)!
      const end = nodes.find((node) => node.getTextContent() === to)!
      start.select(0, 0).focus.set(end.getKey(), end.getTextContentSize(), 'text')
    },
    { discrete: true },
  )
}

/** Dispatches Tab and returns whether it was claimed and whether the default was prevented. */
function tab(editor: LexicalEditor, shiftKey = false): { handled: boolean; prevented: boolean } {
  let prevented = false
  const event = { shiftKey, preventDefault: () => void (prevented = true) } as KeyboardEvent
  let handled = false
  editor.update(() => void (handled = editor.dispatchCommand(KEY_TAB_COMMAND, event)), { discrete: true })
  return { handled, prevented }
}

describe('Tab in a list', () => {
  it.each([
    ['- a\n- b\n', '- a\n  - b\n'],
    ['1. a\n2. b\n', '1. a\n   1. b\n'],
    ['- [ ] a\n- [x] b\n', '- [ ] a\n  - [x] b\n'],
  ])('nests the item of %j under the one above, with the caret mid-text', (source, nested) => {
    const test = create(source)
    caret(test.editor, 'b')
    expect(tab(test.editor)).toEqual({ handled: true, prevented: true })
    expect(test.markdown()).toBe(nested)
    expect(tab(test.editor, true).handled).toBe(true)
    expect(test.markdown()).toBe(source)
  })

  it('nests one level per Tab, never deeper than the item above', () => {
    const test = create('- a\n- b\n')
    caret(test.editor, 'b')
    tab(test.editor)
    expect(tab(test.editor).handled).toBe(true)
    expect(test.markdown()).toBe('- a\n  - b\n')
  })

  it('leaves the first item where it is but keeps the key', () => {
    const test = create('- a\n- b\n')
    caret(test.editor, 'a')
    expect(tab(test.editor)).toEqual({ handled: true, prevented: true })
    expect(test.markdown()).toBe('- a\n- b\n')
  })

  it('keeps a top-level item on Shift+Tab', () => {
    const test = create('- a\n- b\n')
    caret(test.editor, 'b')
    expect(tab(test.editor, true).handled).toBe(true)
    expect(test.markdown()).toBe('- a\n- b\n')
  })

  it('nests every selected item', () => {
    const test = create('- a\n- b\n- c\n')
    select(test.editor, 'b', 'c')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - b\n  - c\n')
    select(test.editor, 'b', 'c')
    tab(test.editor, true)
    expect(test.markdown()).toBe('- a\n- b\n- c\n')
  })

  it('leaves the children of an item at their depth', () => {
    const test = create('- a\n- b\n  - c\n    - d\n  - e\n- f\n')
    caret(test.editor, 'b')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - b\n  - c\n    - d\n  - e\n- f\n')
    tab(test.editor, true)
    expect(test.markdown()).toBe('- a\n- b\n  - c\n    - d\n  - e\n- f\n')
  })

  it('nests an item inserted above a sublist without moving the sublist', () => {
    const test = create('- a\n- d\n  - b\n  - c\n')
    caret(test.editor, 'd')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - d\n  - b\n  - c\n')
  })

  it.each([
    ['- a\n  - b\n    - c\n', '- a\n- b\n  - c\n'],
    ['- a\n  - b\n    - c\n  - d\n', '- a\n- b\n  - c\n  - d\n'],
  ])('lifts %j with its children and the items after it', (source, lifted) => {
    const test = create(source)
    caret(test.editor, 'b')
    tab(test.editor, true)
    expect(test.markdown()).toBe(lifted)
  })

  it('joins the sublist of the item above at its end', () => {
    const test = create('- a\n  - x\n- b\n  - c\n')
    caret(test.editor, 'b')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - x\n  - b\n  - c\n')
  })

  it('keeps the list type of an item with a sublist of another type', () => {
    const test = create('1. a\n2. b\n   - c\n')
    caret(test.editor, 'b')
    tab(test.editor)
    expect(test.markdown()).toBe('1. a\n   1. b\n      - c\n')
  })

  it('nests a selected item and the items under it by one level each', () => {
    const test = create('- a\n- b\n  - x\n  - c\n')
    select(test.editor, 'b', 'c')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - b\n    - x\n    - c\n')
  })

  it('moves a selected parent and child once', () => {
    const test = create('- a\n- b\n  - c\n')
    select(test.editor, 'b', 'c')
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - b\n    - c\n')
    select(test.editor, 'b', 'c')
    tab(test.editor, true)
    expect(test.markdown()).toBe('- a\n- b\n  - c\n')
  })

  it('keeps the caret in the moved item', () => {
    const test = create('- a\n- b\n')
    caret(test.editor, 'b')
    tab(test.editor)
    tab(test.editor, true)
    tab(test.editor)
    expect(test.markdown()).toBe('- a\n  - b\n')
  })

  it('lifts a middle item of a sublist', () => {
    const test = create('- a\n  - b\n  - c\n  - d\n')
    caret(test.editor, 'c')
    tab(test.editor, true)
    // The items after it become its children, so their depth does not change.
    expect(test.markdown()).toBe('- a\n  - b\n- c\n  - d\n')
  })
})

describe('Tab outside a list', () => {
  it.each(['a\n', '# a\n', '> a\n'])('is left to the browser in %j', (source) => {
    const test = create(source)
    caret(test.editor, 'a')
    expect(tab(test.editor)).toEqual({ handled: false, prevented: false })
    expect(test.markdown()).toBe(source)
  })

  it('is left to the browser when the editor is read-only', () => {
    const test = create('- a\n- b\n')
    caret(test.editor, 'b')
    test.editor.setEditable(false)
    expect(tab(test.editor).handled).toBe(false)
    expect(test.markdown()).toBe('- a\n- b\n')
  })
})
