import React, { useMemo, useCallback, useEffect, useRef, useState } from 'react'
import type { FileDiff as FileDiffType, ViewMode, DiffLine as DiffLineType, Comment } from '../types/diff'
import { DiffLineSplitSide } from './DiffLine'
import CommentDisplay from './CommentDisplay'
import { useRangeSelection } from '../hooks/useRangeSelection'
import { getLanguageFromFilename } from '../utils/prism'

interface FileDiffProps {
  file: FileDiffType
  viewMode: ViewMode
  collapsed: boolean
  onToggleCollapse: () => void
  onAddComment: (line: number, lineEnd: number) => void
  onViewFullFile: () => void
  getCommentsForLine: (file: string, line: number) => Comment[]
  getCommentRangeLines?: (file: string, lineOrder: number[]) => Set<number>
  onDeleteComment: (id: string) => Promise<void>
  hideViewFullFile?: boolean
  wrapLines?: boolean
  syncHorizontalScroll?: boolean
}

type FlattenedDiffRow =
  | {
    type: 'chunk'
    key: string
    header: string
  }
  | {
    type: 'line'
    key: string
    line: DiffLineType
    lineKey: number
    comments: Comment[]
  }

interface ColumnScrollMetrics {
  contentWidth: number
  viewportWidth: number
  maxScroll: number
  showScrollbar: boolean
}

interface ScrollMetricsState {
  lhs: ColumnScrollMetrics
  rhs: ColumnScrollMetrics
}

const EMPTY_SCROLL_METRICS: ColumnScrollMetrics = {
  contentWidth: 0,
  viewportWidth: 0,
  maxScroll: 0,
  showScrollbar: false,
}

/** Compute a unique line key for selection/comments.
 *  Deleted lines use negative old line number, others use rhs line number. */
function lineKey(line: DiffLineType): number {
  if (line.type === 'deleted') {
    return -(line.lhs?.lineNumber ?? 0)
  }

  return line.rhs?.lineNumber ?? line.lhs?.lineNumber ?? 0
}

function metricsEqual(a: ColumnScrollMetrics, b: ColumnScrollMetrics): boolean {
  return a.contentWidth === b.contentWidth
    && a.viewportWidth === b.viewportWidth
    && a.maxScroll === b.maxScroll
    && a.showScrollbar === b.showScrollbar
}

