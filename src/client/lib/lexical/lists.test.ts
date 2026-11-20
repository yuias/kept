import { $isListItemNode, $isListNode, $createListItemNode, $createListNode, type ListNode } from '@lexical/list'
import { marked } from 'marked'
import { $createTextNode, $getRoot, type LexicalNode } from 'lexical'
import { describe, expect, it } from 'vitest'
import { classifyRoundTrip } from './fidelity'
import { $exportMarkdown, $importMarkdown, createMarkdownEditor, roundTrip, TRANSFORMERS } from './markdown'
import { $insertMarkdown } from './placeholders'
import { createTestEditor } from './test-editor'

type Shape = [type: string, start: number, items: (string | Shape)[]]

/** Lists as nested data: type, start, and per item its text or its sublist. */
const listShape = (list: ListNode): Shape => [
  list.getListType(),
  list.getStart(),
  list.getChildren().map((item) => {
    if (!$isListItemNode(item)) throw new Error('not a list item')
    const nested = item.getFirstChild()
    return $isListNode(nested) ? listShape(nested) : item.getTextContent()
  }),
]

const shapeOf = (markdown: string): Shape[] => {
  const editor = createMarkdownEditor()
  editor.update(() => $importMarkdown(markdown), { discrete: true })
  const shapes = editor.read(() => $getRoot().getChildren().filter($isListNode).map(listShape))
  editor.dispose()
  return shapes
}

const item = (text: string, sublist?: ListNode): LexicalNode[] => [
  $createListItemNode().append($createTextNode(text)),
  ...(sublist ? [$createListItemNode().append(sublist)] : []),
]

/** Builds the lists the way the editor does, exports them, and returns the markdown and its reimported shape. */
function buildAndReload(build: () => ListNode[]): { markdown: string; built: Shape[]; reloaded: Shape[] } {
  const editor = createMarkdownEditor()
  editor.update(() => $getRoot().clear().append(...build()), { discrete: true })
  const markdown = editor.read(() => $exportMarkdown())
  const built = editor.read(() => $getRoot().getChildren().filter($isListNode).map(listShape))
  editor.dispose()
  return { markdown, built, reloaded: shapeOf(markdown) }
}

describe('nested bullet lists in the source', () => {
  // A sublist is written at its item's content column: two spaces under `- `.
  it.each(['- a\n  - b\n', '- a\n   - b\n', '- a\n    - b\n', '- a\n\t- b\n'])('reads %j as a nested list and writes two spaces', (source) => {
    expect(roundTrip(source)).toBe('- a\n  - b\n')
    expect(classifyRoundTrip(source, roundTrip(source))).not.toBe('render-different')
  })
})

describe('known differences left to the fidelity guard', () => {
  it('loses the start of a nested ordered list', () => {
    const output = roundTrip('3. a\n   1. b\n')
    expect(output).toBe('3. a\n   3. b\n')
    expect(classifyRoundTrip('3. a\n   1. b\n', output)).toBe('render-different')
  })

  it('writes the items of one list with one marker', () => {
    const output = roundTrip('* a\n+ b\n')
    expect(output).toBe('+ a\n+ b\n')
    expect(classifyRoundTrip('* a\n+ b\n', output)).toBe('render-different')
  })
})

