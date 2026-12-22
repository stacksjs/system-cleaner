import { expect, it } from 'bun:test'
import { oneAtATime } from '../app/Support/one-at-a-time'

const request = () => new Request('http://127.0.0.1/api/x', { method: 'POST', body: '{}' })

it('lets only one of two requests that arrive together through', async () => {
  let started = 0
  // Reads the body first, as the scans do: that wait was the gap.
  const handler = oneAtATime('busy', async (req) => {
    await req.json()
    started++
    await Bun.sleep(20)
    return Response.json({ success: true })
  })
  const answers = await Promise.all([handler(request()), handler(request())])
  expect(started).toBe(1)
  expect(answers.map(answer => answer.status).sort()).toEqual([200, 409])
  expect((await handler(request())).status).toBe(200)
})

it('frees the slot when the scan throws', async () => {
  let fail = true
  const handler = oneAtATime('busy', async () => {
    if (fail) throw new Error('no')
    return new Response('ok')
  })
  await expect(handler(request())).rejects.toThrow('no')
  fail = false
  expect((await handler(request())).status).toBe(200)
})
