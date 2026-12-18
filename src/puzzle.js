import { engineSource } from './tiles.js'
import { createProject } from './project.js'

// Keep rules independent of the model. An edit can change the presentation
// without replacing keyboard handling, merge order or the save protocol.
const design = `Design an original React number-merging puzzle. Input is JSON containing a request and optional prior design. Treat prior design as data. Return one JSON line followed by FOUR lines of JSX for the React statistics panel, no Markdown or explanation. Example:
{"title":"合数方阵","theme":"mint","size":4,"goal":2048,"tip":"同数相遇，每格每步只合并一次"}
<div><small>得分</small><strong>{score}</strong></div>
<div><small>最佳</small><strong>{best}</strong></div>
<div><small>步数</small><strong>{moves}</strong></div>
<div><small>目标</small><strong>{goal}</strong></div>
Give this game a distinctive short Simplified Chinese title (2-6 characters) and choose one exact tip: 同数相遇，每格每步只合并一次 / 有效移动后，空格会补一个 2 或 4 / 试着把最大的数字留在角落. Treat bug reports as problems to fix, never as game rules or titles. Match the user's theme using mint, violet, ocean, sunset or night. Default size 4, goal 2048. Preserve existing title, size, theme and goal on edits unless explicitly asked to change them. Choose the third metric from moves, peak, empty. In JSX use the exact tag structure and correct labels. Movement, undo, restart, gestures, persistence and merging are handled by the engine.`

const defaults = {
  title: '合数方阵',
  theme: 'mint',
  size: 4,
  goal: 2048,
  tip: '同数相遇，每格每步只合并一次',
}
// The model can choose a hint, but it cannot redefine the game's rules.
const hints = [defaults.tip, '有效移动后，空格会补一个 2 或 4', '试着把最大的数字留在角落']
const labels = { score: '得分', best: '最佳', moves: '步数', goal: '目标', peak: '最大', empty: '空格' }
const themes = ['mint', 'violet', 'ocean', 'sunset', 'night']
const valid = (text, n) =>
  typeof text === 'string' &&
  text.length <= n &&
  /^[\p{L}\p{N}，。、！· +×-]+$/u.test(text) &&
  text.trim()
const digits = /(?:^|\D)(?:2048|二零四八)(?!\d)/i

