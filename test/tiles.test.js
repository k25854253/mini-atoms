import { test } from 'node:test'
import assert from 'node:assert/strict'
import { engineSource } from '../src/tiles.js'

// Import only our own standalone rules. No model output runs in Node.
const moduleURL = 'data:text/javascript;base64,' + Buffer.from(engineSource).toString('base64')
const { slide, advance, start, canMove } = await import(moduleURL)

// Independent oracle: move each individual tile until blocked. A tile that
// already received a merge is locked for the remainder of this turn.
function reference(line, delta) {
  const copy = [...line]
  const locked = new Set()
  let points = 0
  for (let i = delta < 0 ? 0 : copy.length - 1; i >= 0 && i < copy.length; i -= delta) {
    if (!copy[i]) continue
    let j = i
    while (copy[j + delta] === 0) {
      copy[j + delta] = copy[j]
      copy[j] = 0
      j += delta
    }
    if (copy[j + delta] === copy[j] && !locked.has(j + delta)) {
      copy[j + delta] *= 2
      copy[j] = 0
      points += copy[j + delta]
      locked.add(j + delta)
    }
  }
  return { line: copy, points }
}

test('all 625 four-cell patterns in every row and column, in all four directions', () => {
  const values = [0, 2, 4, 8, 16]
  for (let code = 0; code < 625; code++) {
    const line = values.slice(0, 4).map((_, i) => values[Math.floor(code / 5 ** i) % 5])
    for (const dir of ['left', 'right', 'up', 'down']) {
      const horizontal = dir === 'left' || dir === 'right'
      const expected = reference(line, dir === 'left' || dir === 'up' ? -1 : 1)
      for (let k = 0; k < 4; k++) {
        const place = (tiles) => {
          const board = Array(16).fill(0)
          tiles.forEach((v, i) => {
            board[horizontal ? k * 4 + i : i * 4 + k] = v
          })
          return board
        }
        const actual = slide(Object.freeze(place(line)), dir)
        assert.deepEqual(actual.board, place(expected.line))
        assert.equal(actual.points, expected.points)
        assert.equal(
          actual.moved,
          expected.line.some((v, i) => v !== line[i]),
        )
      }
    }
  }
})

test('one merge per tile, independent lines and correct score including the target tile', () => {
  const rows = [
    [2, 2, 4, 0],
    [2, 2, 2, 2],
    [1024, 0, 1024, 0],
    [4, 4, 4, 8],
  ]
  assert.deepEqual(slide(rows.flat(), 'left'), {
    board: [
      [4, 4, 0, 0],
      [4, 4, 0, 0],
      [2048, 0, 0, 0],
      [8, 4, 8, 0],
    ].flat(),
    moved: true,
    points: 2068,
  })
})

test('start spawns twice, valid movement spawns once, blocked moves never call the RNG', () => {
  const draws = [0, 0.89, 0.999, 0.9]
  const board = Object.freeze(start(4, () => draws.shift()))
  assert.deepEqual(board, [2, ...Array(14).fill(0), 4])
  assert.equal(draws.length, 0)
  for (const n of [3, 4, 5, 6]) {
    const row = Object.freeze([2, ...Array(n * n - 1).fill(0)])
    for (const dir of ['left', 'up', 'unknown']) {
      assert.deepEqual(
        advance(row, dir, () => assert.fail('unexpected spawn')),
        {
          board: row,
          points: 0,
          moved: false,
          spawned: -1,
        },
      )
    }
    const turn = advance(row, 'down', () => 0)
    assert.equal(turn.points, 0)
    assert.equal(turn.spawned, 0)
    assert.equal(turn.board[n * (n - 1)], 2)
    assert.equal(turn.board.filter(Boolean).length, 2)
    assert.equal(row.filter(Boolean).length, 1)
  }
})

