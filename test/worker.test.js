import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { checkDocument } from '../src/worker.js'

const documentText = `<!doctype html><html lang="zh-CN"><head><title>计数</title></head>
<body><button onclick="inc()">加一</button><output id="n"></output><script>
const state=window.loadState({count:0});const show=function(){ document.getElementById('n').textContent=state.count };
function inc(){state.count++; window.saveState(state);show()}show();
</script></body></html>`
const allow = { limit: async () => ({ success: true }) }
const deny = { limit: async () => ({ success: false }) }

function api(results = [documentText], overrides = {}) {
  const calls = []
  const env = {
    PER_IP: allow,
    PER_SITE: allow,
    MODEL: 'fixture',
    GENERATION_ENABLED: 'true',
    AI: {
      run: async (model, params) => {
        calls.push(params)
        if (results[calls.length - 1] instanceof Error) throw results[calls.length - 1]
        return { response: await results[calls.length - 1] }
      },
    },
    ...overrides,
  }
  const invoke = (data = {}, options = {}) =>
    worker.fetch(
      new Request('https://unit.test/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '做一个计数器', ...data }),
        ...options,
      }),
      env,
    )
  return { invoke, calls, env }
}

test('health reports bindings only; unknown routes and wrong methods do not invoke the model', async () => {
  const { env, calls } = api()
  const get = (path) => worker.fetch(new Request('https://unit.test/api/' + path), env)
  assert.deepEqual(await (await get('health')).json(), { ok: true, enabled: true, binding: true })
  assert.equal((await get('other')).status, 404)
  assert.equal((await get('generate')).status, 405)
  assert.equal(calls.length, 0)
})

test('readiness fails closed for missing configuration without spending model quota', async () => {
  for (const missing of [
    { AI: {} },
    { MODEL: '  ' },
    { PER_IP: null },
    { PER_SITE: {} },
    { GENERATION_ENABLED: 'false' },
  ]) {
    const { env, calls, invoke } = api([], missing)
    const health = await worker.fetch(new Request('https://unit.test/api/health'), env)
    assert.equal(health.status, 503)
    assert.equal(health.headers.get('Cache-Control'), 'no-store')
    assert.equal((await health.json()).ok, false)
    assert.equal((await invoke()).status, 503)
    assert.equal(calls.length, 0)
  }
})

test('accepts complete HTML and strips model fences', () => {
  assert.equal(checkDocument(documentText).html, documentText)
  assert.equal(checkDocument('\x60\x60\x60html\n' + documentText + '\n\x60\x60\x60').html, documentText)
})

test('rejects incomplete HTML, oversized and missing state calls', () => {
  for (const doc of [
    '<html>',
    ' ',
    null,
    documentText.replace('加一', '字'.repeat(11000)),
    documentText.replace('window.saveState(state)', ''),
    documentText.replace('window.loadState', 'mock'),
    documentText.replace('const state', 'window.saveState = () => {}; const state'),
  ]) {
    assert.ok(checkDocument(doc).issue)
  }
})

test('rejects common resource, messaging, storage and navigation dependencies', () => {
  for (const code of [
    '<iframe></iframe>',
    '<script src="a.js"></script>',
    '<img src="a.png">',
    '<link>',
    '<form action="/api">',
    'localStorage',
    'window.parent',
    'window.open()',
    'XMLHttpRequest',
    'postMessage(1)',
    'location.href="x"',
    'fetch("/api")',
    'navigator.clipboard',
    'new Function()',
  ]) {
    assert.ok(checkDocument(documentText.replace('加一', code)).issue, code)
  }
})

test('edits send source and prompt only, preserving the response contract', async () => {
  const { invoke, calls } = api()
  const r = await invoke({ prompt: '  换标题   ', baseHtml: documentText, unrelated: 'private' })
  assert.equal(r.status, 200)
  const json = await r.json()
  assert.equal(json.html, documentText)
  assert.equal(json.attempts, 1)
  assert.equal(typeof json.elapsedMs, 'number')
  assert.deepEqual(JSON.parse(calls[0].messages[1].content), {
    request: '换标题',
    previousHtml: documentText,
  })
})

test('only structural failure retries once, and invalid results never replace the application', async () => {
  const repaired = api(['broken', documentText])
  const r = await repaired.invoke()
  assert.equal((await r.json()).attempts, 2)
  assert.match(repaired.calls[1].messages[0].content, /Correction/)
  const failed = api(['broken', 'invalid', documentText])
  const error = await failed.invoke()
  assert.equal(error.status, 422)
  assert.equal((await error.json()).html, undefined)
  assert.equal(failed.calls.length, 2)
})

test('rejects malformed, oversized, wrong type and cross-origin input before inference', async () => {
  const { invoke, calls } = api()
  for (const data of [
    { prompt: ' ' },
    { prompt: 1 },
    { prompt: 'x'.repeat(801) },
    { baseHtml: 3 },
    { baseHtml: '字'.repeat(10001) },
  ])
    assert.equal((await invoke(data)).status, 400)
  assert.equal((await invoke({}, { body: '{' })).status, 400)
  assert.equal((await invoke({ unexpected: 'x'.repeat(65000) })).status, 400)
  assert.equal((await invoke({}, { headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal((await invoke({}, { headers: { Origin: 'https://elsewhere.test' } })).status, 403)
  assert.equal(calls.length, 0)
})

test('rate limits, kill switch and absent bindings stop model calls', async () => {
  for (const [binding, status] of [
    [{ PER_IP: deny }, 429],
    [{ PER_SITE: deny }, 429],
    [{ PER_IP: undefined }, 503],
    [{ GENERATION_ENABLED: 'false' }, 503],
    [{ AI: null }, 503],
  ]) {
    const { invoke, calls } = api([], binding)
    const r = await invoke()
    assert.equal(r.status, status)
    if (status === 429) assert.equal(r.headers.get('Retry-After'), '60')
    assert.equal(calls.length, 0)
  }
})

test('upstream failures remain private', async () => {
  const { invoke, calls } = api([new Error('private upstream details')])
  const r = await invoke()
  assert.equal(r.status, 502)
  assert.doesNotMatch(await r.text(), /private/)
  assert.equal(calls.length, 1)
})

test('timeout limits waiting and prevents a retry after the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish
  const { invoke, calls } = api([
    new Promise((resolve) => {
      finish = resolve
    }),
  ])
  const pending = invoke()
  await new Promise((resolve) => setImmediate(resolve))
  t.mock.timers.tick(75001)
  assert.equal((await pending).status, 504)
  finish('broken')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.length, 1)
})
