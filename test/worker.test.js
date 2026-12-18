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
    .replace(
      "import Panel from './Panel.jsx'",
      "import Panel from './Panel'; import './styles.css'",
    )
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
    answer.replace(
      'return <output>',
      'const label = useMemo(() => count, [count]); return <output>',
    ),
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

const suite = { verify: true, suite: true }
const addCase = {
  id: 1,
  title: '新增条目',
  save: false,
  steps: [
    ['fill', 'item', '松子7153'],
    ['click', 'add'],
    ['text', 'list', '松子7153'],
  ],
}
test('an incomplete proposed plan cannot silently drop explicit independent requirements', async () => {
  const prompt =
    '做一个采购清单，可以添加物品、勾选完成、删除物品，刷新后保留物品和完成状态，配色美观。'
  const { invoke, calls } = api([JSON.stringify([addCase]), answer])
  const result = await (await invoke({ ...suite, prompt })).json()
  assert.equal(result.cases.length, 5)
  const [add, check, remove, restore, manual] = result.cases
  assert.deepEqual(add.steps, addCase.steps)
  assert.deepEqual(check.steps.slice(-3), [
    ['toggle', 'done'],
    ['checked', 'done', 'true'],
    add.steps[2],
  ])
  assert.equal(remove.steps.at(-1)[0], 'absent')
  assert.equal(restore.save, true)
  assert.deepEqual(restore.steps, check.steps)
  assert.deepEqual(manual, { title: '配色美观', steps: [], save: false })
  assert.doesNotMatch(JSON.stringify(calls[1]), /松子7153/)
  assert.match(calls[1].messages[0].content, /data-check="done"/)
  assert.match(calls[1].messages[0].content, /data-check="remove"/)
})
test('calculator edits retain the old tests and add the new action, with no replanning on failure', async () => {
  const one = {
    title: '加一',
    steps: [
      ['click', 'inc'],
      ['number', 'count', '1'],
    ],
    save: false,
  }
  const reset = {
    id: 1,
    title: '归零',
    steps: [...one.steps, ['click', 'zero'], ['number', 'count', '0']],
    save: false,
  }
  const { invoke, calls } = api([JSON.stringify([reset]), answer, answer])
  const data = { ...suite, baseFiles: checkProject(answer).files, prompt: '归零', cases: [one] }
  const { cases } = await (await invoke(data)).json()
  assert.deepEqual(cases, [one, { title: '归零', steps: reset.steps, save: false }])
  const failure = { index: 1, caseIndex: 0, reason: 'assert', extra: 'private marker' }
  const failures = [{ index: 2, caseIndex: 1, reason: 'missing' }]
  const next = await (await invoke({ ...data, cases, failure, failures })).json()
  assert.deepEqual(next.cases, cases)
  assert.equal(calls.length, 3)
  const repair = JSON.parse(calls[2].messages[1].content)
  assert.deepEqual(
    repair.failedCases.map((c) => [c.title, c.step, c.reason]),
    [
      ['加一', 2, 'assert'],
      ['归零', 3, 'missing'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(calls), /private marker/)
})
test('non-list goals are matched by id, out-of-order plans and missing goals stay distinguishable', async () => {
  const plan = [
    {
      id: 3,
      steps: [
        ['fill', 'x', '419'],
        ['click', 'clear'],
        ['value', 'x', ''],
      ],
    },
    {
      id: 1,
      steps: [
        ['fill', 'a', '14'],
        ['fill', 'b', '7'],
        ['click', 'divide'],
        ['number', 'result', 2],
      ],
    },
    {
      id: 4,
      save: true,
      steps: [
        ['click', 'show'],
        ['changed', 'status'],
      ],
    },
  ]
  const { invoke } = api([plan, answer])
  const result = await (
    await invoke({ ...suite, prompt: '除法运算，检查除数为零，清空输入，刷新保留结果' })
  ).json()
  assert.equal(result.cases.length, 4)
  assert.deepEqual(result.cases[0].steps.at(-1), ['number', 'result', '2'])
  assert.equal(result.cases[1].steps.length, 0)
  assert.deepEqual(result.cases[2].steps.at(-1), ['value', 'x', ''])
  assert.deepEqual(result.cases[3].steps, result.cases[0].steps)
  assert.equal(result.cases[3].save, true)
})
test('invalid or fabricated cases and failures cannot reach the model', async () => {
  const { invoke, calls } = api()
  const { id, ...item } = addCase
  const data = { ...suite, baseFiles: checkProject(answer).files, cases: [item] }
  for (const extra of [
    { verify: false },
    { cases: [] },
    { cases: [item, ...Array(10).fill(item)] },
    { cases: [{ ...item, script: 'no' }] },
    {
      cases: [
        {
          ...item,
          steps: [
            ['toggle', 'ok'],
            ['checked', 'ok', 'yes'],
          ],
        },
      ],
    },
    {
      cases: [
        {
          ...item,
          steps: [
            ['toggle', 'bad"]'],
            ['checked', 'ok', 'true'],
          ],
        },
      ],
    },
    {
      cases: [
        {
          ...item,
          steps: [
            ['click', 'a'],
            ['eval', 'b'],
          ],
        },
      ],
    },
    {
      cases: [
        {
          ...item,
          steps: [
            ['click', 'a'],
            ['changed', 'b'],
          ],
          save: true,
        },
      ],
    },
    { failure: { caseIndex: 1, index: 1, reason: 'missing' } },
    { failure: { caseIndex: 0, index: 3, reason: 'missing' } },
    { failure: { caseIndex: 0, index: 0, reason: 'raw error' } },
    { failures: [{ caseIndex: 0, index: 0, reason: 'missing' }] },
    { baseFiles: undefined },
    { checks: item.steps },
    { legacyPrompt: 'x'.repeat(801) },
  ])
    assert.equal((await invoke({ ...data, ...extra })).status, 400)
  assert.equal(calls.length, 0)
})
test('manual, unparseable and excessive plans do not fabricate successes', async () => {
  const { invoke } = api([
    'malformed',
    'malformed',
    answer,
    Array.from({ length: 10 }, (_, i) => ({ id: i + 1, steps: [] })),
    answer,
  ])
  const a = await (await invoke({ ...suite, prompt: '卡片，阴影' })).json()
  assert.deepEqual(
    a.cases.map((c) => c.steps),
    [[], []],
  )
  const b = await (
    await invoke({ ...suite, prompt: Array.from({ length: 14 }, (_, i) => '要求' + i).join('，') })
  ).json()
  assert.equal(b.cases.length, 10)
  assert.match(b.cases.at(-1).title, /上限/)
})
test('when the model omits persistence reuse a nonzero numeric result, never a reset or empty state', async () => {
  const prompt = '做一个计数器，可以加一、减一、归零，刷新后保留计数。'
  const inc = [
    ['click', 'inc'],
    ['number', 'count', '1'],
  ]
  const plan = [
    { id: 1, steps: inc },
    {
      id: 2,
      steps: [
        ['click', 'inc'],
        ['click', 'dec'],
        ['number', 'count', '0'],
      ],
    },
    {
      id: 3,
      steps: [
        ['click', 'inc'],
        ['click', 'reset'],
        ['number', 'count', '0'],
      ],
    },
    { id: 4, steps: [] },
  ]
  const { invoke } = api([plan, answer])
  const { cases } = await (await invoke({ ...suite, prompt })).json()
  assert.equal(cases.length, 4)
  assert.deepEqual(cases[2].steps, [...inc, ['click', 'reset'], ['number', 'count', '0']])
  assert.deepEqual(cases[3], { title: '刷新后保留计数', steps: inc, save: true })
})
test('a compact independent retry can recover calculation, clear and reload cases', async () => {
  const prompt = '做一个价格工具，计算商品半价，清空输入并把结果重置为零，刷新后保留计算结果。'
  const half = [
    ['fill', 'price', '12'],
    ['click', 'compute'],
    ['number', 'amount', '6'],
  ]
  const { invoke, calls } = api(['invalid plan', JSON.stringify(half), answer])
  const { cases } = await (await invoke({ ...suite, prompt })).json()
  assert.equal(calls.length, 3)
  assert.equal(cases.length, 3)
  assert.deepEqual(cases[0].steps, half)
  assert.deepEqual(cases[1].steps, [
    ...half,
    ['click', 'clear'],
    ['value', 'price', ''],
    ['number', 'amount', '0'],
  ])
  assert.equal(cases[2].save, true)
  assert.deepEqual(cases[2].steps, half)
})
test('ambiguous stored outputs are not guessed', async () => {
  const plan = [
    {
      id: 1,
      steps: [
        ['click', 'add'],
        ['number', 'sum', '5'],
      ],
    },
    {
      id: 2,
      steps: [
        ['click', 'show'],
        ['number', 'tax', '1'],
      ],
    },
  ]
  const { invoke } = api([plan, answer])
  const data = await (
    await invoke({ ...suite, prompt: '金额合计，计算税金，刷新后保留结果' })
  ).json()
  assert.deepEqual(data.cases[2].steps, [])
})
