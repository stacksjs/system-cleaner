type Handler = (request: Request) => Promise<Response>

/**
 * Refuse a second call while the first is still running.
 *
 * The slot is taken before the handler starts, so there is no gap in which two
 * requests can both find it free. The scan endpoints each kept their own flag
 * and set it after reading the request body, and a double click fits in there.
 */
export function oneAtATime(busy: string, handler: Handler): Handler {
  let running = false
  return async (request) => {
    if (running)
      return Response.json({ success: false, error: busy }, { status: 409 })
    running = true
    try {
      return await handler(request)
    }
    finally {
      running = false
    }
  }
}
