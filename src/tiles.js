// Ship the same ESM module in the sandbox, downloaded project and rule tests.
export const engineSource = String.raw`// 先在移动方向上合并所有行或列，再决定是否需要生成新数字。
export function slide(board, dir) {
  const n = Math.sqrt(board.length)
  const vertical = dir === 'up' || dir === 'down'
  const reverse = dir === 'right' || dir === 'down'
  if (!Number.isInteger(n) || !['up', 'down', 'left', 'right'].includes(dir))
    return { board: board.slice(), points: 0, moved: false }

  const next = Array(board.length).fill(0)
  let points = 0
  for (let line = 0; line < n; line++) {
    // 每条线都从靠近目标边缘的位置开始读写。
    const index = (offset) => {
      const pos = reverse ? n - 1 - offset : offset
      return vertical ? pos * n + line : line * n + pos
    }
    const values = []
    for (let pos = 0; pos < n; pos++) {
      const value = board[index(pos)]
      if (value) values.push(value)
    }
    let write = 0
    for (let read = 0; read < values.length; read++) {
      let value = values[read]
      if (value === values[read + 1]) {
        value *= 2
        points += value
        read++ // 消耗这对数字，合并结果本回合不再参与合并。
      }
      next[index(write++)] = value
    }
  }
  return { board: next, points, moved: next.some((value, i) => value !== board[i]) }
}

export function canMove(board) {
  return ['left', 'right', 'up', 'down'].some(dir => slide(board, dir).moved)
}

// 只在新棋盘上添加数字，返回新数字的位置。
function spawn(board, random) {
  const empty = []
  board.forEach((value, i) => { if (!value) empty.push(i) })
  if (!empty.length) return -1
  const index = empty[Math.floor(random() * empty.length)]
  board[index] = random() < 0.9 ? 2 : 4
  return index
}

export function start(size = 4, random = Math.random) {
  const board = Array(size * size).fill(0)
  spawn(board, random)
  spawn(board, random)
  return board
}

export function advance(board, dir, random = Math.random) {
  const turn = slide(board, dir)
  const spawned = turn.moved ? spawn(turn.board, random) : -1
  return { ...turn, spawned }
}

// 在预览和独立工程启动时检查固定局面。这里不使用随机数或用户存档。
for (const [dir, line, expected, points] of [
  ['left',  [2, 2, 4, 8], [4, 4, 8, 0], 4],
  ['right', [2, 2, 2, 0], [0, 0, 2, 4], 4],
  ['up',    [2, 2, 2, 2], [4, 4, 0, 0], 8],
  ['down',  [2, 0, 2, 4], [0, 0, 4, 4], 4],
]) {
  const input = Array(16).fill(0)
  const output = Array(16).fill(0)
  const step = dir === 'left' || dir === 'right' ? 1 : 4
  for (let i = 0; i < 4; i++) {
    input[i * step] = line[i]
    output[i * step] = expected[i]
  }
  const turn = slide(input, dir)
  if (!turn.moved || turn.points !== points || output.some((v, i) => turn.board[i] !== v))
    throw new Error('方向与合并自检失败：' + dir)
}
`
