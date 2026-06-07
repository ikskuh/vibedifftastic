import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiffViewer from './DiffViewer'
import type { FileDiff } from '../types/diff'

const { mockUseDiff, mockFileDiff } = vi.hoisted(() => ({
  mockUseDiff: vi.fn(),
  mockFileDiff: vi.fn(({ syncHorizontalScroll }: { syncHorizontalScroll?: boolean }) => (
    <div data-testid="mock-file-diff" data-sync-horizontal-scroll={String(syncHorizontalScroll)} />
  )),
}))

vi.mock('../hooks/useDiff', () => ({
  useDiff: (...args: unknown[]) => mockUseDiff(...args),
}))

vi.mock('../hooks/useComments', () => ({
  useComments: () => ({
    addComment: vi.fn(() => Promise.resolve()),
    deleteComment: vi.fn(() => Promise.resolve()),
    getCommentsForLine: vi.fn(() => []),
    getCommentRangeLines: vi.fn(() => new Set()),
  }),
}))

vi.mock('../contexts/WebSocketContext', () => ({
  useWebSocketUpdates: () => ({
    lastUpdate: 0,
  }),
}))

vi.mock('./FileList', () => ({
  default: () => <div data-testid="mock-file-list" />,
}))

vi.mock('./FileDiff', () => ({
  default: (props: { syncHorizontalScroll?: boolean }) => mockFileDiff(props),
}))

vi.mock('./CommentDialog', () => ({
  default: () => null,
}))

vi.mock('./FullFileModal', () => ({
  default: () => null,
}))

vi.mock('./DarkModeToggle', () => ({
  default: () => <div data-testid="mock-dark-mode-toggle" />,
}))

function createDiffFile(path: string): FileDiff {
  return {
    path,
    status: 'modified',
    additions: 1,
    deletions: 1,
    isBinary: false,
    chunks: [],
  }
}

describe('DiffViewer', () => {
  let storage: Storage

  beforeEach(() => {
    mockFileDiff.mockClear()
    const store: Record<string, string> = {}
    storage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value
      },
      removeItem: (key: string) => {
        delete store[key]
      },
      clear: () => {
        Object.keys(store).forEach((key) => {
          delete store[key]
        })
      },
      key: (index: number) => Object.keys(store)[index] ?? null,
      get length() {
        return Object.keys(store).length
      },
    }
    Object.defineProperty(window, 'localStorage', {
      value: storage,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
    })
    mockUseDiff.mockReturnValue({
      data: {
        files: [createDiffFile('src/viewer.ts')],
        type: 'all',
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    })
    storage.clear()
  })

  afterEach(() => {
    vi.clearAllMocks()
    cleanup()
    storage.clear()
  })

  it('renders and persists the sync horizontal scroll toggle', async () => {
    const { unmount } = render(<DiffViewer />)

    const syncButton = screen.getByRole('button', { name: 'Sync Horizontal Scroll' })
    expect(syncButton).toBeInTheDocument()

    await waitFor(() => {
      expect(storage.getItem('syncHorizontalScroll')).toBe('true')
      expect(screen.getByTestId('mock-file-diff')).toHaveAttribute('data-sync-horizontal-scroll', 'true')
    })

    fireEvent.click(syncButton)

    await waitFor(() => {
      expect(storage.getItem('syncHorizontalScroll')).toBe('false')
      expect(screen.getByTestId('mock-file-diff')).toHaveAttribute('data-sync-horizontal-scroll', 'false')
    })

    unmount()

    render(<DiffViewer />)

    await waitFor(() => {
      expect(screen.getByTestId('mock-file-diff')).toHaveAttribute('data-sync-horizontal-scroll', 'false')
    })
  })

  it('disables sync scrolling while wrap lines is enabled without clearing the stored preference', async () => {
    render(<DiffViewer />)

    const syncButton = screen.getByRole('button', { name: 'Sync Horizontal Scroll' })
    const wrapButton = screen.getByRole('button', { name: 'Wrap Lines' })

    fireEvent.click(syncButton)

    await waitFor(() => {
      expect(storage.getItem('syncHorizontalScroll')).toBe('false')
    })

    fireEvent.click(wrapButton)

    await waitFor(() => {
      expect(syncButton).toBeDisabled()
      expect(storage.getItem('syncHorizontalScroll')).toBe('false')
      expect(screen.getByTestId('mock-file-diff')).toHaveAttribute('data-sync-horizontal-scroll', 'false')
    })
  })
})
