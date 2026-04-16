import React, { useMemo, useCallback } from 'react'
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
}

/** Compute a unique line key for selection/comments.
 *  Deleted lines use negative old line number, others use rhs line number. */
function lineKey(line: DiffLineType): number {
  if (line.type === 'deleted') {
    return -(line.lhs?.lineNumber ?? 0)
  }
  // For modified lines, use the rhs (new) line number
  return line.rhs?.lineNumber ?? line.lhs?.lineNumber ?? 0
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
  wrapLines = false
}: FileDiffProps): React.ReactElement {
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

  return (
    <div id={`file-${file.path.replace(/\//g, '-')}`} className="border border-[#d1d5da] dark:border-[#30363d] rounded-md mb-4">
      {/* File Header */}
      <div
        className="bg-[#f6f8fa] dark:bg-[#161b22] px-4 py-[10px] border-b border-[#d1d5da] dark:border-[#30363d] flex items-center justify-between gap-2 cursor-pointer select-none"
        onClick={onToggleCollapse}
      >
        <div className="flex items-center gap-1 flex-1 cursor-pointer" onClick={(e) => { e.stopPropagation(); onToggleCollapse(); }}>
          <span className="inline-block text-[#586069] dark:text-[#8b949e] text-xs leading-none font-mono">
            {collapsed ? '▶' : '▼'}
          </span>

          <div className="flex-1">
            <span className="text-sm font-semibold text-[#24292e] dark:text-[#c9d1d9] font-[-apple-system,BlinkMacSystemFont,'Segoe_UI',Helvetica,Arial,sans-serif]">
              {file.path}
            </span>
            {statusLabel && (
              <span className="text-xs text-gray-500 dark:text-gray-400 block">
                {statusLabel}
              </span>
            )}
          </div>

        <div className="flex items-center gap-4">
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

      {/* Diff Content */}
      {!collapsed && (
        <div>
          {file.error && (
            <div className="m-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
              <p className="text-red-600 dark:text-red-400 whitespace-pre overflow-x-auto">{file.error}</p>
            </div>
          )}

          {file.chunks.length > 0 && (
            <div className="overflow-x-auto">
              <table className="split-diff-table w-full">
                <tbody>
                  {file.chunks.map((chunk, chunkIndex) => (
                    <React.Fragment key={chunkIndex}>
                      {/* Chunk Header */}
                      <tr>
                        <td colSpan={4} className="px-[10px] py-1 text-xs font-mono text-left" style={{ backgroundColor: 'var(--color-hunk-bg)', color: 'var(--color-hunk-text)' }}>
                          {chunk.header}
                        </td>
                      </tr>

                      {/* Split View Lines */}
                      {chunk.lines.map((line, lineIndex) => {
                        const key = lineKey(line)
                        const comments = getCommentsForLine(file.path, key)

                        return (
                          <React.Fragment key={`${String(chunkIndex)}-${String(lineIndex)}`}>
                            <tr className="group">
                              <DiffLineSplitSide
                                line={line}
                                side="lhs"
                                language={language}
                                onDragStart={() => { handleDragStart(key); }}
                                isInSelection={selectedLines.has(key)}
                                isInCommentRange={commentRangeLines.has(key)}
                                wrapLines={wrapLines}
                                onMouseEnter={() => { handleDragEnter(key); }}
                              />
                              <DiffLineSplitSide
                                line={line}
                                side="rhs"
                                language={language}
                                onDragStart={() => { handleDragStart(key); }}
                                isInSelection={selectedLines.has(key)}
                                isInCommentRange={commentRangeLines.has(key)}
                                wrapLines={wrapLines}
                                onMouseEnter={() => { handleDragEnter(key); }}
                              />
                            </tr>
                            {comments.length > 0 && (
                              <tr>
                                <td colSpan={4} className="p-0">
                                  <CommentDisplay
                                    comments={comments}
                                    onDelete={(id) => { void onDeleteComment(id); }}
                                  />
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        )
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
