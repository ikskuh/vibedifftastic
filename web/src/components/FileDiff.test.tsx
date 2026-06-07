import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import FileDiff from './FileDiff'
import type { FileDiff as FileDiffType } from '../types/diff'

function createFileDiff(path: string): FileDiffType {
  return {
    path,
    status: 'modified',
    additions: 2,
    deletions: 1,
    isBinary: false,
    chunks: [
      {
        header: '@@ -1,3 +1,4 @@',
        lines: [
          {
            type: 'modified',
            lhs: { lineNumber: 1, content: 'const alpha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";' },
            rhs: { lineNumber: 1, content: 'const alpha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";' },
          },
          {
            type: 'context',
            lhs: { lineNumber: 2, content: 'const beta = "cccccccccccccccccccccccccccccccccccccccc";' },
            rhs: { lineNumber: 2, content: 'const beta = "cccccccccccccccccccccccccccccccccccccccc";' },
          },
          {
            type: 'added',
            rhs: { lineNumber: 3, content: 'const gamma = "dddddddddddddddddddddddddddddddddddddddd";' },
          },
        ],
      },
    ],
  }
}

function renderFileDiff(file: FileDiffType, syncHorizontalScroll = true, wrapLines = false) {
  return render(
    <FileDiff
      file={file}
      viewMode="split"
      collapsed={false}
      onToggleCollapse={() => {}}
      onAddComment={() => {}}
      onViewFullFile={() => {}}
      getCommentsForLine={() => []}
      getCommentRangeLines={() => new Set()}
      onDeleteComment={async () => {}}
      syncHorizontalScroll={syncHorizontalScroll}
      wrapLines={wrapLines}
    />
  )
}

function applyOverflowMeasurements(container: HTMLElement, lhsContentWidth: number, rhsContentWidth: number, viewportWidth = 120): void {
  const lhsCells = Array.from(container.querySelectorAll<HTMLElement>('[data-source-side="lhs"]'))
  const rhsCells = Array.from(container.querySelectorAll<HTMLElement>('[data-source-side="rhs"]'))
  const lhsContents = Array.from(container.querySelectorAll<HTMLElement>('[data-source-content-side="lhs"]'))
  const rhsContents = Array.from(container.querySelectorAll<HTMLElement>('[data-source-content-side="rhs"]'))

  lhsCells.forEach((element) => {
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: viewportWidth })
  })
  rhsCells.forEach((element) => {
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: viewportWidth })
  })
  lhsContents.forEach((element) => {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: lhsContentWidth })
  })
  rhsContents.forEach((element) => {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: rhsContentWidth })
  })

  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function transformsFor(container: HTMLElement, side: 'lhs' | 'rhs'): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>(`[data-source-content-side="${side}"]`))
    .filter(element => !element.classList.contains('split-source-content-empty'))
    .map(element => element.style.transform)
}

