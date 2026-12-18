import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createContext, runInContext, Script } from 'node:vm'
import { createProject, isProject } from '../src/project.js'
import { zip } from '../src/compiler.js'
import { strFromU8, unzipSync } from 'fflate'

// Load only the trusted host code. No model output is executed by Node.
const source = readFileSync(new URL('../public/preview.js', import.meta.url), 'utf8')
function host() {
  const data = new Map()
  const context = createContext({
    localStorage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
    },
  })
  runInContext(source, context)
  return { data, context }
}

test('a stale tab cannot replace a newer project list', () => {
  const { data, context } = host()
  const a = context.localStore('projects')
  const b = context.localStore('projects')
  a.write([{ id: 1 }])
  b.write([])
  assert.ok(b.error)
  assert.deepEqual(JSON.parse(data.get('projects')), [{ id: 1 }])
})

test('unreadable or incompatible stored data is preserved', () => {
  const { data, context } = host()
  for (const existing of ['{incomplete', '{}']) {
    data.set('projects', existing)
    const state = context.localStore('projects', Array.isArray)
    state.write([])
    assert.ok(state.error)
    assert.equal(data.get('projects'), existing)
  }
})

test('a storage quota error remains visible until a write succeeds', () => {
  const { data, context } = host()
  const state = context.localStore('projects')
  const put = context.localStorage.setItem
  context.localStorage.setItem = () => {
    throw new Error('quota')
  }
  state.write([1])
  assert.ok(state.error)
  assert.equal(data.size, 0)
  context.localStorage.setItem = put
  state.write([2])
  assert.equal(state.error, '')
  assert.equal(data.get('projects'), '[2]')
})

test('standalone export keeps records out and its bootstrap parses', () => {
  const { data, context } = host()
  data.set('project', JSON.stringify({ text: 'local-record-marker' }))
  const page = context.exportPage('<html><body><button>计数</button></body></html>', 'project')
  assert.doesNotMatch(page, /local-record-marker/)
  const script = page.match(/<script>([\s\S]+)<\/script>/)[1]
  assert.doesNotThrow(() => new Script(script))
})

test('the ZIP contains the identical complete project, including Unicode source, without records', async () => {
  const files = createProject({
    'src/App.jsx':
      "import Panel from './Panel.jsx'\nexport default function App(){return <Panel/>}",
    'src/Panel.jsx': 'export default function Panel(){return <button>计数</button>}',
    'src/styles.css': 'button{color:blue}',
  })
  assert.ok(isProject(files))
  const archive = await zip(files).arrayBuffer()
  const entries = unzipSync(new Uint8Array(archive))
  assert.equal(Object.keys(entries).length, 6)
  for (const [path, code] of Object.entries(files)) assert.equal(strFromU8(entries[path]), code)
  for (const changed of [
    { ...files, '../extra.js': 'bad' },
    { ...files, 'package.json': '{}' },
    { ...files, 'src/main.jsx': '' },
    { ...files, data: 'private record' },
  ])
    assert.throws(() => zip(changed))
})

test('visible output must change and match the expected numeric result after clicking', async () => {
  const { context } = host()
  let total = '0',
    after = '7'
  const visible = { closest: () => null, getClientRects: () => [{}], matches: () => false }
  const output = {
    ...visible,
    get innerText() {
      return total
    },
  }
  const run = {
    ...visible,
    matches: (sel) => sel.startsWith('button'),
    click: () => {
      total = after
    },
  }
  context.document = { querySelectorAll: (sel) => (sel.includes('"total"') ? [output] : [run]) }
  context.getComputedStyle = () => ({ pointerEvents: 'auto' })
  context.setTimeout = (fn) => fn()
  const scenario = [
    ['click', 'run'],
    ['number', 'total', '7'],
  ]
  const check = () => context.exercise(scenario, () => {})
  assert.ok(context.validSteps(scenario))
  assert.equal(await check(), undefined)
  assert.equal(await check(), 'unchanged')
  for (after of ['17', '-7', '7.1', '7 / 10']) assert.equal(await check(), 'assert')
  after = '7.00 元'
  assert.equal(await check(), undefined)
  assert.equal(
    context.validSteps([
      ['click', 'a]'],
      ['changed', 'result'],
    ]),
    false,
  )
  assert.equal(
    context.validSteps([
      ['key', 'ArrowUp'],
      ['changed', 'board'],
    ]),
    true,
  )
})

