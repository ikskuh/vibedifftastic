import { useState, useEffect, useCallback } from 'react'
import type { DiffResult, DiffType } from '../types/diff'
import { logRequestError, readErrorResponse } from '../utils/api'

interface UseDiffReturn {
  data: DiffResult | null
  loading: boolean
  error: string | null
  refetch: () => void
}

export function useDiff(type: DiffType = 'all'): UseDiffReturn {
  const [data, setData] = useState<DiffResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Shared fetch logic with optional loading state
  const fetchDiff = useCallback(async (showLoading = true): Promise<void> => {
    const url = `/api/diff?type=${type}`

    try {
      if (showLoading) {
        setLoading(true)
      }
      const response = await fetch(url)
      if (!response.ok) {
        const errorMessage = await readErrorResponse(response, 'Failed to fetch diff')
        logRequestError('diff request failed', {
          url,
          diffType: type,
          status: response.status,
          statusText: response.statusText,
          error: errorMessage
        })
        throw new Error(errorMessage)
      }
      const result = await response.json() as DiffResult
      setData(result)
      setError(null)
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error'
      logRequestError('diff request threw', {
        url,
        diffType: type,
        error: errorMessage,
        cause: err
      })
      setError(errorMessage)
    } finally {
      if (showLoading) {
        setLoading(false)
      }
    }
  }, [type])

  // Initial fetch
  useEffect(() => {
    void fetchDiff(true)
  }, [fetchDiff])

  // Refetch without loading state
  const refetch = useCallback((): void => {
    void fetchDiff(false)
  }, [fetchDiff])

  return { data, loading, error, refetch }
}
