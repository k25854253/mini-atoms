import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { validChecks } from '../src/checks.js'

const source = readFileSync(new URL('../public/preview.js', import.meta.url), 'utf8')
const toggle = [
  ['toggle', 'enabled'],
  ['checked', 'enabled', 'true'],
]
const clear = [
  ['click', 'clear'],
  ['value', 'query', ''],
]
const remove = [
  ['click', 'remove'],
  ['absent', 'cart', '书包'],
]

// Run only the platform's command interpreter with controlled DOM doubles.
function host(controls = {}, rows = []) {
  const context = {
    document: {
      querySelectorAll: (s) =>
        s.startsWith('li,') ? rows : [controls[s.split('"')[1]]].filter(Boolean),
    },
    getComputedStyle: (el) => el.style || {},
    setTimeout: (fn) => fn(),
  }
  runInNewContext(source, context)
  return context
}
function element(kind, props = {}) {
  return {
    closest: () => null,
    getClientRects: () => [{ width: 24, height: 24 }],
    checkVisibility: () => true,
    matches: (s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .includes(kind),
    ...props,
  }
}
const button = (click) => element('button', { click })
const check = () =>
  element('input[type="checkbox"]', {
    checked: false,
    click() {
      this.checked = !this.checked
    },
  })

test('the browser and Worker accept the same safe interaction vocabulary', () => {
  const { validSteps } = host()
  for (const steps of [
    toggle,
    clear,
    remove,
    [...toggle, ['toggle', 'enabled'], ['checked', 'enabled', 'false']],
  ]) {
    assert.equal(validChecks(steps), true)
    assert.equal(validSteps(steps), true)
  }
  for (const steps of [
    [toggle[0], ['checked', 'enabled', 'yes']],
    [toggle[0], ['checked', 'enabled', true]],
    [['toggle', 'bad.name'], toggle[1]],
    [
      ['click', 'remove'],
      ['absent', 'cart', ''],
    ],
    [
      ['click', 'remove'],
      ['value', 'query', '  '],
    ],
    [
      ['click', 'remove'],
      ['script', 'a', 'x'],
    ],
    [...toggle, ['toggle', 'enabled']],
    Array(6).fill(toggle).flat(),
  ]) {
    assert.equal(validChecks(steps), false)
    assert.equal(validSteps(steps), false)
  }
})

test('native and ARIA controls must change state; restored checks never click again', async () => {
  const enabled = check()
  const { exercise } = host({ enabled })
  assert.equal(await exercise(toggle, () => {}), undefined)
  assert.equal(await exercise(toggle, () => {}, true), undefined)
  assert.equal(enabled.checked, true)
  enabled.checked = false
  assert.equal(await exercise(toggle, () => {}, true), 'assert')
  const aria = element('[role="switch"]', {
    state: false,
    getAttribute: () => String(aria.state),
    click() {
      this.state = !this.state
    },
  })
  const a = host({ enabled: aria })
  assert.equal(await a.exercise([['click', 'enabled'], toggle[1]], () => {}), undefined)
  aria.click = () => {}
  const log = element('output', { innerText: '等待' })
  const stale = host({ enabled: aria, log, run: button(() => (log.innerText = '完成')) })
  assert.equal(
    await stale.exercise([['click', 'run'], ['text', 'log', '完成'], ...toggle], () => {}),
    'unchanged',
  )
})

test('a missing marker resolves only a unique row and visible checkbox; disabled, hidden or tiny controls fail', async () => {
  const box = check()
  const row = element('li', { querySelectorAll: () => [box] })
  assert.equal(await host({}, [row]).exercise(toggle, () => {}), undefined)
  assert.equal(await host({}, [row, row]).exercise(toggle, () => {}), 'missing')
  row.querySelectorAll = () => [box, check()]
  assert.equal(await host({}, [row]).exercise(toggle, () => {}), 'missing')
  for (const overrides of [
    { checkVisibility: () => false },
    { style: { pointerEvents: 'none' } },
    { style: { opacity: '0' } },
    { getClientRects: () => [{ width: 1, height: 1 }] },
    {
      style: {
        appearance: 'none',
        borderWidth: '0px',
        outlineWidth: '0px',
        backgroundColor: 'rgba(0, 0, 0, 0)',
        backgroundImage: 'none',
        boxShadow: 'none',
        content: 'none',
      },
    },
  ]) {
    const enabled = Object.assign(check(), overrides)
    assert.ok(await host({ enabled }).exercise(toggle, () => {}))
    assert.equal(enabled.checked, false)
  }
})

test('absence requires a visible prior item and a surviving result container', async () => {
  const cart = element('output', { innerText: '书包' })
  const controls = { cart, remove: button(() => (cart.innerText = '')) }
  const { exercise } = host(controls)
  assert.equal(await exercise(remove, () => {}), undefined)
  assert.equal(await exercise(remove, () => {}, true), undefined)
  assert.equal(await exercise(remove, () => {}), 'unchanged')
  cart.innerText = '书包'
  controls.remove = button(() => {})
  assert.equal(await exercise(remove, () => {}), 'assert')
  controls.remove = button(() => delete controls.cart)
  assert.equal(await exercise(remove, () => {}), 'missing')
})

test('empty field assertions require an actual reset rather than an unchanged default', async () => {
  const query = element('input', { value: '关键字' })
  const { exercise } = host({ query, clear: button(() => (query.value = '')) })
  assert.equal(await exercise(clear, () => {}), undefined)
  assert.equal(await exercise(clear, () => {}), 'unchanged')
})

test('persistence requires a snapshot and an exact assertion in a fresh stage; transient tests skip reload', async () => {
  const h = host()
  h.document.createElement = () => ({ style: {}, remove() {}, setAttribute() {} })
  h.document.body = { append() {} }
  let calls = 0
  h.stage = async (_host, _html, seed) => {
    calls++
    if (calls === 2) assert.equal(seed.enabled, true)
    return { enabled: true }
  }
  const run = (steps, save) => h.runChecks('', steps, null, null, save, false)
  assert.ok((await run(toggle, true)).ok)
  assert.equal(calls, 2)
  assert.ok((await run(toggle, false)).ok)
  assert.equal(calls, 3)
  assert.equal(
    (
      await run(
        [
          ['click', 'save'],
          ['changed', 'log'],
        ],
        true,
      )
    ).reason,
    'restore',
  )
  h.stage = async () => undefined
  assert.equal((await run(toggle, true)).reason, 'restore')
})
