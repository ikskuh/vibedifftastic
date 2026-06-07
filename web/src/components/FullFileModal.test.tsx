import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FullFileModal from './FullFileModal'
import type { FileDiff } from '../types/diff'

const { mockFileDiff } = vi.hoisted(() => ({
  mockFileDiff: vi.fn(({ syncHorizontalScroll }: { syncHorizontalScroll?: boolean }) => (
    <div data-testid="mock-full-file-diff" data-sync-horizontal-scroll={String(syncHorizontalScroll)} />
  )),
}))

vi.mock('./FileDiff', () => ({
  default: (props: { syncHorizontalScroll?: boolean }) => mockFileDiff(props),
}))

function createFullFileDiff(): FileDiff {
  return {
    path: 'src/modal.ts',
    status: 'modified',
    additions: 1,
    deletions: 1,
    isBinary: false,
    chunks: [],
  }
}

describe('FullFileModal', () => {
  const mockFetch = vi.fn()

  beforeEach(() => {
    mockFileDiff.mockClear()
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => createFullFileDiff(),
    })
    global.fetch = mockFetch
  })

  afterEach(() => {
    vi.clearAllMocks()
    cleanup()
  })

  it('passes the sync horizontal scroll preference through to FileDiff', async () => {
    render(
      <FullFileModal
        isOpen={true}
        filePath="src/modal.ts"
        onClose={() => {}}
        viewMode="split"
        getCommentsForLine={() => []}
        getCommentRangeLines={() => new Set()}
        onDeleteComment={async () => {}}
        onAddComment={() => {}}
        syncHorizontalScroll={false}
      />
    )

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/diff/src%2Fmodal.ts/full')
      expect(screen.getByTestId('mock-full-file-diff')).toHaveAttribute('data-sync-horizontal-scroll', 'false')
    })
  })
})
