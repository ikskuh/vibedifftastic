import React, { useMemo } from 'react'
import type { DiffLine as DiffLineType, LineSide } from '../types/diff'
import { getLanguageFromFilename, highlightCode } from '../utils/prism'

interface DiffLineProps {
  line: DiffLineType
  viewMode: 'unified' | 'split'
  onMouseEnter: () => void
  onMouseLeave: () => void
  onDragStart?: () => void
  isInSelection?: boolean
  isInCommentRange?: boolean
  filename: string
  wrapLines?: boolean
}

// Configuration for line types
const LINE_TYPE_CONFIG: Record<string, { class: string; codeClass: string; prefix: string }> = {
  added: { class: 'line-addition', codeClass: 'line-code-addition', prefix: '+' },
  deleted: { class: 'line-deletion', codeClass: 'line-code-deletion', prefix: '-' },
  modified: { class: '', codeClass: '', prefix: '~' },
  context: { class: '', codeClass: '', prefix: ' ' }
}

// Add Comment Button Component
const AddCommentButton = ({ onDragStart }: { onDragStart?: () => void }): React.ReactElement => (
  <button
    onMouseDown={(e) => {
      e.preventDefault()
      onDragStart?.()
    }}
    className="absolute -left-[26px] top-0 w-[22px] h-5 bg-[#0366d6] dark:bg-[#1f6feb] text-white rounded-[3px] text-base leading-5 cursor-pointer hidden group-hover:block hover:bg-[#0256c7] dark:hover:bg-[#388bfd] hover:scale-110 transition-transform p-0"
  >
    +
  </button>
)

/** Render line content with intra-line change spans highlighted. */
function renderContentWithChanges(
  side: LineSide,
  language: string,
  isDeletion: boolean
): string {
  const changes = side.changes
  if (!changes || changes.length === 0) {
    return highlightCode(side.content, language)
  }

  // Build the line with <mark> tags around changed spans, then syntax-highlight.
  // We highlight the full line first, then overlay change marks.
  // Since Prism adds HTML tags, we can't simply insert <mark> before highlighting.
  // Instead: render plain text with marker placeholders, highlight, then replace.
  //
  // Simpler approach: highlight the full line, then wrap changed character ranges
  // using DOM-level char counting (skip HTML tags).
  const highlighted = highlightCode(side.content, language)
  const bgClass = isDeletion
    ? 'line-change-deletion'
    : 'line-change-addition'

  return wrapCharRanges(highlighted, changes, bgClass)
}

function getSplitSideStyle(line: DiffLineType, side: 'lhs' | 'rhs'): {
  numClass: string
  codeClass: string
  prefix: string
  useChangeColoring: boolean
} {
  if (side === 'lhs' && line.type === 'deleted') {
    return {
      numClass: 'line-num-deletion',
      codeClass: 'line-code-deletion',
      prefix: '-',
      useChangeColoring: true,
    }
  }

  if (side === 'rhs' && line.type === 'added') {
    return {
      numClass: 'line-num-addition',
      codeClass: 'line-code-addition',
      prefix: '+',
      useChangeColoring: true,
    }
  }

  if (line.type === 'modified') {
    return {
      numClass: side === 'lhs' ? 'line-num-modified-old' : 'line-num-modified-new',
      codeClass: 'line-code-modified',
      prefix: ' ',
      useChangeColoring: side === 'lhs',
    }
  }

  return {
    numClass: '',
    codeClass: '',
    prefix: ' ',
    useChangeColoring: side === 'lhs',
  }
}

/**
 * Wrap character ranges in an HTML string, counting only text characters
 * (skipping HTML tags) to determine positions.
 */
