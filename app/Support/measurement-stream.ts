/** Stream completed measurements; the final record is the complete cacheable result. */
export function measurementStream(work: (publish: (sizes: Record<string, number>) => void, signal: AbortSignal) => Promise<Record<string, unknown>>): Response {
  const encoder = new TextEncoder()
  const abortController = new AbortController()
  let closed = false
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (record: Record<string, unknown>) => {
        if (closed || abortController.signal.aborted) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`))
        }
        catch {
          closed = true
          abortController.abort()
        }
      }
      try {
        const result = await work(sizes => send({ sizes }), abortController.signal)
        send({ ...result, complete: true })
      }
      catch (error) {
        send({ success: false, complete: true, error: error instanceof Error ? error.message : 'Measurement failed' })
      }
      finally {
        if (!closed) {
          closed = true
          try { controller.close() }
          catch {}
        }
      }
    },
    cancel() {
      closed = true
      abortController.abort()
    },
  }), { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store' } })
}