describe('FileDiff', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders split diff lines as table rows with four cells and no line-level scroll containers', () => {
    const { container } = renderFileDiff(createFileDiff('src/example.ts'))

    const table = container.querySelector('[data-testid="split-diff-table"]')
    const firstLineRow = container.querySelector('.split-diff-line-row')
    const rowCells = firstLineRow?.querySelectorAll('td') ?? []

    expect(table).not.toBeNull()
    expect(firstLineRow).not.toBeNull()
    expect(rowCells).toHaveLength(4)
    expect(container.querySelector('[data-scroll-side]')).toBeNull()
  })

  it('shows bottom scrollbars only when a source column overflows', () => {
    const { container } = renderFileDiff(createFileDiff('src/overflow.ts'))

    applyOverflowMeasurements(container, 320, 340)

    expect(container.querySelector('[data-column-scrollbar-side="lhs"]')).not.toBeNull()
    expect(container.querySelector('[data-column-scrollbar-side="rhs"]')).not.toBeNull()
  })

  it('hides bottom scrollbars when wrap lines is enabled', () => {
    const { container } = renderFileDiff(createFileDiff('src/wrapped.ts'), true, true)

    applyOverflowMeasurements(container, 320, 340)

    expect(container.querySelector('[data-column-scrollbar-side="lhs"]')).toBeNull()
    expect(container.querySelector('[data-column-scrollbar-side="rhs"]')).toBeNull()
  })

  it('scrolling old source updates all rows uniformly and mirrors new source when sync is enabled', () => {
    const { container } = renderFileDiff(createFileDiff('src/enabled.ts'), true)

    applyOverflowMeasurements(container, 400, 420)

    const lhsScrollbar = container.querySelector<HTMLDivElement>('[data-column-scrollbar-side="lhs"]')
    const rhsScrollbar = container.querySelector<HTMLDivElement>('[data-column-scrollbar-side="rhs"]')

    expect(lhsScrollbar).not.toBeNull()
    expect(rhsScrollbar).not.toBeNull()

    lhsScrollbar!.scrollLeft = 120
    fireEvent.scroll(lhsScrollbar!)

    expect(transformsFor(container, 'lhs').every(value => value === 'translateX(-120px)')).toBe(true)
    expect(transformsFor(container, 'rhs').every(value => value === 'translateX(-120px)')).toBe(true)
    expect(rhsScrollbar!.scrollLeft).toBe(120)
  })

  it('supports shift plus mousewheel for whole-column horizontal scrolling', () => {
    const { container } = renderFileDiff(createFileDiff('src/shift-wheel.ts'), true)

    applyOverflowMeasurements(container, 400, 420)

    const lhsSourceCell = container.querySelector<HTMLElement>('[data-source-side="lhs"]')
    const rhsScrollbar = container.querySelector<HTMLDivElement>('[data-column-scrollbar-side="rhs"]')

    expect(lhsSourceCell).not.toBeNull()
    expect(rhsScrollbar).not.toBeNull()

    fireEvent.wheel(lhsSourceCell!, { shiftKey: true, deltaY: 64 })

    expect(transformsFor(container, 'lhs').every(value => value === 'translateX(-64px)')).toBe(true)
    expect(transformsFor(container, 'rhs').every(value => value === 'translateX(-64px)')).toBe(true)
    expect(rhsScrollbar!.scrollLeft).toBe(64)
  })

  it('accumulates rapid shift plus mousewheel scrolling without resetting or bouncing', () => {
    const { container } = renderFileDiff(createFileDiff('src/rapid-shift-wheel.ts'), true)

    applyOverflowMeasurements(container, 500, 520)

    const lhsSourceCell = container.querySelector<HTMLElement>('[data-source-side="lhs"]')

    expect(lhsSourceCell).not.toBeNull()

    fireEvent.wheel(lhsSourceCell!, { shiftKey: true, deltaY: 64 })
    fireEvent.wheel(lhsSourceCell!, { shiftKey: true, deltaY: 64 })
    fireEvent.wheel(lhsSourceCell!, { shiftKey: true, deltaY: 32 })

    expect(transformsFor(container, 'lhs').every(value => value === 'translateX(-160px)')).toBe(true)
    expect(transformsFor(container, 'rhs').every(value => value === 'translateX(-160px)')).toBe(true)
  })

  it('keeps old and new source columns independent when sync is disabled', () => {
    const { container } = renderFileDiff(createFileDiff('src/disabled.ts'), false)

    applyOverflowMeasurements(container, 400, 420)

    const lhsScrollbar = container.querySelector<HTMLDivElement>('[data-column-scrollbar-side="lhs"]')
    const initialRhsTransforms = transformsFor(container, 'rhs')

    expect(lhsScrollbar).not.toBeNull()

    lhsScrollbar!.scrollLeft = 96
    fireEvent.scroll(lhsScrollbar!)

    expect(transformsFor(container, 'lhs').every(value => value === 'translateX(-96px)')).toBe(true)
    expect(transformsFor(container, 'rhs')).toEqual(initialRhsTransforms)
  })

  it('does not share column scroll state between different file diffs', () => {
    const { container } = render(
      <div>
        <FileDiff
          file={createFileDiff('src/first.ts')}
          viewMode="split"
          collapsed={false}
          onToggleCollapse={() => {}}
          onAddComment={() => {}}
          onViewFullFile={() => {}}
          getCommentsForLine={() => []}
          getCommentRangeLines={() => new Set()}
          onDeleteComment={async () => {}}
          syncHorizontalScroll={true}
        />
        <FileDiff
          file={createFileDiff('src/second.ts')}
          viewMode="split"
          collapsed={false}
          onToggleCollapse={() => {}}
          onAddComment={() => {}}
          onViewFullFile={() => {}}
          getCommentsForLine={() => []}
          getCommentRangeLines={() => new Set()}
          onDeleteComment={async () => {}}
          syncHorizontalScroll={true}
        />
      </div>
    )

    const diffRoots = Array.from(container.querySelectorAll<HTMLElement>('[data-testid="split-diff-root"]'))

    applyOverflowMeasurements(diffRoots[0], 400, 420)
    applyOverflowMeasurements(diffRoots[1], 400, 420)

    const firstLhsScrollbar = diffRoots[0].querySelector<HTMLDivElement>('[data-column-scrollbar-side="lhs"]')
    const secondInitialLhsTransforms = transformsFor(diffRoots[1], 'lhs')

    expect(firstLhsScrollbar).not.toBeNull()

    firstLhsScrollbar!.scrollLeft = 150
    fireEvent.scroll(firstLhsScrollbar!)

    expect(transformsFor(diffRoots[0], 'lhs').every(value => value === 'translateX(-150px)')).toBe(true)
    expect(transformsFor(diffRoots[1], 'lhs')).toEqual(secondInitialLhsTransforms)
  })
})