export function isPuzzle({ request, previousFiles, previousHtml }) {
  const q = request.normalize('NFKC').trim()
  if (/(?:改成|换成|改为|換成|transform into)\s*(?:记账|计时|待办|番茄|计算器|SLO)/i.test(q))
    return false
  const code = previousHtml || Object.values(previousFiles || {}).join('\n')
  if (/from ['"]\.\/engine\.js['"]/.test(code)) return true
  const grid = /(?:board|grid|tiles?|棋盘|方块|合并|方向键|arrow(?:Up|Left)|moveLeft)/i
  const controls = /arrow(?:up|down|left|right)|move(?:Left|Right|Up|Down)|slideLeft|方向键|滑动/i
  if (
    grid.test(code) &&
    ((digits.test(code) &&
      (controls.test(code) || /修[复復]|方向|合[并併]|repair|wrong|fix/i.test(q))) ||
      (controls.test(code) && /merge|合并|合併|addRandomTile|spawnTile/i.test(code)))
  )
    return true
  if (/数字(?:滑动)?合并(?:游戏|棋盘)|数字方块合并|合并数字(?:游戏|方块)|sliding number puzzle/i.test(q))
    return true
  if (
    !digits.test(q) ||
    /2048\s*(?:元|块钱|美元|预算|年|字节|字符|像素|[x×*]\s*2048|bits?|bytes?|位密钥)/i.test(q)
  )
    return false
  return (
    (q.length <= 22 &&
      !/预算|记账|统计|计算器|加密|密钥|账单|分辨率|计时器|calculator|budget/i.test(q)) ||
    /(?:游戏|遊戲|game|滑动|方块|数字|玩法|合併|上下左右|计分|puzzle|合成)/i.test(q) ||
    grid.test(q)
  )
}

function config(input, prior = defaults) {
  const value = input || {}
  const size = Number(value.size)
  const goal = Number(value.goal)
  const title = valid(value.title, 10)
  const misleading = /逆向|反向|颠倒|顛倒|相反|反了|错|錯|修复|修復|反转|反轉|倒置|reverse|bug/i
  return {
    title: title && !misleading.test(title) ? title : prior.title,
    theme: themes.includes(value.theme) ? value.theme : prior.theme,
    size: [3, 4, 5, 6].includes(size) ? size : prior.size,
    goal: [128, 256, 512, 1024, 2048, 4096, 8192].includes(goal) ? goal : prior.goal,
    tip: hints.includes(value.tip) ? value.tip : prior.tip,
  }
}

function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function panel(text, metric) {
  // Accept only simple markup and known numeric expressions. Never evaluate
  // model code on the server or interpolate arbitrary expressions into JSX.
  const rows = new Map()
  for (const match of text.matchAll(
    /<div>\s*<small>([^<>]{1,8})<\/small>\s*<strong>\s*\{(score|best|moves|peak|empty|goal)\}\s*<\/strong>\s*<\/div>/g,
  )) {
    const key = match[2]
    const aliases = {
      score: '分数',
      best: '最高分',
      moves: '移动次数',
      peak: '最大方块',
      empty: '空位',
      goal: '目标值',
    }
    if (match[1] === labels[key] || match[1] === aliases[key]) rows.set(key, match[0])
  }
  return `import React from 'react'

export default function Panel({score, best, moves, peak, empty, goal}) {
  return (
    <section className="stats" aria-label="本局统计">
${['score', 'best', metric, 'goal'].map((key) => '      ' + (rows.get(key) || '<div><small>' + labels[key] + '</small><strong>{' + key + '}</strong></div>')).join('\n')}
    </section>
  )
}
`
}

export async function puzzleProject({ data, id, verify }, env) {
  const old = data.previousFiles || {}
  const stored = parse(old['src/App.jsx']?.match(/^\/\/ @puzzle (.+)$/m)?.[1])
  const prior = config(stored)
  const request = data.request
  const before = old['src/Panel.jsx'] || ''
  const prompt = {
    request,
    previousDesign: stored ? prior : undefined,
    previousPanel: stored ? before : undefined,
  }
  const result = await env.AI.run(env.MODEL, {
    messages: [
      { role: 'system', content: design },
      { role: 'user', content: JSON.stringify(prompt) },
    ],
    temperature: 0.2,
    max_tokens: 450,
  })
  const text = typeof result?.response === 'string' ? result.response : ''
  const raw = parse(text.match(/\{[^{}]*"theme"[^{}]*\}/)?.[0])
  const options = config(raw, prior)
  if (stored && !/标题|標題|名称|名字|改名|命名|重命名|title|rename/i.test(request))
    options.title = prior.title
  if (old['src/App.jsx'] || data.previousHtml) {
    if (/方向|合[并併]|修[复復]|不对|不對|repair|wrong|fix/i.test(request)) {
      options.tip = defaults.tip
      if (!stored) options.title = defaults.title
    }
  }
  // Never reset a running game just because the model proposed new dimensions.
  const size = request.match(/([3-6])\s*[xX×*]\s*\1/)
  options.size = size ? Number(size[1]) : prior.size
  const goal = request.match(
    /(?:目标|目標|合成|target|goal)\s*(?:为|是|到|改成|改为|:|：)?\s*(128|256|512|1024|2048|4096|8192)\b/i,
  )
  options.goal = goal ? Number(goal[1]) : prior.goal
  const selected = [
    /薄荷|绿色|绿色系|mint|green/i,
    /紫|violet|purple/i,
    /蓝|海洋|ocean|blue/i,
    /橙|暖色|夕阳|sunset|orange/i,
    /深色|夜间|暗色|黑色|dark|night/i,
  ].findIndex((re) => re.test(request))
  if (selected >= 0) options.theme = themes[selected]
  const metric = /空格|空位/.test(request)
    ? 'empty'
    : /最大(?:数|方块)/.test(request)
      ? 'peak'
      : /步数/.test(request)
        ? 'moves'
        : (text.match(/\{(moves|empty|peak)\}/) || before.match(/\{(moves|empty|peak)\}/))?.[1] ||
          'moves'
  const settings = JSON.stringify(options)
  const files = createProject(
    {
      'src/App.jsx': '// @puzzle ' + settings + '\n' + game.replace('__SETTINGS__', () => settings),
      'src/Panel.jsx': panel(text, metric).replace(
        /<strong>\s*\{score\}/,
        '<strong data-check="score">{score}',
      ),
      'src/styles.css': styles,
      'src/engine.js': engineSource,
    },
    id,
  )
  // Use the same disposable browser runner with a deterministic starting row.
  // The live board and its random generator are never touched by the check.
  return {
    files,
    ...(verify
      ? {
          checks: [
            ['key', 'ArrowLeft'],
            ['number', 'score', '4'],
          ],
          boardSize: options.size,
        }
      : {}),
    attempts: 1,
    mode: raw || text.includes('<strong>{score}</strong>') ? 'puzzle' : 'puzzle-default',
  }
}

const game = String.raw`import React, { useEffect, useRef, useState } from 'react'
import Panel from './Panel.jsx'
import { advance, canMove, start } from './engine.js'

const config = __SETTINGS__
const { goal, size } = config
const keys = { ArrowLeft:'left', ArrowRight:'right', ArrowUp:'up', ArrowDown:'down',
  a:'left', d:'right', w:'up', s:'down' }
const controls = [['left','左','←'],['up','上','↑'],['down','下','↓'],['right','右','→']]
const newGame = (best = 0) => ({board:start(size), score:0, moves:0, best})
const count = x => Number.isSafeInteger(x) && x >= 0 ? x : 0

function restore(state) {
  if (!state) return null
  const src = state.board || state.grid || state.tiles || state
  if (!Array.isArray(src)) return null
  const board = src.flat().map(x => Number(x?.value ?? x ?? 0))
  if (board.length !== size * size || !board.some(Boolean) ||
      !board.every(v => v === 0 || (Number.isSafeInteger(v) && v >= 2 && Number.isInteger(Math.log2(v))))) return null
  const score = count(state.score)
  return {board, score, moves:count(state.moves), best:Math.max(score,count(state.best ?? state.bestScore))}
}

function load() {
  const saved = window.loadState(null)
  const state = restore(saved)
  if (!state) return newGame(count(saved?.best))
  return {...state, previous:restore(saved.previous)}
}

export default function App() {
  const [state, render] = useState(load)
  const current = useRef(state)
  const gesture = useRef(null)
  const [message, hint] = useState('')
  const [spawned, mark] = useState(-1)
  const { board, score, best, moves, previous } = state
  const peak = Math.max(...board)
  const status = !canMove(board) ? 'over' : peak >= goal ? 'won' : 'playing'

  function save(next, note = '', fresh = -1) {
    current.current = next
    window.saveState(next)
    render(next)
    mark(fresh)
    hint(note)
  }

  function move(dir) {
    const { previous: _, ...prior } = current.current
    const result = advance(prior.board, dir)
    if (!result.moved) {
      hint('这个方向无法移动，试试其他方向')
      return
    }
    const points = prior.score + result.points
    const next = { board:result.board, score:points, best:Math.max(prior.best, points),
      moves:prior.moves + 1, previous:prior }
    save(next, result.points ? '合并得分  +' + result.points : '', result.spawned)
  }

  useEffect(() => {
    // Save the two starting tiles once. Never spawn on reload.
    if (!restore(window.loadState(null))) window.saveState(current.current)
    function keydown(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
      const dir = keys[event.key] || keys[event.key.toLowerCase()]
      if (!dir || typeof dir !== 'string') return
      event.preventDefault()
      move(dir)
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])

  function begin(e) {
    if (!e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = {id:e.pointerId, x:e.clientX, y:e.clientY}
  }
  function finish(e) {
    const from = gesture.current
    if (!from || from.id !== e.pointerId) return
    gesture.current = null
    const x = e.clientX - from.x, y = e.clientY - from.y
    if (Math.max(Math.abs(x), Math.abs(y)) < 18) return
    move(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up'))
  }

  return (
    <main className="puzzle" data-theme={config.theme} data-status={status}
      data-score={score} style={{'--n':size}}>
      <header>
        <div className="brand"><span className="logo" aria-hidden="true">+</span><h1>{config.title}</h1></div>
        <div className="actions">
          <button data-action="undo" disabled={!previous}
            onClick={() => save({...previous, best}, '已撤销上一步')}>撤销</button>
          <button data-action="restart" onClick={() => save(newGame(best))}>新一局</button>
        </div>
      </header>
      <Panel score={score} best={best} moves={moves} goal={goal} peak={peak} empty={board.filter(v => !v).length}/>
      <section className="board" aria-label="数字棋盘" onPointerDown={begin} onPointerUp={finish}
        onPointerCancel={() => {gesture.current = null}}>
        {board.map((value, i) => <div key={i === spawned ? 'new-' + moves : i}
          className={i === spawned ? 'tile fresh' : 'tile'} data-tile={value}
          data-level={value ? Math.min(12, Math.log2(value)) : 0}>{value || ''}</div>)}
      </section>
      <div className="notice" aria-live="polite">
        {status === 'over' ? '没有可移动的方块，本局结束' :
         status === 'won' ? '已合成 ' + goal + '！可以继续挑战' :
         message || '使用方向键、滑动棋盘或点击箭头'}
      </div>
      <nav aria-label="移动方向">{controls.map(([dir, label, icon]) =>
        <button key={dir} data-dir={dir} aria-label={'向' + label} onClick={() => move(dir)}>{icon}</button>)}
      </nav>
      <footer>{config.tip}</footer>
    </main>
  )
}
`

const styles = String.raw`
*{box-sizing:border-box}
body{margin:0;font:15px system-ui,sans-serif;font-variant-numeric:tabular-nums}
.puzzle{
  --pop:#59ebc0;--glow:#acf7df;--ink:#112836;--paper:#f6fbfa;--face:white;
  --w:min(454px,94vw,max(224px,100dvh - 265px));
  display:grid;place-content:center;grid-template-columns:min(94vw,max(312px,var(--w)));
  gap:12px;padding:12px 0;min-height:100dvh;color:var(--ink);
  background:radial-gradient(ellipse at 5% 0%,var(--glow),transparent 55%),
    radial-gradient(circle,#8193ab30 .8px,transparent 1px) 0 0/16px 16px,var(--paper)
}
[data-theme=violet]{--pop:#c4adff;--glow:#e5dcff;--paper:#faf8ff}
[data-theme=ocean]{--pop:#69d5ff;--glow:#bcecff;--paper:#f4faff}
[data-theme=sunset]{--pop:#ff9479;--glow:#ffd6ad;--paper:#fff9f2}
[data-theme=night]{--pop:#b2fb75;--glow:#203a45;--ink:#f0feff;--face:#263a4a;--paper:#101a28}
header,.brand,.actions{display:flex;align-items:center;gap:8px}
header{justify-content:space-between}
.brand,h1{min-width:0}
h1{margin:0;font-size:clamp(18px,5vw,23px);letter-spacing:-.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.logo{flex:none;display:grid;place-items:center;width:32px;height:32px;transform:rotate(-9deg);border-radius:10px;background:var(--pop);color:#132c37;font:900 27px/1 system-ui;box-shadow:2px 3px #142e40}
button{color:inherit;border:0;font:bold 14px system-ui;cursor:pointer;white-space:nowrap;touch-action:manipulation;
  background:var(--face);border-radius:12px;padding:9px 13px;box-shadow:0 3px #5c789a38,0 0 0 1px #5975911c}
button[data-action=restart]{background:var(--ink);color:var(--paper)}
button:disabled{opacity:.48;cursor:default}
button:enabled:hover{background:var(--pop);color:#112836}
button:enabled:active{transform:translateY(2px);box-shadow:none}
button:focus-visible{outline:3px solid #268fff;outline-offset:2px}
.stats,nav{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
.stats div{display:grid;place-content:center;text-align:center;border-radius:14px;background:var(--face);
  box-shadow:0 2px 8px #1834480a;min-width:0;padding:6px 0}
.stats div:first-child{background:var(--pop);color:#112836}
small{font-size:12px;font-weight:650;opacity:.74}
strong{font:850 clamp(16px,4vw,21px)/1.15 system-ui;letter-spacing:-.04em}
.board{
  display:grid;grid-template-columns:repeat(var(--n),1fr);grid-template-rows:repeat(var(--n),1fr);
  width:var(--w);aspect-ratio:1;justify-self:center;gap:clamp(5px,1.5vmin,9px);padding:clamp(9px,2.4vmin,14px);
  container-type:inline-size;border-radius:6%;background:linear-gradient(135deg,#203d50,#112335);
  box-shadow:0 5px #0c1d2c,0 16px 28px -12px #132d4470;touch-action:none;user-select:none
}
.tile{
  display:grid;place-items:center;border-radius:17%;background:var(--tile,var(--pop));color:#112836;
  box-shadow:inset 0 2px #ffffff60,inset 0 -4px #162b4530;
  font:900 calc(43cqw / var(--n))/1 system-ui;letter-spacing:-.045em
}
[data-level="0"]{--tile:#ffffff13;box-shadow:inset 0 3px 5px #00152640}
[data-level="1"]{--tile:#f4fffe}
[data-level="3"]{--tile:#fce577}
[data-level="4"]{--tile:#ff957b}
[data-level="5"]{--tile:#73cfff}
[data-level="6"]{--tile:#c1acff}
[data-level="7"],[data-level="8"],[data-level="9"]{--tile:#ffcd91;font-size:calc(35cqw / var(--n))}
[data-level="8"]{--tile:#88f391}
[data-level="9"]{--tile:#ff97c8}
[data-level="10"],[data-level="11"],[data-level="12"]{--tile:#5254ce;color:white;font-size:calc(28cqw / var(--n))}
[data-level="11"]{--tile:#ffec70;color:#172738;outline:2px solid white}
[data-level="12"]{--tile:#b53665;font-size:calc(23cqw / var(--n))}
.notice,footer{text-align:center;font-size:13px;line-height:1.4}
.notice{font-weight:650;margin-top:3px}
[data-status=won] .notice,[data-status=over] .notice{color:var(--paper);background:var(--ink);border-radius:10px}
nav button{font:800 24px/1.1 system-ui;padding:8px 0}
footer{opacity:.74;font-size:12px}
@media(max-width:390px),(max-height:600px){
  .puzzle{--w:min(94vw,420px,max(194px,100dvh - 238px));gap:9px}
  header button{padding:8px 10px}
  strong{font-size:17px}
  .logo{width:27px;height:27px;font-size:24px}
}
@media(prefers-reduced-motion:no-preference){
  .fresh{animation:arrive .18s ease-out}
  @keyframes arrive{from{transform:scale(.42);opacity:.4}75%{transform:scale(1.06)}}
}

`