function wrapCharRanges(
  html: string,
  ranges: { start: number; end: number }[],
  className: string
): string {
  if (ranges.length === 0) return html

  // Sort ranges by start position
  const sorted = [...ranges].sort((a, b) => a.start - b.start)

  // Walk through the HTML, counting text characters.
  // When we hit a range boundary, insert <mark> or </mark>.
  let result = ''
  let textPos = 0 // current position in the plain text
  let rangeIdx = 0
  let inMark = false
  let i = 0

  while (i < html.length) {
    // Check if we're at an HTML tag
    if (html[i] === '<') {
      // If we're inside a mark and about to enter a tag, close mark temporarily
      const tagEnd = html.indexOf('>', i)
      if (tagEnd === -1) {
        result += html.slice(i)
        break
      }
      result += html.slice(i, tagEnd + 1)
      i = tagEnd + 1
      continue
    }

    // Handle HTML entities like &amp; &lt; etc.
    let charLen = 1
    if (html[i] === '&') {
      const semiIdx = html.indexOf(';', i)
      if (semiIdx !== -1 && semiIdx - i < 10) {
        charLen = semiIdx + 1 - i
      }
    }

    // Check if we need to start a new mark
    while (rangeIdx < sorted.length && !inMark && textPos >= sorted[rangeIdx].end) {
      rangeIdx++
    }
    if (rangeIdx < sorted.length && !inMark && textPos >= sorted[rangeIdx].start && textPos < sorted[rangeIdx].end) {
      result += `<mark class="${className}">`
      inMark = true
    }

    result += html.slice(i, i + charLen)
    textPos++

    // Check if we need to end the current mark
    if (inMark && rangeIdx < sorted.length && textPos >= sorted[rangeIdx].end) {
      result += '</mark>'
      inMark = false
      rangeIdx++
    }

    i += charLen
  }

  if (inMark) {
    result += '</mark>'
  }

  return result
}

