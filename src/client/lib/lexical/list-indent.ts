import { $createListItemNode, $createListNode, $isListItemNode, $isListNode, type ListItemNode, type ListNode } from '@lexical/list'
import { $findMatchingParent } from '@lexical/utils'
import { $getSelection, $isRangeSelection, COMMAND_PRIORITY_EDITOR, KEY_TAB_COMMAND, type LexicalEditor, type LexicalNode } from 'lexical'

// Lexical keeps a sublist in an item of its own (a "wrapper") right after the item it
// belongs to, so an item's children are the wrapper that follows it.

const isWrapper = (node: LexicalNode | null | undefined): boolean => $isListItemNode(node) && $isListNode(node.getFirstChild())

const childrenOf = (item: ListItemNode): ListItemNode | null => {
  const next = item.getNextSibling()
  return isWrapper(next) ? (next as ListItemNode) : null
}

/** The item whose sublist holds `item`, or null at the top level. */
const parentItemOf = (item: ListItemNode): ListItemNode | null => {
  const wrapper = item.getParent()?.getParent()
  const parent = $isListItemNode(wrapper) ? wrapper.getPreviousSibling() : null
  return $isListItemNode(parent) ? parent : null
}

/**
 * Moves `item` into the sublist of the item above, at the end. Its children keep their
 * depth and follow it as siblings, which undoes `$outdent`; a sublist of another list type
 * cannot join that list, so it stays the item's own and moves with it. An item with no
 * item above stays: nesting it would write a sublist with no parent item.
 */
function $indent(item: ListItemNode): void {
  const above = item.getPreviousSibling()
  if (!$isListItemNode(above)) return
  const children = childrenOf(item)
  let target: ListNode
  if (isWrapper(above)) {
    target = above.getFirstChild() as ListNode
  } else {
    const list = item.getParent() as ListNode
    target = $createListNode(list.getListType())
    above.insertAfter($createListItemNode().append(target))
  }
  target.append(item)
  if (!children) return
  const sublist = children.getFirstChild() as ListNode
  if (sublist.getListType() === target.getListType()) {
    target.append(...sublist.getChildren())
    children.remove()
  } else {
    target.append(children)
  }
}

/**
 * Moves `item` and its children up one level, right after its parent item. The items
 * after it in its sublist come along as its children, so none of them changes depth.
 */
function $outdent(item: ListItemNode): void {
  const list = item.getParent() as ListNode
  const wrapper = list.getParent()
  if (!wrapper || !isWrapper(wrapper)) return
  let children = childrenOf(item)
  const following = (children ?? item).getNextSiblings()
  if (following.length > 0) {
    if (!children) {
      children = $createListItemNode().append($createListNode(list.getListType()))
      item.insertAfter(children)
    }
    ;(children.getFirstChild() as ListNode).append(...following)
  }
  wrapper.insertAfter(item)
  if (children) item.insertAfter(children)
  if (list.isEmpty()) wrapper.remove()
}

/**
 * Tab nests the selected list items one level under the item above and leaves the items
 * under them at their depth; Shift+Tab lifts them one level and takes their children
 * along. List nesting is the only indent markdown stores, so outside lists Tab keeps
 * moving the focus. Lexical sends no key commands while
 * an IME composes.
 */
export function registerListIndent(editor: LexicalEditor): () => void {
  return editor.registerCommand(
    KEY_TAB_COMMAND,
    (event) => {
      const selection = $getSelection()
      if (!editor.isEditable() || !$isRangeSelection(selection)) return false
      const items = new Set<ListItemNode>()
      for (const node of selection.getNodes()) {
        const item = $findMatchingParent(node, $isListItemNode)
        if (item && !isWrapper(item)) items.add(item)
      }
      if (items.size === 0) return false
      event.preventDefault()
      if (event.shiftKey) {
        // A selected item moves with a selected ancestor, so it is not moved again.
        const moved = [...items].filter((item) => {
          for (let parent = parentItemOf(item); parent; parent = parentItemOf(parent)) if (items.has(parent)) return false
          return true
        })
        // Outdent from the last item up: lifting an earlier one first would make the later ones its children.
        moved.reverse().forEach($outdent)
      } else {
        // In document order, each item is nested after the one above it has moved.
        items.forEach($indent)
      }
      return true
    },
    COMMAND_PRIORITY_EDITOR,
  )
}
