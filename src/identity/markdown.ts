import {
  FENCE_CLOSE_PATTERN,
  FENCE_OPEN_PATTERN,
  LIST_CODE_PADDING_THRESHOLD,
  LIST_MARKER_PATTERN,
  MARKDOWN_TAB_WIDTH,
  SKIP_LINE_BREAK_PATTERN,
} from "../constants"

const TRAILING_LINE_BREAK_PATTERN = /(?:\r\n|[\r\n\f\v\u001c\u001d\u001e\u0085\u2028\u2029])$/

/** Splits text on Python-compatible line boundaries, treating CRLF as a single break. */
export function splitLines(text: string): string[] {
  if (text.length === 0) return []
  return text.replace(TRAILING_LINE_BREAK_PATTERN, "").split(SKIP_LINE_BREAK_PATTERN)
}

/** Matches an opening CommonMark fenced code block line and returns its marker, if valid. */
export function matchOpeningFence(line: string): string | undefined {
  const match = FENCE_OPEN_PATTERN.exec(line)
  if (!match) return undefined
  const [, marker, info] = match
  if (marker[0] === "`" && info.includes("`")) return undefined
  return marker
}

/** Reports whether a line closes an active CommonMark fenced code block. */
export function isClosingFence(line: string, activeFence: string): boolean {
  const match = FENCE_CLOSE_PATTERN.exec(line)
  if (!match) return false
  const marker = match[1]
  return marker[0] === activeFence[0] && marker.length >= activeFence.length
}

function expandLeadingTabs(line: string, startColumn = 0): string {
  const leading = /^[ \t]*/.exec(line)?.[0] ?? ""
  if (!leading.includes("\t")) return line
  let column = startColumn
  let expanded = ""
  for (const ch of leading) {
    const width = ch === "\t" ? MARKDOWN_TAB_WIDTH - (column % MARKDOWN_TAB_WIDTH) : 1
    expanded += " ".repeat(width)
    column += width
  }
  return expanded + line.slice(leading.length)
}

function countLeadingSpaces(line: string): number {
  let index = 0
  while (index < line.length && line[index] === " ") index++
  return index
}

function parseListItem(
  content: string,
  containerIndent: number,
): { itemIndent: number; rest: string } | undefined {
  const match = LIST_MARKER_PATTERN.exec(content)
  if (!match) return undefined
  const markerIndent = match[1].length
  const fullPrefix = match[0]
  const rawPadding = match[2]
  const markerWidth = fullPrefix.length - markerIndent - rawPadding.length
  const markerEndColumn = containerIndent + markerIndent + markerWidth
  const expandedPadding = expandLeadingTabs(rawPadding, markerEndColumn)
  const rawPaddingWidth = expandedPadding.length
  const restAfterMarker = content.slice(markerIndent + markerWidth + rawPadding.length)
  const isEmptyOrCodePadding =
    rawPaddingWidth === 0 || rawPaddingWidth >= LIST_CODE_PADDING_THRESHOLD
  const paddingWidth = isEmptyOrCodePadding ? 1 : rawPaddingWidth
  const rest = isEmptyOrCodePadding
    ? expandedPadding.slice(paddingWidth) + restAfterMarker
    : restAfterMarker
  return { itemIndent: markerEndColumn + paddingWidth, rest }
}

/** One content unit emitted by `walkMarkdownContent`. */
export interface MarkdownContentLine {
  content: string
  inList: boolean
  isItemStart: boolean
  inFence: boolean
}

/**
 * Walks Markdown lines tracking CommonMark fenced code blocks (including fences nested
 * inside list items and same-line list openers), expanding leading tabs at tab stops.
 * Return `false` from `visit` to stop early.
 */
export function walkMarkdownContent(
  markdown: string,
  visit: (line: MarkdownContentLine) => boolean | void,
): void {
  const listIndents: number[] = []
  let activeFence: { marker: string; listIndent: number } | undefined
  for (const rawLine of splitLines(markdown)) {
    const line = expandLeadingTabs(rawLine)
    if (line.trim().length === 0) continue
    const leadingSpaces = countLeadingSpaces(line)
    if (activeFence !== undefined) {
      if (leadingSpaces >= activeFence.listIndent) {
        const inner = line.slice(activeFence.listIndent)
        if (isClosingFence(inner, activeFence.marker)) {
          activeFence = undefined
        } else if (
          visit({ content: inner, inList: listIndents.length > 0, isItemStart: false, inFence: true }) ===
          false
        ) {
          return
        }
        continue
      }
      activeFence = undefined
    }
    while (listIndents.length > 0 && leadingSpaces < listIndents[listIndents.length - 1]!) {
      listIndents.pop()
    }
    let containerIndent = listIndents[listIndents.length - 1] ?? 0
    let content = line.slice(containerIndent)
    while (true) {
      const item = parseListItem(content, containerIndent)
      if (!item) {
        const opening = matchOpeningFence(content)
        if (opening) {
          activeFence = { marker: opening, listIndent: containerIndent }
          break
        }
        if (visit({ content, inList: listIndents.length > 0, isItemStart: false, inFence: false }) === false) {
          return
        }
        break
      }
      listIndents.push(item.itemIndent)
      const opening = matchOpeningFence(item.rest)
      if (opening) {
        activeFence = { marker: opening, listIndent: item.itemIndent }
        break
      }
      const nextItem = parseListItem(item.rest, item.itemIndent)
      if (!nextItem) {
        if (visit({ content: item.rest, inList: true, isItemStart: true, inFence: false }) === false) return
        break
      }
      containerIndent = item.itemIndent
      content = item.rest
    }
  }
}
