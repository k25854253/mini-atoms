import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { checkProject } from '../src/worker.js'
import { isProject } from '../src/project.js'

const legacy = '<!doctype html><html><body><button>计数</button></body></html>'
const answer = `@@file src/App.jsx
import React, { useState } from 'react'
import Panel from './Panel.jsx'
export default function App() {
  const [data,setData] = useState(() => window.loadState({count:0}))
  function inc(){
    const next = { ...data, count:data.count+1 }
    setData(next)
    window.saveState(next)
  }
  return <main><button onClick={inc}>加一</button><Panel count={data.count}/></main>
}
@@file src/Panel.jsx
import React from 'react'
export default function Panel({ count }) {
  return <output>总计 {count}</output>
}
@@file src/styles.css
main { color: #225; }`
const allow = { limit: async () => ({ success: true }) }
const deny = { limit: async () => ({ success: false }) }

function api(results = [answer], overrides = {}) {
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

test('generates linked React modules, stylesheet and trusted Vite scaffold', () => {
  const { files } = checkProject(answer)
  assert.ok(isProject(files))
  assert.match(files['src/App.jsx'], /import Panel from '\.\/Panel\.jsx'/)
  assert.match(files['src/Panel.jsx'], /总计/)
  assert.match(files['src/styles.css'], /#225/)
  assert.ok(files['src/main.jsx'] && files['index.html'])
  assert.equal(JSON.parse(files['package.json']).scripts.build, 'vite build')
})

test('normalizes path variants, named-only React imports and model fences', () => {
  const fenced = answer
    .replace('import React, { useState }', 'import { useState }')
    .replace("import Panel from './Panel.jsx'", "import Panel from './Panel'; import './styles.css'")
    .replace('@@file src/App.jsx', '// src/App.jsx\n\x60\x60\x60jsx')
    .replace('@@file src/Panel.jsx', '\x60\x60\x60\n@@file src/Panel.jsx')
    .replace('@@file src/styles.css', '/* src/styles.css */')
  const { files } = checkProject(fenced)
  assert.ok(isProject(files))
  assert.match(files['src/App.jsx'], /import React from 'react'/)
  assert.match(files['src/App.jsx'], /import Panel from '\.\/Panel\.jsx'/)
  assert.doesNotMatch(files['src/App.jsx'], /styles\.css/)
})

test('rejects HTML-only output, missing or duplicate files, traversal, truncation and unlinked modules', () => {
  for (const text of [
    legacy,
    '',
    null,
    answer.slice(0, -1),
    answer.replace('加一', '字'.repeat(11000)),
    answer.replace('@@file src/Panel.jsx', ''),
    answer.replace('src/styles.css', '../../styles.css'),
    answer + '\n@@file package.json\n{}',
    answer + '\n@@file src/App.jsx\n{}',
    answer.replace('export default function Panel', 'function Panel'),
    answer.replace('<Panel count={data.count}/>', ''),
    answer.replace('onClick', 'noHandlers'),
    answer.replace('window.saveState(next)', ''),
    answer.replace('window.loadState', 'mock'),
    answer.replace('const next', 'window.saveState = () => {}; const next'),
  ])
    assert.ok(checkProject(text).issue)
})

test('rejects common import, network, messaging, storage and navigation dependencies', () => {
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
    'while (true) {}',
    "import('react')",
    "import Chart from 'chart.js'",
    "export * from './other.js'",
    '<div dangerouslySetInnerHTML={{ __html: data }} />',
    "require('./path')",
  ])
    assert.ok(checkProject(answer.replace('加一', code)).issue, code)
  assert.ok(checkProject(answer.replace('#225', 'url(https://unit.test)')).issue)
})

test('edits send only the three editable sources and prompt, not live records', async () => {
  const { invoke, calls } = api()
  const { files } = checkProject(answer)
  const r = await invoke({ prompt: '  换标题   ', baseFiles: files, data: { secret: 'private' } })
  assert.equal(r.status, 200)
  const json = await r.json()
  assert.deepEqual(json.files, files)
  assert.equal(json.html, undefined)
  assert.equal(json.attempts, 1)
  assert.equal(typeof json.elapsedMs, 'number')
  assert.deepEqual(JSON.parse(calls[0].messages[1].content), {
    request: '换标题',
    previousFiles: {
      'src/App.jsx': files['src/App.jsx'],
      'src/Panel.jsx': files['src/Panel.jsx'],
      'src/styles.css': files['src/styles.css'],
    },
  })
})

