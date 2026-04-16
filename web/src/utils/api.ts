export async function readErrorResponse(response: Response, fallbackMessage: string): Promise<string> {
  const body = (await response.text()).trim()

  if (body.length > 0) {
    return body
  }

  return `${fallbackMessage} (${String(response.status)} ${response.statusText})`
}

export function logRequestError(context: string, details: Record<string, unknown>): void {
  console.error(`[api] ${context}`, details)
}