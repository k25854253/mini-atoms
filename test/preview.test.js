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
    'src/App.jsx': "import Panel from './Panel.jsx'\nexport default function App(){return <Panel/>}",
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