test('allow an unchanged baseline only when another expected result changes', async () => {
  const { context } = host()
  const visible = { closest: () => null, getClientRects: () => [{}], matches: () => false }
  const controls = {
    limit: { ...visible, innerText: '43.20' },
    remaining: { ...visible, innerText: '43.20' },
    calculate: { ...visible, matches: (s) => s.startsWith('button'), click() {} },
    record: {
      ...visible,
      matches: (s) => s.startsWith('button'),
      click() {
        controls.remaining.innerText = '33.20'
      },
    },
  }
  context.document = { querySelectorAll: (s) => [controls[s.split('"')[1]]] }
  context.getComputedStyle = () => ({ pointerEvents: 'auto' })
  context.setTimeout = (fn) => fn()
  const steps = [
    ['click', 'calculate'],
    ['number', 'limit', '43.2'],
    ['click', 'record'],
    ['number', 'remaining', '33.2'],
  ]
  const check = () => context.exercise(steps, () => {})
  assert.equal(await check(), undefined)
  assert.equal(await check(), 'unchanged')
  controls.limit.innerText = '45'
  assert.equal(await check(), 'assert')
  controls.limit.innerText = '43.2'
  steps[1] = ['changed', 'limit']
  assert.equal(await check(), 'unchanged')
})

test('restoring a snapshot rechecks only final values without repeating user actions', async () => {
  const { context } = host()
  const results = { total: '10', balance: '33.20' }
  context.document = {
    querySelectorAll(sel) {
      const name = sel.split('"')[1]
      assert.ok(name in results, 'reload must not replay actions or earlier expectations')
      return [
        {
          closest: () => null,
          getClientRects: () => [{}],
          matches: () => false,
          innerText: results[name],
        },
      ]
    },
  }
  context.setTimeout = (fn) => fn()
  const steps = [
    ['click', 'clear'],
    ['number', 'total', '0'],
    ['click', 'add'],
    ['number', 'total', '10'],
    ['number', 'balance', '33.2'],
  ]
  const checked = []
  const reload = () => context.exercise(steps, (index) => checked.push(index), true)
  assert.equal(await reload(), undefined)
  assert.deepEqual(checked, [3, 4])
  results.total = '0'
  assert.equal(await reload(), 'assert')
  assert.equal(checked.at(-1), 3)
  results.total = '10.00'
  results.balance = '43.2'
  assert.equal(await reload(), 'assert')
  assert.equal(checked.at(-1), 4)
})

function listScenario() {
  const { context } = host()
  const task = '提交申请'
  const steps = [
    ['fill', 'name', task],
    ['click', 'add'],
    ['text', 'items', task],
  ]
  const visible = {
    closest: () => null,
    getClientRects: () => [{}],
    matches: () => false,
    checkVisibility: () => true,
  }
  let value = ''
  const input = Object.create({
    ...visible,
    set value(text) {
      value = text
    },
    get value() {
      return value
    },
    matches: (selector) => selector.startsWith('input,textarea'),
    dispatchEvent() {},
  })
  const rows = []
  const list = { ...visible, querySelectorAll: () => rows, matches: (s) => s.startsWith('ul') }
  const add = {
    ...visible,
    matches: (s) => s.startsWith('button'),
    click: () => rows.push({ ...visible, text: value }),
  }
  const controls = { name: [input], add: [add], items: [] }
  const lists = [list]
  context.document = {
    querySelectorAll: (s) => (s.startsWith('ul') ? lists : controls[s.split('"')[1]]),
    createTreeWalker(row) {
      let pending = true
      return {
        currentNode: { nodeValue: row.text, parentElement: row },
        nextNode() {
          const active = pending
          pending = false
          return active
        },
      }
    },
  }
  context.NodeFilter = { SHOW_TEXT: 4 }
  context.Event = class {}
  context.getComputedStyle = () => ({ pointerEvents: 'auto' })
  context.setTimeout = (fn) => fn()
  return {
    rows,
    list,
    lists,
    add,
    controls,
    task,
    check: (restore = false, saved = true) =>
      context.exercise(
        steps,
        () => {},
        restore,
        () => saved,
      ),
  }
}

test('a list with no forwarded marker must contain the new visible entry after reload', async () => {
  const { rows, task, check } = listScenario()
  assert.equal(await check(), undefined)
  assert.equal(rows[0].text, task)
  assert.equal(await check(true), undefined)
  assert.equal(rows.length, 1)
  rows.length = 0
  assert.equal(await check(true), 'missing')
  assert.equal(await check(false, false), 'restore')
})

test('an ambiguous list, an invisible row or a pre-existing entry cannot pass', async () => {
  const ambiguous = listScenario()
  ambiguous.lists.push(ambiguous.list)
  assert.equal(await ambiguous.check(), 'missing')
  const stale = listScenario()
  stale.rows.push({ ...stale.list, text: stale.task })
  assert.equal(await stale.check(), 'unchanged')
  const hidden = listScenario()
  hidden.controls.items.push(hidden.list)
  hidden.add.click = () =>
    hidden.rows.push({ ...hidden.list, text: hidden.task, checkVisibility: () => false })
  assert.equal(await hidden.check(), 'assert')
})