test('legacy edits accept single HTML as context but always return multi-file projects', async () => {
  const { invoke, calls } = api()
  const r = await invoke({ prompt: '迁移', baseHtml: legacy, data: 'private' })
  assert.ok(isProject((await r.json()).files))
  assert.deepEqual(JSON.parse(calls[0].messages[1].content), {
    request: '迁移',
    previousHtml: legacy,
  })
})

test('only structural failure retries once, and invalid results never replace the application', async () => {
  const repaired = api(['broken', answer])
  const r = await repaired.invoke()
  assert.equal((await r.json()).attempts, 2)
  assert.match(repaired.calls[1].messages[0].content, /Correction/)
  const failed = api(['broken', 'invalid', answer])
  const error = await failed.invoke()
  assert.equal(error.status, 422)
  assert.equal((await error.json()).files, undefined)
  assert.equal(failed.calls.length, 2)
})

test('rejects malformed, oversized, wrong type and cross-origin input before inference', async () => {
  const { invoke, calls } = api()
  for (const data of [
    { prompt: ' ' },
    { prompt: 1 },
    { prompt: 'x'.repeat(801) },
    { baseHtml: 3 },
    { baseFiles: null },
    { baseFiles: {} },
    { baseFiles: { 'src/App.jsx': 'x' } },
    { baseFiles: checkProject(answer).files, baseHtml: legacy },
    { baseFiles: { ...checkProject(answer).files, '../README.md': 'bad' } },
    { baseFiles: { ...checkProject(answer).files, 'src/App.jsx': '字'.repeat(10001) } },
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

test('normalizes missing hook imports within the module that uses them', () => {
  const { files } = checkProject(
    answer.replace('return <output>', 'const label = useMemo(() => count, [count]); return <output>'),
  )
  assert.match(files['src/Panel.jsx'], /import { useMemo } from 'react'/)
  assert.doesNotMatch(files['src/App.jsx'], /useMemo/)
})

test('a failed retry exposes only an actionable category, never rejected source', async () => {
  const invalid = answer.replace('加一', 'localStorage test-marker')
  const { invoke } = api([invalid, invalid])
  const response = await invoke()
  assert.equal(response.status, 422)
  const message = (await response.json()).error
  assert.match(message, /不支持的浏览器功能/)
  assert.doesNotMatch(message, /test-marker|localStorage/)
})

const steps = [
  ['fill', 'amount', '7153'],
  ['click', 'commit'],
  ['number', 'sum', '7153'],
]
test('plans before generating, withholds the answers and never replans during a repair', async () => {
  const { invoke, calls } = api([JSON.stringify(steps), answer, answer, answer])
  const first = await (await invoke({ verify: true })).json()
  assert.deepEqual(first.checks, steps)
  assert.equal(calls.length, 2)
  assert.match(calls[0].messages[0].content, /acceptance tester/)
  assert.match(calls[1].messages[0].content, /data-check/)
  assert.doesNotMatch(JSON.stringify(calls[1]), /7153/)
  const edit = { verify: true, baseFiles: first.files, checks: steps }
  const next = await (await invoke(edit)).json()
  assert.deepEqual(next.checks, steps)
  assert.equal(calls.length, 3)
  const repaired = await (
    await invoke({
      ...edit,
      failure: { index: 2, reason: 'assert', html: 'IGNORE_MARKER' },
      data: { note: 'IGNORE_MARKER' },
    })
  ).json()
  assert.deepEqual(repaired.checks, steps)
  assert.equal(calls.length, 4)
  assert.match(calls[3].messages[0].content, /Failure at step 3, category assert/)
  assert.deepEqual(JSON.parse(calls[3].messages[1].content).failedCheck, steps)
  assert.doesNotMatch(JSON.stringify(calls), /IGNORE_MARKER/)
  assert.equal(repaired.files['src/main.jsx'], first.files['src/main.jsx'])
})

test('invalid steps and unbounded error details cannot trigger inference', async () => {
  const { invoke, calls } = api()
  const request = { verify: true, baseFiles: checkProject(answer).files, checks: steps }
  for (const checks of [
    [['eval', 'x'], steps[2]],
    [['click', 'a #b'], steps[2]],
    [['fill', 'x', 'a'.repeat(81)], steps[2]],
    [steps[1], ['number', 'y', 'Infinity']],
    [['key', 'Escape'], steps[2]],
    [steps[1]],
    [steps[2], steps[1]],
    Array(4).fill(steps).flat(),
  ]) {
    assert.equal((await invoke({ ...request, checks })).status, 400)
  }
  for (const failure of [
    { index: 3, reason: 'missing' },
    { index: -1, reason: 'input' },
    { index: 0, reason: 'raw output' },
  ])
    assert.equal((await invoke({ ...request, failure })).status, 400)
  assert.equal((await invoke({ ...request, baseFiles: undefined })).status, 400)
  assert.equal(calls.length, 0)
})

test('an unsupported plan explicitly returns no check and cannot inject code', async () => {
  for (const plan of ['[]', 'not json', '[["eval","badCommand"],["changed","list"]]']) {
    const { invoke, calls } = api([plan, plan, answer])
    const response = await (await invoke({ verify: true })).json()
    assert.equal(response.checks, null)
    assert.ok(isProject(response.files))
    assert.equal(calls.length, 3)
    assert.doesNotMatch(JSON.stringify(calls.slice(1)), /badCommand/)
  }
})

test('a repair that returns malformed modules stops without another model call', async () => {
  const { invoke, calls } = api(['invalid', answer])
  const response = await invoke({
    verify: true,
    baseFiles: checkProject(answer).files,
    checks: steps,
    failure: { index: 2, reason: 'assert' },
  })
  assert.equal(response.status, 422)
  assert.equal(calls.length, 1)
})

test('verified number puzzles exercise the visible score from a separate fixture', async () => {
  const { invoke, calls } = api([
    '{"theme":"mint"}\n<div><small>得分</small><strong> {score} </strong></div>',
  ])
  const result = await (await invoke({ prompt: '做一个 2048 游戏', verify: true })).json()
  assert.deepEqual(result.checks, [
    ['key', 'ArrowLeft'],
    ['number', 'score', '4'],
  ])
  assert.equal(result.boardSize, 4)
  assert.match(result.files['src/Panel.jsx'], /data-check="score"/)
  assert.equal(calls.length, 1)
})

test('an unusable first plan gets one simpler independent attempt before coding', async () => {
  const { invoke, calls } = api([
    '[]',
    '[["fill","amount",5],["click","add"],["number","total",5]]',
    answer,
  ])
  const result = await (await invoke({ verify: true, prompt: '记录时长并求和' })).json()
  assert.deepEqual(result.checks, [
    ['fill', 'amount', '5'],
    ['click', 'add'],
    ['number', 'total', '5'],
  ])
  assert.equal(calls.length, 3)
  assert.match(calls[2].messages[0].content, /data-check="total"/)
  assert.notEqual(calls[0].messages[0].content, calls[1].messages[0].content)
  assert.equal(calls[0].messages[1].content, calls[1].messages[1].content)
})

test('replans a copy of initial values before writing code without dropping genuine transitions', async () => {
  const prompt = '每月 30 天，每日 1.44 元，共 43.2 元。支持新增支出和查看已用总计。'
  const initial = [
    ['fill', 'days', '30'],
    ['fill', 'daily', '1.44'],
    ['click', 'calculate'],
    ['number', 'budget', '43.20'],
  ]
  const alternate = [...initial, ...steps]
  for (const [proposals, expected] of [
    [[initial, steps], steps],
    [[initial, initial], null],
    [[alternate], alternate],
    [[steps], steps],
  ]) {
    const { invoke, calls } = api([...proposals.map((plan) => JSON.stringify(plan)), answer])
    const result = await (await invoke({ verify: true, prompt })).json()
    assert.deepEqual(result.checks, expected)
    assert.equal(calls.length, proposals.length + 1)
    assert.ok(isProject(result.files))
  }
})