export default function FileDiff({
  file,
  viewMode: _viewMode,
  collapsed,
  onToggleCollapse,
  onAddComment,
  onViewFullFile,
  getCommentsForLine,
  getCommentRangeLines,
  onDeleteComment,
  hideViewFullFile = false,
  wrapLines = false,
  syncHorizontalScroll = true,
}: FileDiffProps): React.ReactElement {
  const diffRootRef = useRef<HTMLDivElement | null>(null)
  const scrollbarRefs = useRef<{ lhs: HTMLDivElement | null; rhs: HTMLDivElement | null }>({ lhs: null, rhs: null })
  const ignoreScrollbarScrollRef = useRef<{ lhs: boolean; rhs: boolean }>({ lhs: false, rhs: false })
  const lastInteractedSideRef = useRef<'lhs' | 'rhs'>('lhs')
  const scrollOffsetsRef = useRef<{ lhs: number; rhs: number }>({ lhs: 0, rhs: 0 })
  const [scrollOffsets, setScrollOffsets] = useState<{ lhs: number; rhs: number }>({ lhs: 0, rhs: 0 })
  const [scrollMetrics, setScrollMetrics] = useState<ScrollMetricsState>({
    lhs: EMPTY_SCROLL_METRICS,
    rhs: EMPTY_SCROLL_METRICS,
  })

  const lineOrder = useMemo(() =>
    file.chunks.flatMap(chunk =>
      chunk.lines.map(line => lineKey(line))
    ), [file.chunks])

  const commentRangeLines = useMemo(() =>
    getCommentRangeLines ? getCommentRangeLines(file.path, lineOrder) : new Set<number>()
  , [getCommentRangeLines, file.path, lineOrder])

  const handleSelect = useCallback((line: number, lineEnd: number) => {
    onAddComment(line, lineEnd)
  }, [onAddComment])

  const { handleDragStart, handleDragEnter, selectedLines } = useRangeSelection({
    lineOrder,
    onSelect: handleSelect
  })

  const language = useMemo(() => getLanguageFromFilename(file.path), [file.path])

  const statusLabel = file.status === 'renamed' && file.oldPath
    ? `renamed from ${file.oldPath}`
    : undefined

  const flattenedRows = useMemo<FlattenedDiffRow[]>(() =>
    file.chunks.flatMap((chunk, chunkIndex) => {
      const rows: FlattenedDiffRow[] = [{
        type: 'chunk',
        key: `chunk-${String(chunkIndex)}`,
        header: chunk.header,
      }]

      chunk.lines.forEach((line, lineIndex) => {
        const currentLineKey = lineKey(line)
        rows.push({
          type: 'line',
          key: `${String(chunkIndex)}-${String(lineIndex)}`,
          line,
          lineKey: currentLineKey,
          comments: getCommentsForLine(file.path, currentLineKey),
        })
      })

      return rows
    })
  , [file.chunks, file.path, getCommentsForLine])

  const clampOffset = useCallback((side: 'lhs' | 'rhs', value: number, metrics = scrollMetrics): number => {
    return Math.max(0, Math.min(value, metrics[side].maxScroll))
  }, [scrollMetrics])

  const updateColumnOffsets = useCallback((side: 'lhs' | 'rhs', requestedOffset: number) => {
    lastInteractedSideRef.current = side

    setScrollOffsets(prev => {
      if (syncHorizontalScroll) {
        const nextLhs = clampOffset('lhs', requestedOffset)
        const nextRhs = clampOffset('rhs', requestedOffset)

        if (prev.lhs === nextLhs && prev.rhs === nextRhs) {
          return prev
        }

        return { lhs: nextLhs, rhs: nextRhs }
      }

      const nextValue = clampOffset(side, requestedOffset)
      if (prev[side] === nextValue) {
        return prev
      }

      return { ...prev, [side]: nextValue }
    })
  }, [clampOffset, syncHorizontalScroll])

  const measureScrollMetrics = useCallback(() => {
    if (!diffRootRef.current || wrapLines) {
      setScrollMetrics(prev => {
        if (metricsEqual(prev.lhs, EMPTY_SCROLL_METRICS) && metricsEqual(prev.rhs, EMPTY_SCROLL_METRICS)) {
          return prev
        }

        return {
          lhs: EMPTY_SCROLL_METRICS,
          rhs: EMPTY_SCROLL_METRICS,
        }
      })
      return
    }

    const measureSide = (side: 'lhs' | 'rhs'): ColumnScrollMetrics => {
      const sourceCells = Array.from(
        diffRootRef.current?.querySelectorAll<HTMLTableCellElement>(`[data-source-side="${side}"]`) ?? []
      )
      const sourceContents = Array.from(
        diffRootRef.current?.querySelectorAll<HTMLDivElement>(`[data-source-content-side="${side}"]`) ?? []
      )

      const viewportWidth = sourceCells.reduce((maxWidth, cell) => Math.max(maxWidth, cell.clientWidth), 0)
      const contentWidth = sourceContents.reduce((maxWidth, content) => Math.max(maxWidth, content.scrollWidth), 0)
      const maxScroll = Math.max(0, contentWidth - viewportWidth)

      return {
        contentWidth,
        viewportWidth,
        maxScroll,
        showScrollbar: maxScroll > 0,
      }
    }

    const nextMetrics = {
      lhs: measureSide('lhs'),
      rhs: measureSide('rhs'),
    }

    setScrollMetrics(prev => {
      if (metricsEqual(prev.lhs, nextMetrics.lhs) && metricsEqual(prev.rhs, nextMetrics.rhs)) {
        return prev
      }

      return nextMetrics
    })
  }, [wrapLines])

  const handleColumnScrollbarScroll = useCallback((side: 'lhs' | 'rhs') => (event: React.UIEvent<HTMLDivElement>) => {
    if (ignoreScrollbarScrollRef.current[side]) {
      ignoreScrollbarScrollRef.current[side] = false
      return
    }

    updateColumnOffsets(side, event.currentTarget.scrollLeft)
  }, [updateColumnOffsets])

  const handleSourceCellWheel = useCallback((side: 'lhs' | 'rhs') => (event: React.WheelEvent<HTMLTableCellElement>) => {
    if (wrapLines || !event.shiftKey || !scrollMetrics[side].showScrollbar) {
      return
    }

    const dominantDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    if (dominantDelta === 0) {
      return
    }

    event.preventDefault()
    updateColumnOffsets(side, scrollOffsetsRef.current[side] + dominantDelta)
  }, [scrollMetrics, updateColumnOffsets, wrapLines])

  useEffect(() => {
    measureScrollMetrics()

    const handleResize = () => {
      measureScrollMetrics()
    }

    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }, [measureScrollMetrics, flattenedRows.length])

  useEffect(() => {
    setScrollOffsets(prev => {
      if (syncHorizontalScroll) {
        const requestedOffset = prev[lastInteractedSideRef.current]
        const nextLhs = clampOffset('lhs', requestedOffset)
        const nextRhs = clampOffset('rhs', requestedOffset)

        if (prev.lhs === nextLhs && prev.rhs === nextRhs) {
          return prev
        }

        return { lhs: nextLhs, rhs: nextRhs }
      }

      const nextLhs = clampOffset('lhs', prev.lhs)
      const nextRhs = clampOffset('rhs', prev.rhs)

      if (prev.lhs === nextLhs && prev.rhs === nextRhs) {
        return prev
      }

      return { lhs: nextLhs, rhs: nextRhs }
    })
  }, [clampOffset, scrollMetrics, syncHorizontalScroll])

  useEffect(() => {
    scrollOffsetsRef.current = scrollOffsets

    ;(['lhs', 'rhs'] as const).forEach((side) => {
      const element = scrollbarRefs.current[side]
      if (element && element.scrollLeft !== scrollOffsets[side]) {
        ignoreScrollbarScrollRef.current[side] = true
        element.scrollLeft = scrollOffsets[side]
      }
    })
  }, [scrollOffsets])

  return (
    <div id={`file-${file.path.replace(/\//g, '-')}`} className="border border-[#d1d5da] dark:border-[#30363d] rounded-md mb-4 overflow-hidden">
      <div
        className="bg-[#f6f8fa] dark:bg-[#161b22] px-4 py-[10px] border-b border-[#d1d5da] dark:border-[#30363d] flex items-center justify-between gap-2 cursor-pointer select-none"
        onClick={onToggleCollapse}
      >
        <div className="flex items-center gap-1 flex-1 cursor-pointer" onClick={(e) => { e.stopPropagation(); onToggleCollapse(); }}>
          <span className="inline-block text-[#586069] dark:text-[#8b949e] text-xs leading-none font-mono">
            {collapsed ? '▶' : '▼'}
          </span>

          <div className="flex-1 min-w-0">
            <span className="text-sm font-semibold text-[#24292e] dark:text-[#c9d1d9] font-[-apple-system,BlinkMacSystemFont,'Segoe_UI',Helvetica,Arial,sans-serif] break-all">
              {file.path}
            </span>
            {statusLabel && (
              <span className="text-xs text-gray-500 dark:text-gray-400 block">
                {statusLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-[#28a745] dark:text-[#2ea043]">+{file.additions}</span>
              <span className="text-[#d73a49] dark:text-[#f85149]">-{file.deletions}</span>
            </div>

            {!hideViewFullFile && (
              <button
                onClick={(e) => { e.stopPropagation(); onViewFullFile(); }}
                className="px-3 py-[3px] text-xs font-medium bg-[#fafbfc] dark:bg-[#21262d] text-[#24292e] dark:text-[#c9d1d9] border border-[rgba(27,31,35,.15)] dark:border-[#30363d] rounded-md hover:bg-[#f3f4f6] dark:hover:bg-[#30363d] transition-colors cursor-pointer"
              >
                View full file
              </button>
            )}
          </div>
        </div>
      </div>

      {!collapsed && (
        <div>
          {file.error && (
            <div className="m-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
              <p className="text-red-600 dark:text-red-400 whitespace-pre overflow-x-auto">{file.error}</p>
            </div>
          )}

          {file.chunks.length > 0 && (
            <div ref={diffRootRef} className="split-diff-surface" data-testid="split-diff-root">
              <table className="split-diff-table w-full table-fixed" data-testid="split-diff-table">
                <colgroup>
                  <col className="split-diff-col-num" />
                  <col className="split-diff-col-source" />
                  <col className="split-diff-col-num" />
                  <col className="split-diff-col-source" />
                </colgroup>
                <tbody>
                  {flattenedRows.map((row) => {
                    if (row.type === 'chunk') {
                      return (
                        <tr key={row.key}>
                          <td colSpan={4} className="px-[10px] py-1 text-xs font-mono text-left" style={{ backgroundColor: 'var(--color-hunk-bg)', color: 'var(--color-hunk-text)' }}>
                            {row.header}
                          </td>
                        </tr>
                      )
                    }

                    const isSelected = selectedLines.has(row.lineKey)
                    const isInCommentRange = commentRangeLines.has(row.lineKey)

                    return (
                      <React.Fragment key={row.key}>
                        <tr className="group diff-line split-diff-line-row font-mono text-xs leading-5">
                          <DiffLineSplitSide
                            line={row.line}
                            side="lhs"
                            language={language}
                            onDragStart={() => { handleDragStart(row.lineKey); }}
                            isInSelection={isSelected}
                            isInCommentRange={isInCommentRange}
                            wrapLines={wrapLines}
                            scrollOffset={scrollOffsets.lhs}
                            onMouseEnter={() => { handleDragEnter(row.lineKey); }}
                            onWheel={handleSourceCellWheel('lhs')}
                          />
                          <DiffLineSplitSide
                            line={row.line}
                            side="rhs"
                            language={language}
                            onDragStart={() => { handleDragStart(row.lineKey); }}
                            isInSelection={isSelected}
                            isInCommentRange={isInCommentRange}
                            wrapLines={wrapLines}
                            scrollOffset={scrollOffsets.rhs}
                            onMouseEnter={() => { handleDragEnter(row.lineKey); }}
                            onWheel={handleSourceCellWheel('rhs')}
                          />
                        </tr>
                        {row.comments.length > 0 && (
                          <tr>
                            <td colSpan={4} className="p-0">
                              <CommentDisplay
                                comments={row.comments}
                                onDelete={(id) => { void onDeleteComment(id); }}
                              />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>

              {!wrapLines && (scrollMetrics.lhs.showScrollbar || scrollMetrics.rhs.showScrollbar) && (
                <div className="split-column-scrollbars">
                  <div className="split-column-scrollbar-gutter" aria-hidden="true"></div>
                  <div className="split-column-scrollbar-panel">
                    <div className="split-column-scrollbar-label">Old source</div>
                    <div
                      ref={(element) => {
                        scrollbarRefs.current.lhs = element
                      }}
                      className={`split-column-scrollbar ${scrollMetrics.lhs.showScrollbar ? '' : 'split-column-scrollbar-hidden'}`}
                      data-column-scrollbar-side="lhs"
                      onScroll={handleColumnScrollbarScroll('lhs')}
                    >
                      <div
                        className="split-column-scrollbar-content"
                        style={{ width: `${String(scrollMetrics.lhs.contentWidth)}px` }}
                      ></div>
                    </div>
                  </div>
                  <div className="split-column-scrollbar-gutter" aria-hidden="true"></div>
                  <div className="split-column-scrollbar-panel">
                    <div className="split-column-scrollbar-label">New source</div>
                    <div
                      ref={(element) => {
                        scrollbarRefs.current.rhs = element
                      }}
                      className={`split-column-scrollbar ${scrollMetrics.rhs.showScrollbar ? '' : 'split-column-scrollbar-hidden'}`}
                      data-column-scrollbar-side="rhs"
                      onScroll={handleColumnScrollbarScroll('rhs')}
                    >
                      <div
                        className="split-column-scrollbar-content"
                        style={{ width: `${String(scrollMetrics.rhs.contentWidth)}px` }}
                      ></div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