const DiffLine = React.memo(({
  line,
  viewMode,
  onMouseEnter,
  onMouseLeave,
  onDragStart,
  isInSelection = false,
  isInCommentRange = false,
  filename,
  wrapLines = false
}: DiffLineProps): React.ReactElement => {
  const config = LINE_TYPE_CONFIG[line.type] ?? LINE_TYPE_CONFIG.context
  const language = getLanguageFromFilename(filename)

  // For unified view of modified lines, we render two rows (old + new).
  // For split view, the parent handles placing lhs/rhs in separate cells.

  const lhsHighlighted = useMemo(() => {
    if (!line.lhs) return ''
    return renderContentWithChanges(line.lhs, language, true)
  }, [line.lhs, language])

  const rhsHighlighted = useMemo(() => {
    if (!line.rhs) return ''
    return renderContentWithChanges(line.rhs, language, false)
  }, [line.rhs, language])

  if (viewMode === 'unified') {
    if (line.type === 'modified') {
      // Modified: keep the rows neutral and let intraline marks carry the change.
      return (
        <>
          <tr
            className={`group font-mono text-xs leading-5 diff-line ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
          >
            <td className="line-num line-num-modified-old w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d]">
              {line.lhs?.lineNumber ?? ''}
            </td>
            <td className="line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d]">
            </td>
            <td className={`line-code line-code-modified px-[10px] py-0 relative w-full ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`} data-prefix=" ">
              <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: lhsHighlighted }} />
            </td>
          </tr>
          <tr
            className={`group font-mono text-xs leading-5 diff-line ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
          >
            <td className="line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d]">
            </td>
            <td className="line-num line-num-modified-new w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d]">
              {line.rhs?.lineNumber ?? ''}
            </td>
            <td className={`line-code line-code-modified px-[10px] py-0 relative w-full ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`} data-prefix=" ">
              <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: rhsHighlighted }} />
              <AddCommentButton onDragStart={onDragStart} />
            </td>
          </tr>
        </>
      )
    }

    // Context, Added, Deleted — single row
    const isAddition = line.type === 'added'
    const isDeletion = line.type === 'deleted'
    const content = isDeletion ? lhsHighlighted : rhsHighlighted

    return (
      <tr
        className={`group font-mono text-xs leading-5 diff-line ${config.class} ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] ${isDeletion ? 'line-num-deletion' : ''}`}>
          {line.lhs?.lineNumber ?? ''}
        </td>
        <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] ${isAddition ? 'line-num-addition' : ''}`}>
          {line.rhs?.lineNumber ?? ''}
        </td>
        <td className={`line-code px-[10px] py-0 relative w-full ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} ${config.codeClass}`} data-prefix={config.prefix}>
          <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: content }} />
          <AddCommentButton onDragStart={onDragStart} />
        </td>
      </tr>
    )
  }

  // Split view — renders cells for one side (caller places them in correct position)
  // For split view, return the appropriate side's cells.
  if (line.type === 'context') {
    // Context: render for whichever side the parent requests
    // Parent will duplicate for both sides
    const side = line.lhs ?? line.rhs
    const highlighted = lhsHighlighted || rhsHighlighted
    return (
      <>
        <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}>
          {side?.lineNumber ?? ''}
        </td>
        <td className={`line-code px-[10px] py-0 relative ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`} data-prefix=" ">
          <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: highlighted }} />
          <AddCommentButton onDragStart={onDragStart} />
        </td>
      </>
    )
  }

  if (line.type === 'deleted') {
    return (
      <>
        <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] line-num-deletion ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}>
          {line.lhs?.lineNumber ?? ''}
        </td>
        <td className={`line-code px-[10px] py-0 relative ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} line-code-deletion ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`} data-prefix="-">
          <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: lhsHighlighted }} />
          <AddCommentButton onDragStart={onDragStart} />
        </td>
      </>
    )
  }

  if (line.type === 'added') {
    return (
      <>
        <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] line-num-addition ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}>
          {line.rhs?.lineNumber ?? ''}
        </td>
        <td className={`line-code px-[10px] py-0 relative ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} line-code-addition ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`} data-prefix="+">
          <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: rhsHighlighted }} />
          <AddCommentButton onDragStart={onDragStart} />
        </td>
      </>
    )
  }

  // Modified in split view: render the requested side
  // Parent will call twice — once for lhs, once for rhs
  // Since we can't know which side the parent wants, we render lhs by default
  // (parent handles this via splitSide prop). For now, lhs.
  return (
    <>
      <td className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] line-num-deletion ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}>
        {line.lhs?.lineNumber ?? ''}
      </td>
      <td className={`line-code px-[10px] py-0 relative ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} line-code-deletion ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`} data-prefix="-">
        <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: lhsHighlighted }} />
        <AddCommentButton onDragStart={onDragStart} />
      </td>
    </>
  )
})

/** Split-view helper: renders one side (lhs or rhs) of a DiffLine. */
export function DiffLineSplitSide({
  line,
  side,
  language,
  onDragStart,
  isInSelection = false,
  isInCommentRange = false,
  wrapLines = false,
  scrollOffset = 0,
  onMouseEnter,
  onMouseLeave,
  onWheel
}: {
  line: DiffLineType
  side: 'lhs' | 'rhs'
  language: string
  onDragStart?: () => void
  isInSelection?: boolean
  isInCommentRange?: boolean
  wrapLines?: boolean
  scrollOffset?: number
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onWheel?: React.WheelEventHandler<HTMLTableCellElement>
}): React.ReactElement {
  const sideData = side === 'lhs' ? line.lhs : line.rhs
  const { numClass, codeClass, prefix, useChangeColoring } = getSplitSideStyle(line, side)

  const highlighted = useMemo(() => {
    if (!sideData) return ''
    return renderContentWithChanges(sideData, language, useChangeColoring)
  }, [sideData, language, useChangeColoring])

  if (!sideData) {
    // Empty side
    return (
      <>
        <td className="line-num line-empty-side w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d]"></td>
        <td
          className={`line-code split-source-cell line-empty-side px-[10px] py-0 relative ${side === 'lhs' ? 'border-r-2 border-r-[#e1e4e8] dark:border-r-[#30363d]' : ''}`}
          data-source-side={side}
        >
          <div className="split-source-content split-source-content-empty" data-source-content-side={side}>
            <span className="split-code-empty" aria-hidden="true"></span>
          </div>
        </td>
      </>
    )
  }

  return (
    <>
      <td
        className={`line-num w-[50px] min-w-[50px] px-[10px] text-center select-none border-r border-[#e1e4e8] dark:border-[#30363d] ${numClass} ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        {sideData.lineNumber}
      </td>
      <td
        className={`line-code split-source-cell px-[10px] py-0 relative ${wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'} ${codeClass} ${side === 'lhs' ? 'border-r-2 border-r-[#e1e4e8] dark:border-r-[#30363d]' : ''} ${isInSelection ? 'line-selected' : ''} ${isInCommentRange ? 'line-commented-range' : ''}`}
        data-prefix={prefix}
        data-source-side={side}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onWheel={onWheel}
      >
        <AddCommentButton onDragStart={onDragStart} />
        <div
          className={`split-source-content ${wrapLines ? 'split-source-content-wrap' : ''}`}
          data-source-content-side={side}
          style={wrapLines ? undefined : { transform: `translateX(-${String(scrollOffset)}px)` }}
        >
          <code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: highlighted }} />
        </div>
      </td>
    </>
  )
}

export default DiffLine