describe('bullet markers', () => {
  it.each(['-', '*', '+'])('keeps %s on a list that is edited', (marker) => {
    const source = `${marker} a\n${marker} b\n`
    const editor = createMarkdownEditor()
    editor.update(
      () => {
        $importMarkdown(source)
        const list = $getRoot().getFirstChild() as ListNode
        list.append($createListItemNode().append($createTextNode('c')), $createListItemNode().append($createTextNode('d')))
        ;(list.getLastChild() as ReturnType<typeof $createListItemNode>).setIndent(1)
      },
      { discrete: true },
    )
    const markdown = editor.read(() => $exportMarkdown())
    editor.dispose()
    // A sublist made by indenting is a new list, written with `-`.
    expect(markdown).toBe(`${marker} a\n${marker} b\n${marker} c\n  - d\n`)
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it.each(['* a\n  + b\n', '+ a\n  * b\n  * c\n', '1. a\n   * b\n', '- a\n\n- b\n', '* a\n\n+ b\n', '* a\n* b\n\n\n+ c\n'])(
    'keeps the markers of %j',
    (source) => {
      expect(roundTrip(source)).toBe(source)
    },
  )
})

describe('lists made in the editor', () => {
  const cases: Record<string, [build: () => ListNode[], markdown: string]> = {
    'three bullet levels': [
      () => [$createListNode('bullet').append(...item('a', $createListNode('bullet').append(...item('b', $createListNode('bullet').append(...item('c'))))), ...item('d'))],
      '- a\n  - b\n    - c\n- d',
    ],
    'ordered from 5': [() => [$createListNode('number', 5).append(...item('a'), ...item('b'))], '5. a\n6. b'],
    'ordered from 0': [() => [$createListNode('number', 0).append(...item('a'), ...item('b'))], '0. a\n1. b'],
    'bullets under an ordered item': [() => [$createListNode('number', 3).append(...item('a', $createListNode('bullet').append(...item('b'))))], '3. a\n   - b'],
    'an ordered list under a bullet': [
      () => [$createListNode('bullet').append(...item('a', $createListNode('number', 4).append(...item('b'), ...item('c'))))],
      '- a\n  4. b\n  5. c',
    ],
    'nested tasks': [() => [$createListNode('check').append(...item('a', $createListNode('check').append(...item('b'))))], '- [ ] a\n  - [ ] b'],
    'empty items': [() => [$createListNode('bullet').append(...item(''), ...item('b'))], '- \n- b'],
    'a bullet list followed by an ordered list': [
      () => [$createListNode('bullet').append(...item('a')), $createListNode('number', 1).append(...item('b'))],
      '- a\n1. b',
    ],
  }

  it.each(Object.entries(cases))('%s reloads with the same structure', (_name, [build, markdown]) => {
    const result = buildAndReload(build)
    expect(result.markdown).toBe(markdown)
    expect(result.reloaded).toEqual(result.built)
    expect(roundTrip(result.markdown)).toBe(result.markdown)
  })
})

describe('list items whose text starts like a block', () => {
  const kinds = ['bullet', 'number', 'check'] as const
  const texts = ['- x', '* x', '+ x', '1. x', '1) x', '> x', '>x', '# x', '#', '```', '~~~js', '---', '--', '***', '- -', '  - x']

  const buildItems = (kind: (typeof kinds)[number], text: string): ListNode[] => [
    $createListNode(kind).append($createListItemNode(kind === 'check' ? false : undefined).append($createTextNode(text)), $createListItemNode(kind === 'check' ? false : undefined).append($createTextNode('b'))),
  ]

  describe.each(kinds)('in a %s list', (kind) => {
    it.each(texts)('keeps %j as the text of one item', (text) => {
      const { markdown, built, reloaded } = buildAndReload(() => buildItems(kind, text))
      expect(reloaded).toEqual(built)
      expect(roundTrip(markdown)).toBe(markdown)
      // GFM reads it as one list of two items with the text as typed: no nested list, quote, heading, code or rule.
      const html = marked.parse(markdown, { async: false })
      expect(html.match(/<(?:ul|ol|blockquote|hr|h\d|pre)\b/g)).toHaveLength(1)
    })
  })

  it('writes the escape once', () => {
    const write = (kind: (typeof kinds)[number], text: string) => buildAndReload(() => buildItems(kind, text)).markdown
    expect(write('bullet', '1. x')).toBe('- 1\\. x\n- b')
    expect(write('check', '1. x')).toBe('- [ ] 1\\. x\n- [ ] b')
    expect(write('number', '1. x')).toBe('1. 1\\. x\n2. b')
    expect(write('number', '1) x')).toBe('1. 1\\) x\n2. b')
    expect(write('bullet', '- x')).toBe('- \\- x\n- b')
    expect(write('bullet', '---')).toBe('- \\---\n- b')
    expect(write('check', '> x')).toBe('- [ ] \\> x\n- [ ] b')
  })

  it('leaves the task spelling of an item as typed', () => {
    const write = (kind: (typeof kinds)[number], text: string) => buildAndReload(() => buildItems(kind, text)).markdown
    expect(write('number', '[ ] x')).toBe('1. [ ] x\n2. b')
    expect(write('check', '[ ] x')).toBe('- [ ] [ ] x\n- [ ] b')
  })

  it('does not escape text that follows other text in the item', () => {
    const editor = createMarkdownEditor()
    editor.update(
      () => $getRoot().clear().append($createListNode('bullet').append($createListItemNode().append($createTextNode('a'), $createTextNode('- b').toggleFormat('bold')))),
      { discrete: true },
    )
    const markdown = editor.read(() => $exportMarkdown())
    editor.dispose()
    expect(markdown).toBe('- a**- b**')
  })
})

describe('sublists written at the content column', () => {
  it.each(['- a\n  - b\n', '1. a\n   - b\n', '- [ ] a\n  - [ ] b\n'])('keeps %j nested when inserted as markdown', (source) => {
    const test = createTestEditor()
    test.editor.update(() => $insertMarkdown(source, TRANSFORMERS), { discrete: true })
    expect(test.markdown()).toBe(source)
    test.editor.dispose()
  })

  it('reloads a sublist under a wide ordered marker', () => {
    const { markdown, built, reloaded } = buildAndReload(() => [$createListNode('number', 100).append(...item('a', $createListNode('bullet').append(...item('b'))))])
    expect(markdown).toBe('100. a\n     - b')
    expect(reloaded).toEqual(built)
    expect(roundTrip(markdown)).toBe(markdown)
  })
})