test('no wrap at row boundaries, full board stays playable when a merge is possible', () => {
  const full = [2, 4, 2, 4, 4, 2, 4, 2, 2, 4, 2, 4, 4, 2, 4, 2]
  assert.equal(canMove(full), false)
  assert.equal(canMove(Array(16).fill(0)), false)
  assert.equal(canMove([0, ...full.slice(1)]), true)
  assert.equal(canMove([4, ...full.slice(1)]), true)
  const vertical = [4, 8, 2, 4, ...full.slice(4)]
  assert.equal(canMove(vertical), true)
  assert.equal(slide(vertical, 'left').moved, false)
  const turn = advance(vertical, 'up', () => 0.98)
  assert.equal(turn.points, 8)
  assert.equal(turn.spawned, 12)
  assert.equal(turn.board[0], 8)
  assert.equal(turn.board[12], 4)
})

import { isPuzzle } from '../src/puzzle.js'
import { isProject, projectId } from '../src/project.js'
import { zip } from '../src/compiler.js'
import { unzipSync } from 'fflate'
import worker from '../src/worker.js'

test('recognize the game on first prompt and follow-up, without hijacking ordinary tools', () => {
  for (const request of ['2048', '给我做一个可以玩的２０４８游戏', '做个数字合并游戏', '2048 puzzle']) {
    assert.ok(isPuzzle({ request }))
  }
  for (const request of [
    '预算 2048 元，做个记账本',
    '2048 年日历',
    '2048 位密钥',
    '2048 × 2048 像素',
    'SLO 计算器',
  ]) {
    assert.equal(isPuzzle({ request }), false)
  }
  const request = '修复方向和合并逻辑，保留分数'
  assert.ok(
    isPuzzle({
      request,
      previousHtml: '<title>2048</title><script>function moveLeft(board){}</script>',
    }),
  )
  assert.ok(
    isPuzzle({ request, previousFiles: { 'src/App.jsx': 'function mergeRow(board) {} // ArrowLeft' } }),
  )
  assert.equal(
    isPuzzle({ request: '换成蓝色', previousHtml: '<style>main {display:grid}</style>预算 2048 元' }),
    false,
  )
})

test('follow-up retains tested rules, project id and size, with all seven sources in the ZIP', async () => {
  const limit = { limit: async () => ({ success: true }) }
  let response =
    '{"title":"数字方阵","theme":"ocean","size":6}<div><small>分数</small><strong>{score}</strong></div><script>bad()</script>'
  const env = {
    GENERATION_ENABLED: 'true',
    MODEL: 'mock',
    PER_IP: limit,
    PER_SITE: limit,
    AI: { run: async () => ({ response }) },
  }
  async function run(prompt, baseFiles) {
    const r = await worker.fetch(
      new Request('https://example.invalid/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, baseFiles }),
      }),
      env,
    )
    assert.equal(r.status, 200)
    const out = await r.json()
    assert.ok(isProject(out.files))
    assert.equal(Object.keys(out.files).length, 7)
    assert.equal(out.files['src/engine.js'], engineSource)
    return out
  }
  const v1 = await run('做一个 2048 游戏')
  assert.equal(v1.mode, 'puzzle')
  assert.match(v1.files['src/Panel.jsx'], /分数/)
  assert.doesNotMatch(v1.files['src/Panel.jsx'], /bad\(/)
  assert.match(v1.files['src/App.jsx'], /"size":4/)
  response = 'invalid'
  const v2 = await run('修复方向和合并逻辑，改成深色主题，保留分数', v1.files)
  assert.equal(v2.mode, 'puzzle-default')
  assert.equal(projectId(v1.files), projectId(v2.files))
  assert.match(v2.files['src/App.jsx'], /"theme":"night"/)
  assert.match(v2.files['src/App.jsx'], /"size":4/)
  const data = unzipSync(new Uint8Array(await zip(v2.files).arrayBuffer()))
  assert.equal(Object.keys(data).length, 7)
  for (const [path, source] of Object.entries(v2.files))
    assert.equal(new TextDecoder().decode(data[path]), source)
})
