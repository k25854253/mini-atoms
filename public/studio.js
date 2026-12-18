'use strict'
const $ = (s) => document.querySelector(s),
  app = $('#app'),
  modal = $('#modal')
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (k) => ESC[k])
const key = 'mini.atoms.projects.v2'
const storage = localStore(
  key,
  (items) =>
    Array.isArray(items) &&
    items.every(
      (item) =>
        typeof item?.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.versions) &&
        item.versions.length > 0 &&
        item.versions.every((v) => typeof v?.html === 'string' || MiniProject.isProject(v?.files)),
    ),
)
const db = storage.value ?? []
const appWarnings = new WeakMap()
let p = null,
  selectedFile = '',
  toastClock,
  viewSize = false,
  animation,
  busy = false,
  request = null,
  epoch = 0
const paths = {
  history: '<path d="M3 5v5h5M3.3 10A9 9 0 1 1 5 18M12 7v5l3.5 2.1"/>',
  help: '<circle cx="12" cy="12" r="9.2"/><path d="M9.2 9a2.8 2.8 0 1 1 4 2.57c-1 .55-1.2 1-1.2 2.05M12 16.8h.01"/>',
  pulse: '<path d="M2 12h5l3.4-9 4.1 18 3.2-9H22"/>',
  wallet:
    '<path d="M19 7V4a1 1 0 0 0-1.3-1L5 6a2 2 0 0 0-1.5 2V18a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H4.3M21 11h-4.5a2.5 2.5 0 0 0 0 5H21z"/>',
  clock: '<circle cx="12" cy="14" r="8"/><path d="M10 2h4M12 6V2M18 8l2-2M12 14l3-3"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 8v5m4-5v8m4-8v3"/>',
  send: '<path d="m21.2 3.1-6.8 17.3a.8.8 0 0 1-1.47.05l-3.3-6.18-6.23-3.4a.8.8 0 0 1 .05-1.47l17-7.1c.58-.2.97.18.75.8ZM9.63 14.27 20 4"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10v10M3 7l9 5 9-5M7.5 4.5l9 5"/>',
  info: '<circle cx="12" cy="12" r="9.25"/><path d="M12 11v5M12 7.5h.01"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  done: '<path d="m4 12 5.3 5.2L20 6.8"/>',
  check: '<circle cx="12" cy="12" r="9.2"/><path d="m7.8 12 2.8 2.8 5.6-5.6"/>',
  edit: '<path d="M4 16.5 16 4a2.8 2.8 0 0 1 4 4L7.8 20 3 21zM14.5 5.6l4 4"/>',
  chat: '<path d="M20.6 11a8.6 8.6 0 0 1-8.9 8.5 11.5 11.5 0 0 1-3.3-.5L3 21l1.6-5a8.3 8.3 0 0 1-1.5-5c0-4.8 3.7-8.5 8.8-8.5s8.7 3.7 8.7 8.5ZM8 10h8M8 14h5"/>',
  eye: '<path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14.5 4l-5 16"/>',
  refresh: '<path d="M20.7 10A9 9 0 1 0 20 16M21 4v6h-6"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.3"/><path d="M11.5 18.5h1"/>',
  full: '<path d="M8.5 4H4v4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/>',
  exit: '<path d="M4 9h5V4m6 0v5h5m0 6h-5v5M4 15h5v5"/>',
  download: '<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M12 3v12m-5-5 5 5 5-5"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
  file: '<path d="M14 3H6a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V9L14 3Z M14 3v6h5.5M8.5 13h7m-7 3.5h4"/>',
  moon: '<path d="M21 13.1a9 9 0 0 1-10.4-10 9 9 0 1 0 10.4 10Z"/>',
  sun: '<circle cx="12" cy="12" r="5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
  folder:
    '<path d="M4 5h5l2.5 2.5h8A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-12A1.5 1.5 0 0 1 4 5Z"/>',
}
function i(id, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[id]}</svg>`
}
const icon = (act, id, tip, cl = '') =>
  `<button class="icon ${cl}" data-a="${act}" title="${tip}" aria-label="${tip}">${i(id)}</button>`
const brand = `<button class="brand" data-a="home" title="返回首页"><img alt="" src="atom.svg"><span>Mini Atoms</span></button>`

const types = {
  tiles: {
    name: '2048 数字合并',
    color: '#147f76',
    icon: 'board',
    prompt:
      '做一个 2048 数字合并游戏，4×4 棋盘，支持方向键、触屏滑动、计分、撤销和重新开始。用薄荷绿主题。',
    tags: ['改成深色主题，保留当前进度', '修复方向和合并逻辑，保留已有得分'],
  },
  slo: {
    name: 'SLO 计算器',
    color: '#0c988b',
    icon: 'pulse',
    prompt:
      '做一个 SLO 计算器。按 30 天、99.9% 可用性计算中断预算（43.2 分钟）。初始无记录，可以逐笔添加、删除中断分钟数，显示总中断和剩余预算，超额时提示。保存每笔中断记录。',
    tags: ['增加 99.95% 和 99.99% 的预算对比', '显示中断占比图'],
  },
  ledger: {
    name: '记账本',
    color: '#8055eb',
    icon: 'wallet',
    prompt: '做一个记账本，可以添加和删除收支记录，显示总收入、总支出和余额。',
    tags: ['增加分类统计', '增加分类筛选'],
  },
  timer: {
    name: '番茄钟',
    color: '#f1744f',
    icon: 'clock',
    prompt: '做一个 25 分钟专注、5 分钟休息的番茄钟，支持暂停和重置，记住累计完成次数。',
    tags: ['添加任务清单', '专注改为 45 分钟'],
  },
  todo: {
    name: '待办清单',
    color: '#247268',
    icon: 'check',
    prompt:
      '做一个待办清单，可以添加任务、勾选完成、删除任务，支持筛选全部、未完成和已完成，刷新后保留任务和完成状态。',
    tags: ['增加任务编辑功能', '显示未完成任务数量'],
  },
  board: {
    name: '任务看板',
    color: '#3878e8',
    icon: 'board',
    prompt: '做一个任务看板，能添加、删除任务，在待办、进行中和已完成之间移动任务。',
    tags: ['增加列表视图', '增加进度条'],
  },
}
const generic = {
  name: '单页应用',
  color: '#6855dd',
  icon: 'cube',
  tags: ['增加深色模式', '改成蓝色主题'],
}
const meta = (o) => types[o.kind] || generic
const uid = () => crypto.randomUUID?.() || String(Date.now()) + String(Math.random()).slice(2)
const date = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const last = () => p.versions.at(-1)
function toast(s) {
  const el = $('#toast')
  el.textContent = s
  el.classList.add('show')
  clearTimeout(toastClock)
  toastClock = setTimeout(() => el.classList.remove('show'), 2900)
}
function save() {
  storage.write(db)
  showStorageStatus()
}
function showStorageStatus() {
  const message = [storage.error, appWarnings.get(p)].filter(Boolean).join(' ')
  $('.storage-warning').textContent = message
  const status = $('.saved')
  if (status)
    status.innerHTML = message ? i('info', 15) + '未保存' : i('check', 15) + '已保存到本机'
}
function composer(home = false) {
  return `<form class="composer" id="composer"><textarea id="prompt" rows="3" aria-describedby="privacy" aria-label="${home ? '应用需求' : '修改需求'}" placeholder="${home ? '描述你想做的应用，比如「带分类统计的记账本」' : '继续描述你想修改的内容…'}" maxlength="800" spellcheck="false"></textarea><div class="tools"><button type="button" data-a="help" class="mode" title="使用说明">${i('cube', 16)}Workers AI ${i('info', 14)}</button><button type="submit" class="primary">${i('send', home ? 18 : 16)}${home ? '生成应用' : '发送'}</button></div></form>
  <small id="privacy">${home ? '需求会发送至 Workers AI' : '需求、当前代码和测试步骤会发送至 Workers AI'}，请勿输入敏感信息。</small>`
}
function home() {
  p = null
  viewSize = false
  document.title = 'Mini Atoms · 应用工作台'
  const recent = db.slice().sort((a, b) => b.t - a.t)[0]
  app.innerHTML = `<main class="landing"><canvas id="silk" aria-hidden="true"></canvas>
  <header class="head">${brand}<div class="flex"><button class="ghost" data-a="help" aria-label="使用说明">${i('help')}<span class="hide-sm">使用说明</span></button><button class="outline" data-a="projects">${i('history')}项目历史</button></div></header>
  <div class="storage-warning" role="alert"></div>
  <section class="start"><div class="orb"><img src="atom.svg" alt=""></div>
   <h1>今天想做点<span>什么应用？</span></h1>
   <p>生成 React + Vite 多文件项目，按需求逐项验证，失败时尝试修复一次。</p>
   ${composer(true)}
   <div class="quicklist">${Object.entries(types)
     .map(
       ([k, v]) =>
         `<button class="quick" data-a="quick" data-val="${k}" title="${v.prompt}"><span style="color:${v.color}">${i(v.icon, 19)}</span>${v.name}</button>`,
     )
     .join('')}</div>
   <div class="hint" role="status">点击示例填入需求，或描述你想要的单页工具。</div>
   ${recent ? `<button class="continue" data-a="open" data-val="${esc(recent.id)}">${i('folder', 17)}<span class="truncate">继续上次的项目 · ${esc(recent.name)}</span></button>` : ''}
  </section></main>`
  showStorageStatus()
  drawSilk()
}
function drawSilk() {
  const canvas = $('#silk')
  if (!canvas) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    d = Math.min(devicePixelRatio || 1, 2)
  canvas.width = w * d
  canvas.height = h * d
  const c = canvas.getContext('2d')
  c.scale(d, d)
  const amp = Math.min(h * 0.34, w * 0.3 + 56, 430)
  function glow(x, y, wid, hei, color) {
    c.save()
    c.translate(x, y)
    c.scale(wid, hei)
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, color)
    g.addColorStop(1, color.slice(0, 7) + '00')
    c.fillStyle = g
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
  glow(0.001 * w, h - 0.5 * amp, w * 0.57, amp * 1.45, '#baa6ff9a')
  glow(0.99 * w, h - 0.45 * amp, w * 0.58, amp * 1.67, '#b0d3ffb0')
  glow(0.52 * w, h + amp * 0.2, w * 0.61, amp * 0.75, '#9776ff91')
  const ridge = (x, j) =>
    j === 0
      ? 0.53 + 0.27 * Math.cos(5.8 * x + 0.27) - 0.12 * Math.sin(12 * x - 0.2)
      : j === 1
        ? 0.35 + 0.28 * Math.cos(x * 7 + 1.1) + 0.12 * Math.sin(10 * x - 0.3) + 0.18 * (1 - x)
        : j === 2
          ? 0.45 - 0.22 * Math.cos(6.4 * x - 2.7) + 0.06 * Math.sin(15 * x) + 0.28 * x
          : 0.18 + 0.19 * Math.sin(6.6 * x + 1.4) + 0.1 * Math.sin(11 * x + 3.1)
  const colors = [
    ['#b097f9aa', '#fff9ffbb', '#b7c6ffbf'],
    ['#9279f5b0', '#aba8fd60', '#7aa4ff9c'],
    ['#bb92ffa0', '#a69aff82', '#6d9ef7ba'],
    ['#8876edaa', '#a9b6fbac', '#e2d8ffce'],
  ]
  for (let j = 0; j < 4; j++) {
    const fill = c.createLinearGradient(0, 0, w, 0)
    colors[j].forEach((col, l) => fill.addColorStop(l / 2, col))
    const y = (x, t = 0) =>
      h -
      amp *
        ((1 - 0.22 * t) * ridge(x, j) +
          t * (0.14 * Math.cos(8.5 * x + 1.1 * j) - 0.39) +
          0.052 * Math.sin(x * 10 + t * 2 + j) * t)
    const trace = (t) => {
      c.beginPath()
      c.moveTo(0, y(0, t))
      for (let n = 2; n <= w + 2; n += 2) c.lineTo(n, y(n / w, t))
    }
    trace(0)
    c.lineTo(w, h)
    c.lineTo(0, h)
    c.closePath()
    c.fillStyle = fill
    c.globalAlpha = 0.68
    c.fill()
    c.globalAlpha = 1
    for (let line = 0; line < 55; line++) {
      const t = line / 54
      trace(t)
      c.lineWidth = line === 0 ? 1.6 : 0.78
      c.strokeStyle = 'rgba(255,255,255,' + (0.46 * (1 - t) + 0.05) + ')'
      c.stroke()
    }
  }
  glow(0.2 * w, h - 0.35 * amp, w * 0.34, amp * 0.3, '#d4baf678')
  glow(0.83 * w, h - 0.02 * amp, w * 0.32, amp * 0.44, '#bdd0ffcc')
}
addEventListener('resize', () => {
  cancelAnimationFrame(animation)
  animation = requestAnimationFrame(drawSilk)
})

function go(id) {
  const next = id ? '#p/' + id : '#home'
  if (location.hash === next) route()
  else location.hash = next
}

function suggestions() {
  return (last()?.files?.['src/engine.js'] ? types.tiles : meta(p)).tags
    .map(
      (tag) =>
        `<button class="tag" data-a="tag" data-val="${esc(tag)}">${i('plus', 13)}${esc(tag)}</button>`,
    )
    .join('')
}
function sources() {
  return last().files || { 'index.html': last().html }
}
function updateDownload() {
  const button = $('[data-a="download"]')
  const project = !!last()?.files
  button.title = project ? '下载完整项目 ZIP' : '下载独立 HTML'
  button.setAttribute('aria-label', button.title)
  button.innerHTML = i('download', 17) + '<span>' + (project ? '下载 ZIP' : '下载 HTML') + '</span>'
}
function describeStep([op, name, value]) {
  switch (op) {
    case 'fill':
      return '在 ' + name + ' 输入「' + value + '」'
    case 'click':
      return '点击 ' + name
    case 'key':
      return '按下 ' + name
    case 'number':
      return '核对 ' + name + ' 等于 ' + value
    case 'text':
      return '核对 ' + name + ' 包含「' + value + '」'
    case 'changed':
      return '核对 ' + name + ' 已改变'
    case 'toggle':
      return '切换 ' + name + ' 的勾选状态'
    case 'checked':
      return '核对 ' + name + (value === 'true' ? ' 已勾选' : ' 未勾选')
    case 'absent':
      return '核对 ' + name + ' 中的「' + value + '」已消失'
    case 'value':
      return '核对 ' + name + (value ? ' 的值为「' + value + '」' : ' 已清空')
  }
}
function validCases(cases) {
  return (
    Array.isArray(cases) &&
    cases.length > 0 &&
    cases.length <= 10 &&
    cases.every(
      (c) =>
        typeof c?.title === 'string' &&
        c.title.trim() &&
        c.title.length <= 80 &&
        !/[\u0000-\u001f]/.test(c.title) &&
        typeof c.save === 'boolean' &&
        Object.keys(c).every((key) => ['title', 'steps', 'save'].includes(key)) &&
        Array.isArray(c.steps) &&
        (c.steps.length
          ? validSteps(c.steps) && (!c.save || c.steps.at(-1)[0] !== 'changed')
          : !c.save),
    )
  )
}

function stepList(steps, save, failure) {
  const rows = steps.map((step, index) => {
    const failed = failure?.index === index
    return (
      '<li' +
      (failed ? ' class="failed"' : '') +
      '>' +
      esc(describeStep(step)) +
      (failed ? ' · ' + esc(issueText(failure)) : '') +
      '</li>'
    )
  })
  if (save) rows.push('<li>在全新页面中载入测试记录，复核最后一次操作的结果</li>')
  return '<ol>' + rows.join('') + '</ol>'
}

// Only successful candidates enter the version history. Drafts carry the
// actual per-case outcomes from the failed run. Empty cases never count as passes.
function caseReport({ cases, repaired, restored, outcomes }, edit = '') {
  const manual = cases.filter((c) => !c.steps.length).length
  const failed = outcomes?.filter((result) => result && !result.ok).length || 0
  const passed = cases.length - manual - failed
  const label = restored ? '原版本验证记录' : repaired ? '修复后复测' : '逐项验证'
  const summary = [
    label,
    passed + ' 项通过',
    failed && failed + ' 项未通过',
    manual && manual + ' 项待手测',
  ]
    .filter(Boolean)
    .join(' · ')
  const rows = cases
    .map(({ title, steps, save }, index) => {
      const result = outcomes?.[index]
      const failure = result && !result.ok ? result : null
      const state = !steps.length ? 'manual' : failure ? 'failed' : 'passed'
      const status = !steps.length ? '待手测' : failure ? '未通过' : '通过'
      const body = steps.length
        ? stepList(steps, save, failure)
        : '<p>请在预览中手动确认这项需求。</p>'
      return `<details class="case ${state}"><summary><span>${esc(title)}</span><b>${status}</b></summary>${body}</details>`
    })
    .join('')
  return `<details class="evidence${failed ? ' failed' : manual ? ' manual' : ''}"><summary>${summary}</summary>
    ${repaired ? '<div>' + esc(repaired) + '</div>' : ''}
    ${rows}
    ${edit}</details>`
}
function evidence(version, current) {
  const { checks, repaired, boardSize, restored } = version
  const edit =
    current && !boardSize
      ? '<label><input id="renew" type="checkbox">下次修改时重新设计用例</label>'
      : ''
  if (validCases(version.cases)) return caseReport(version, edit)
  if (!validSteps(checks)) return ''
  return `<details class="evidence"><summary>${restored ? '原版本验证记录' : repaired ? '修复后复测通过' : '单条用例通过'} · ${checks.length} 步</summary>
    ${repaired ? '<div>' + esc(repaired) + '</div>' : ''}
    ${boardSize ? '<div>测试棋盘第一行放置两个 2，其余为空。</div>' : ''}
    ${stepList(checks)}
    ${edit}</details>`
}
function feed() {
  const v = p.versions.length
  $('.sugs').innerHTML = suggestions()
  const rows = p.versions
    .map(
      (r, ix) =>
        `<div class="user">${esc(r.prompt)}</div><div class="reply"><div class="by"><img src="atom.svg" alt=""> Mini Atoms</div><p>${esc(r.summary)}</p>${evidence(r, ix === v - 1)}<button class="actioncard" data-a="${ix === v - 1 ? 'preview' : 'confirmRestore'}" data-val="${ix}"><span class="box">${i('file', 18)}</span><b class="truncate">${esc(p.name)}</b><span class="version">V${ix + 1}</span>${ix === v - 1 ? '<strong class="right run">运行中</strong>' : '<span class="right" title="恢复这个版本">' + i('history', 16) + '</span>'}</button></div>`,
    )
    .join('')

  $('.feed').innerHTML = rows
  $('.bar .version').textContent = 'V' + v
  $('.pname span').textContent = p.name
  updateDownload()
  scrollChat()
}
function studio() {
  const v = p.versions.length
  document.title = p.name + ' · Mini Atoms'
  app.innerHTML = `<main class="studio"><header class="head">
 <div class="flex">${brand}<span class="slash">/</span><button data-a="rename" title="重命名项目" class="pname"><span class="truncate">${esc(p.name)}</span>${i('edit', 15)}</button></div>
 <div class="flex"><span class="saved"></span>
 <button class="ghost" aria-label="项目历史" data-a="projects">${i('history')}<span>项目历史</span></button><button class="primary" data-a="home">${i('plus')}新建项目</button></div></header>
 <div class="storage-warning" role="alert"></div>
 <div class="mobtabs"><button data-a="talk">${i('chat', 17)}对话修改</button><button class="on" data-a="show">${i('cube', 17)}应用</button></div>
 <section class="work"><aside class="chat"><div class="chathead">${i('chat')}构建对话<div class="right">${icon('help', 'help', '使用说明')}</div></div>
 <div class="feed"></div><div class="chatbottom"><div class="hint" role="status"></div><div class="sugs">${suggestions()}</div>${composer()}</div></aside>
 <section class="viewer"><div class="bar">
 <div class="tabgroup"><button class="on" data-a="preview">${i('eye', 17)}预览</button><button data-a="code">${i('code', 17)}代码</button></div>
 <div class="flex end">
 ${icon('refresh', 'refresh', '刷新应用', 'pvonly')}${icon('phone', 'phone', '手机预览', 'mobilehide pvonly' + (viewSize ? ' on' : ''))}
 ${icon('copy', 'copy', '复制当前文件', 'codeonly')}<span class="sep"></span>
 <button class="ghost" data-a="versions" aria-label="版本历史" title="版本历史">${i('history', 17)}<span class="hist-label">版本历史</span><span class="version">V${v}</span></button>
 <button class="download" data-a="download"></button>${icon('full', 'full', '全屏预览')}</div>
 </div><div class="stage${viewSize ? ' phone' : ''}">
 <div id="preview" class="preview-host"></div>
 <div class="code"><nav aria-label="项目文件"></nav><section class="editor">
 <div class="file-bar"><span class="file-path"></span><select id="file-picker" aria-label="选择项目文件"></select><span class="file-type"></span></div>
 <pre tabindex="0" aria-label="文件内容"></pre></section></div></div></section></section></main>`

  showStorageStatus()
  feed()
}
function scrollChat() {
  const el = $('.feed')
  if (el) el.scrollTop = el.scrollHeight
}
// A failed interaction can still leave a runnable candidate. Keep its
// isolated preview outside projects, history, storage and the real iframe.
let draft = null
function closeDraftFrame() {
  const host = modal.querySelector('.trial-frame')
  if (host) closePreview(host)
}
modal.addEventListener('close', () => {
  if (!modal.open) closeDraftFrame()
})
async function openDraft() {
  if (!draft || busy) return
  const trial = draft
  dialog(
    '试用草稿',
    `<div class="trial-warning" role="alert"><strong>功能验证未通过</strong> · ${esc(trial.detail)}
    <div>此预览与项目隔离，关闭后不会保存试用数据。</div></div>
    ${trial.cases ? caseReport(trial) : ''}
    <div class="trial-frame"></div>
    <button class="outline" data-a="backToPrompt">返回修改需求</button>`,
  )
  const host = modal.querySelector('.trial-frame')
  try {
    const html = await MiniProject.preview(trial.files)
    if (trial !== draft || !modal.open || !host.isConnected) return
    await stage(host, html, null, null, null)
    const frame = host.querySelector('iframe')
    if (frame) frame.title = '草稿预览'
  } catch {
    if (modal.open && host.isConnected) host.textContent = '草稿无法启动，请返回修改需求。'
  }
}
function dialog(title, body) {
  closeDraftFrame()
  modal.innerHTML = `<div class="dhead"><h2 id="modalTitle">${esc(title)}</h2>${icon('close', 'x', '关闭')}</div><div class="dcontent">${body}</div>`
  modal.setAttribute('aria-labelledby', 'modalTitle')
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function historyList() {
  const list = db
    .slice()
    .sort((a, b) => b.t - a.t)
    .map(
      (item) =>
        `<button class="record" data-a="open" data-val="${esc(item.id)}"><span style="color:${meta(item).color}">${i(meta(item).icon, 22)}</span><div class="details"><b>${esc(item.name)}</b><small>${date(item.t)} · ${meta(item).name}</small></div><span class="version">V${item.versions.length}</span></button>`,
    )
    .join('')
  dialog(
    '项目历史',
    `<p>${list ? '项目和记录保存在当前浏览器中。' : '还没有项目。选一个示例，体验生成与修改。'}</p>${list}<button class="primary big" data-a="home">${i('plus')}新建项目</button>`,
  )
}
function versions() {
  const rows = p.versions
    .map(
      (r, ix) =>
        `<button class="record" data-a="confirmRestore" data-val="${ix}" ${ix === p.versions.length - 1 ? 'disabled' : ''}><span class="version">V${ix + 1}</span><div class="details"><b>${esc(r.prompt)}</b><small>${date(r.t)}</small></div><span>${ix === p.versions.length - 1 ? '当前' : '恢复'}</span></button>`,
    )
    .reverse()
    .join('')
  dialog(
    '版本历史',
    '<p>恢复会创建新版本。各版本共用当前数据，旧版可能无法显示后来新增的字段。</p>' + rows,
  )
}

function help() {
  dialog(
    '使用说明',
    `<p>输入一个需求，或点击示例后按「生成应用」。适合计算器、记录表和小看板等单页工具，暂不支持外部数据、登录和服务器端功能。</p>
 <p>选择「2048 数字合并」后，可用键盘方向键、滑动或下方箭头操作。每步先合并再补一个数字，无效移动不补数。修改旧版时可输入「修复 2048 的方向和合并，保留进度」。</p>
 <p>试试 SLO 计算器，添加 12 和 18 分钟两笔中断，刷新页面。追加「增加 99.95% 和 99.99% 的预算对比」，再从版本历史恢复 V1。</p>
 <p>展开「逐项验证」查看每项需求、操作和预期结果。每个用例在独立页面里执行，保存类用例会重新载入测试数据。测试不会读写你的记录。通过仅表示列出的用例通过，请在预览中确认「待手测」以及未列出的需求。</p>
 <p>修改时会复测原用例，并为新增需求设计用例。变更原有规则时，可展开上版验证详情，勾选「下次修改时重新设计用例」。验证失败后会自动修复一次，按原计划全部复测。仍未通过时保留原版，可运行的草稿可临时试用，不保存试用数据。</p>
 <p>切到「代码」即可按文件浏览或复制源码。点击「下载 ZIP」获得完整 React + Vite 项目。解压后检查源码，再运行 <code>npm install</code> 和 <code>npm run dev</code>。旧版 HTML 项目可继续使用，首次修改将生成多文件版本。</p>
 <p>项目和记录保存在此浏览器，清除站点数据后会丢失。下载内容不包含当前记录。按 Enter 发送，Shift + Enter 换行。</p>`,
  )
}
function displayFile(path) {
  const files = sources()
  if (!Object.hasOwn(files, path)) return
  selectedFile = path
  for (const b of document.querySelectorAll('.code nav button'))
    b.setAttribute('aria-current', String(b.dataset.val === path))
  $('#file-picker').value = path
  $('.file-path').textContent = path
  const code = files[path].trimEnd().split('\n')
  $('.file-type').textContent = path.split('.').at(-1).toUpperCase() + ' · ' + code.length + ' 行'
  const pre = $('.code pre')
  pre.innerHTML = code
    .map((line) => {
      const cls = /^\s*(import|export|const|let|function)\b/.test(line)
        ? 'js'
        : /^\s*</.test(line)
          ? 'html'
          : /^\s*[.@#]/.test(line)
            ? 'css'
            : ''
      return `<span class="${cls}">${esc(line)}</span>`
    })
    .join('')
  pre.scrollTop = 0
  pre.scrollLeft = 0
}
function showFiles() {
  const paths = Object.keys(sources()).sort()
  const src = paths.filter((path) => path.startsWith('src/'))
  const root = paths.filter((path) => !path.startsWith('src/'))
  const fileButton = (path) => {
    const name = path.replace(/^src\//, '')
    return `<button data-a="file" data-val="${esc(path)}" title="${esc(path)}">${i('file', 15)}<span class="truncate">${esc(name)}</span></button>`
  }
  $('.code nav').innerHTML =
    `<div class="file-count">项目文件 <span>${paths.length}</span></div>` +
    (src.length
      ? `<div class="source-dir">${i('folder', 16)} src</div><div class="source-files">${src.map(fileButton).join('')}</div>`
      : '') +
    root.map(fileButton).join('')
  $('#file-picker').innerHTML = [...src, ...root]
    .map((path) => `<option value="${esc(path)}">${esc(path)}</option>`)
    .join('')
  displayFile(
    paths.includes(selectedFile)
      ? selectedFile
      : src.includes('src/App.jsx')
        ? 'src/App.jsx'
        : paths[0],
  )
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'file-picker') displayFile(e.target.value)
})
function viewCode(on) {
  $('.viewer').classList.toggle('viewing-code', on)
  $('.tabgroup [data-a="preview"]').classList.toggle('on', !on)
  $('.tabgroup [data-a="code"]').classList.toggle('on', on)
  if (on) showFiles()
}
function mobileChat(on) {
  $('.work').classList.toggle('talk', on)
  $('[data-a="talk"]').classList.toggle('on', on)
  $('[data-a="show"]').classList.toggle('on', !on)
  if (on) scrollChat()
}
function toggleFull() {
  const isFull = $('.studio').classList.toggle('full')
  const b = $('[data-a="full"]')
  b.innerHTML = i(isFull ? 'exit' : 'full')
  b.title = isFull ? '退出全屏' : '全屏预览'
  b.setAttribute('aria-label', b.title)
}
function doDownload() {
  const { files, html } = last()
  let url
  try {
    const content = files
      ? MiniProject.zip(files)
      : new Blob([exportPage(html, p.id)], { type: 'text/html;charset=utf-8' })
    url = URL.createObjectURL(content)
  } catch (e) {
    toast(e.message || '项目导出失败，请重试。')
    return
  }
  const a = document.createElement('a')
  a.href = url
  a.download =
    p.name.replace(/[\\/:*?"<>|]/g, '-') + '-v' + p.versions.length + (files ? '.zip' : '.html')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  toast(files ? '已导出完整项目 ZIP，不含当前记录。' : '已导出独立 HTML，不含当前记录。')
}
async function copy() {
  const content = sources()[selectedFile]
  const done = '已复制 ' + selectedFile
  try {
    await navigator.clipboard.writeText(content)
    toast(done)
  } catch {
    const a = document.createElement('textarea')
    a.value = content
    a.style.position = 'fixed'
    a.style.top = '-8000px'
    document.body.append(a)
    a.select()
    const ok = document.execCommand('copy')
    a.remove()
    toast(ok ? done : '无法访问剪贴板，请使用下载按钮。')
  }
}

function notice(message, error = false) {
  const node = $('.hint')
  node.textContent = message
  node.classList.toggle('error', error)
  node.classList.toggle('waiting', busy && !error && !!message)
}
function lock(on) {
  busy = on
  document
    .querySelectorAll('#app button,#prompt,#file-picker,#renew')
    .forEach((el) => (el.disabled = on))
  $('#composer').setAttribute('aria-busy', String(on))
  if (!on) $('.hint')?.classList.remove('waiting')
}
function route() {
  draft = null
  epoch++
  selectedFile = ''
  request?.abort()
  request = null
  if ($('#preview')) closePreview($('#preview'))
  modal.close()
  viewSize = false
  busy = false
  const id = location.hash.split('#p/')[1]
  p = db.find((o) => o.id === id)
  if (!p) {
    home()
    return
  }
  studio()
  mountPreview()
}
async function testPage(owner, version) {
  const session = epoch
  if (version.files) notice('正在编译 React 项目…')
  const html = version.files ? await MiniProject.preview(version.files) : version.html
  if (session !== epoch || owner !== p) return
  notice('正在检查应用能否启动…')
  return stage(
    $('#preview'),
    html,
    owner.data,
    (data) => {
      if (owner === p) {
        appWarnings.delete(owner)
        owner.data = data
        owner.t = Date.now()
        save()
      }
    },
    (message) => {
      if (owner === p) {
        appWarnings.set(owner, message)
        showStorageStatus()
      }
    },
    Boolean(version.files?.['src/engine.js']),
  )
}
async function mountPreview() {
  const session = epoch
  lock(true)
  notice('正在启动应用…')
  if ($('.run')) $('.run').textContent = '载入中'
  try {
    await testPage(p, last())
    if (session !== epoch) return
    notice('')
    $('.run').textContent = '运行中'
  } catch (e) {
    if (session !== epoch) return
    notice(e.message, true)
    $('.run').textContent = '载入失败'
    mobileChat(true)
  } finally {
    if (session === epoch) lock(false)
  }
}
async function generate(prompt, previous, plan) {
  const controller = new AbortController()
  request = controller
  const timer = setTimeout(() => controller.abort(), 85000)
  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        baseFiles: previous?.files,
        baseHtml: previous?.html,
        verify: true,
        ...plan,
      }),
      signal: controller.signal,
    })
    const result = await res.json().catch(() => ({}))
    if (!res.ok || !MiniProject.isProject(result.files))
      throw new Error(result.error || '未收到完整项目，请刷新后重试。')
    return result
  } catch (e) {
    if (controller.signal.aborted) throw new Error('生成超时，请简化需求后重试。')
    if (e instanceof TypeError) throw new Error('未连接到生成服务，请检查网络后重试。')
    throw e
  } finally {
    clearTimeout(timer)
    if (request === controller) request = null
  }
}
function issueText(result) {
  const message = {
    missing: '找不到指定控件或结果',
    disabled: '控件不可用',
    input: '控件类型或输入值不匹配',
    assert: '结果不符合预期',
    unchanged: '操作后结果未按预期改变',
    restore: '重新载入测试记录后结果不一致',
    runtime: '试运行出错',
    compile: '项目编译失败',
    timeout: '验证超时',
    invalid: '用例格式不正确',
  }
  return '第 ' + (result.index + 1) + ' 步' + (message[result.reason] || '未通过')
}

function planForEdit(previous) {
  const plan = { suite: true }
  if (!previous || previous.boardSize) return plan
  const renew = $('#renew')?.checked
  if (!renew && validCases(previous.cases)) {
    plan.cases = previous.cases
  } else {
    // Upgrade a single-flow project using the original request as context.
    const original = p.versions[0]?.prompt
    if (!renew && typeof original === 'string' && original.trim())
      plan.legacyPrompt = original.slice(0, 800)
    if (!renew && validSteps(previous.checks))
      plan.cases = [{ title: '原版交互', steps: previous.checks, save: false }]
  }
  return plan
}

// Every case gets an isolated frame. Limit simultaneous React instances even
// when many cases are planned, and retain the order of the original request.
async function exerciseCases(files, cases, seed, legacy, retry, mustSave, signal) {
  const results = cases.map(() => null)
  const active = cases.map((_, index) => index).filter((index) => cases[index].steps.length)
  let html
  try {
    html = await MiniProject.preview(files)
  } catch {
    results[active[0]] = { ok: false, index: 0, reason: 'compile' }
    return results
  }
  for (let offset = 0; offset < active.length && !signal.aborted; offset += 2) {
    const batch = active.slice(offset, offset + 2)
    const labels = batch.map((index) => cases[index].title).join('、')
    notice(
      (retry ? '正在复测' : '正在逐项验证') +
        '（' +
        (offset + batch.length) +
        '/' +
        active.length +
        '）' +
        labels,
    )
    await Promise.all(
      batch.map(async (index) => {
        const { steps, save } = cases[index]
        results[index] = await runChecks(
          html,
          steps,
          signal,
          seed,
          save || mustSave.has(index),
          legacy,
        )
      }),
    )
  }
  return results
}

// Keep the original plan outside the repair response. A repaired app must
// still pass every previously successful case with the exact same inputs.
async function checkedCandidate(prompt, previous, session) {
  const plan = planForEdit(previous)
  let candidate = await generate(prompt, previous, plan)
  if (session !== epoch) return
  const { boardSize, checks } = candidate
  // During a rolling deployment an older Worker can still return flat checks.
  const legacy = !!boardSize || (candidate.cases == null && !!checks)
  const cases = legacy
    ? [{ title: boardSize ? '合并计分' : '原版交互', steps: checks, save: false }]
    : candidate.cases
  if (cases == null) return candidate
  if (!validCases(cases) || (legacy && !validSteps(checks)))
    throw new Error('验收用例格式错误，请重试。')
  if (!cases.some((c) => c.steps.length)) return candidate
  let seed = null
  if (boardSize) {
    if (![3, 4, 5, 6].includes(boardSize)) throw new Error('测试棋盘尺寸不正确。')
    seed = { board: [2, 2, ...Array(boardSize ** 2 - 2).fill(0)], score: 0 }
  }
  let repaired, trial
  const mustSave = new Set()
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController()
    request = controller
    let outcomes
    try {
      outcomes = await exerciseCases(
        candidate.files,
        cases,
        seed,
        legacy,
        attempt,
        mustSave,
        controller.signal,
      )
    } finally {
      if (request === controller) request = null
    }
    if (session !== epoch) return
    const failures = outcomes.flatMap((outcome, caseIndex) =>
      outcome && !outcome.ok ? [{ caseIndex, index: outcome.index, reason: outcome.reason }] : [],
    )
    if (!failures.length)
      return {
        ...candidate,
        cases: legacy ? undefined : cases,
        checks: legacy ? checks : undefined,
        boardSize,
        repaired,
      }
    for (const item of failures) if (item.reason === 'restore') mustSave.add(item.caseIndex)
    const [failure, ...others] = failures
    const { title, steps } = cases[failure.caseIndex]
    const reason = '「' + title + '」' + issueText(failure)
    const detail = reason + '。' + describeStep(steps[failure.index]) + '。'
    if (['missing', 'input', 'disabled', 'unchanged', 'assert', 'restore'].includes(failure.reason))
      trial = { files: candidate.files, detail, cases, outcomes }
    if (attempt === 1) throw Object.assign(new Error('修复后复测未通过，' + detail), { trial })
    repaired =
      '首次验证未通过的项目' +
      failures
        .map((item) => '「' + cases[item.caseIndex].title + '」' + issueText(item))
        .join('、') +
      '。已按原计划复测。'
    notice(reason + '，正在自动修复（1/1）…')
    try {
      const repair = legacy
        ? { checks, failure: { index: failure.index, reason: failure.reason } }
        : { suite: true, cases, failure, failures: others.length ? others : undefined }
      candidate = await generate(prompt, candidate, repair)
    } catch (error) {
      if (trial) error.trial = trial
      throw error
    }
    if (session !== epoch) return
  }
}
async function commitVersion(prompt, restoreIndex) {
  if (busy) return
  draft = null
  const session = epoch,
    first = !p,
    restoring = restoreIndex !== undefined
  lock(true)
  notice(restoring ? '正在检查历史版本…' : '正在准备测试用例并生成 React 项目，可能需要几十秒…')
  try {
    const result = restoring
      ? p.versions[restoreIndex]
      : await checkedCandidate(prompt, first ? null : last(), session)
    if (session !== epoch) return
    const { files, html, attempts } = result
    const version = files ? { files } : { html }
    if (validCases(result.cases)) version.cases = result.cases
    else if (validSteps(result.checks)) {
      version.checks = result.checks
      version.boardSize = result.boardSize
    }
    if (restoring) version.restored = true
    else version.repaired = result.repaired
    if (first) {
      const kind = Object.keys(types).find((k) => types[k].prompt === prompt) || 'custom'
      p = {
        id: uid(),
        name: types[kind]?.name || prompt.slice(0, 26),
        kind,
        data: null,
        versions: [],
      }
      studio()
      lock(true)
    }
    await testPage(p, version)
    if (session !== epoch) return
    const tileNote =
      result.mode === 'puzzle-default'
        ? '模型未返回可用设计，已采用默认棋盘。'
        : result.mode === 'puzzle'
          ? '已组合 AI 设计与数字合并引擎，四向移动与合并自检通过。'
          : ''
    const summary = restoring
      ? '已恢复 V' + (restoreIndex + 1) + ' 的代码，继续使用当前数据。'
      : tileNote +
        (attempts === 2 ? '结构检查重试成功。' : '') +
        (version.repaired ? '已自动修复一次，全部可执行用例复测通过。' : '') +
        (version.checks || version.cases?.some((c) => c.steps.length)
          ? ''
          : '未获得可执行的功能用例，本次仅做启动检查。') +
        `React + Vite 项目已通过启动检查。切到「代码」查看 ${Object.keys(files).length} 个文件。`
    p.t = Date.now()
    p.versions.push({ ...version, prompt, summary, t: p.t })
    if (first) {
      db.push(p)
      history.pushState(null, '', '#p/' + p.id)
    }
    save()
    feed()
    viewCode(false)
    mobileChat(false)
    $('#prompt').value = ''
    notice('')
  } catch (e) {
    if (session !== epoch) return
    if (first && p) {
      closePreview($('#preview'))
      home()
    }
    if (!restoring) $('#prompt').value = prompt
    notice(e.message + (first ? '' : ' 已保留原版本。'), true)
    if (p) mobileChat(true)
    if (e.trial) {
      draft = e.trial
      $('.hint').insertAdjacentHTML(
        'beforeend',
        '<button class="outline try-draft" data-a="trial">试用草稿</button>',
      )
    }
  } finally {
    if (session === epoch) {
      lock(false)
      if (first && draft) await openDraft()
    }
  }
}
function restore(index) {
  modal.close()
  return commitVersion('恢复到 V' + (index + 1), index)
}
function submit(str) {
  if (busy) return
  const prompt = str.trim()
  if (!prompt) {
    $('#prompt').focus()
    notice('请输入需求，或点击一个示例。', true)
    return
  }
  return commitVersion(prompt)
}
document.addEventListener('submit', (e) => {
  e.preventDefault()
  if (e.target.id === 'titleForm') {
    const n = $('#titleInput').value.trim()
    if (!n) {
      $('#titleInput').focus()
      return
    }
    p.name = n
    p.t = Date.now()
    save()
    $('.pname span').textContent = n
    document.title = n + ' · Mini Atoms'
    feed()
    modal.close()
    return
  }
  if (e.target.id === 'composer') submit($('#prompt').value)
})
document.addEventListener('keydown', (e) => {
  if (
    e.key === 'Enter' &&
    e.target.id === 'prompt' &&
    !e.shiftKey &&
    !e.isComposing &&
    e.keyCode !== 229
  ) {
    e.preventDefault()
    submit(e.target.value)
  }
  if (e.key === 'Escape' && !modal.open && $('.studio.full')) toggleFull()
})
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]')
  if (!b) {
    if (e.target === modal) {
      const r = modal.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        modal.close()
    }
    return
  }
  const a = b.dataset.a,
    val = b.dataset.val
  switch (a) {
    case 'trial':
      openDraft()
      break
    case 'backToPrompt':
      modal.close()
      $('#prompt').focus()
      break
    case 'quick':
      modal.close()
      draft = null
      $('#prompt').value = types[val].prompt
      $('#prompt').focus()
      notice('可以编辑示例，确认后点击「生成应用」。')
      break
    case 'home':
      modal.close()
      go()
      break
    case 'help':
      help()
      break
    case 'projects':
      historyList()
      break
    case 'open':
      modal.close()
      go(val)
      break
    case 'tag':
      submit(val)
      break
    case 'close':
      modal.close()
      break
    case 'versions':
      versions()
      break

    case 'rename':
      dialog(
        '重命名项目',
        `<form id="titleForm"><input id="titleInput" required maxlength="45" aria-label="项目名称" value="${esc(p.name)}"><button class="primary big" type="submit">保存名称</button></form>`,
      )
      $('#titleInput').select()
      break
    case 'confirmRestore':
      dialog(
        '恢复到 V' + (Number(val) + 1) + '？',
        `<p>${esc(p.versions[+val].prompt)}</p><p>会生成 V${p.versions.length + 1}，继续使用当前数据，保留所有历史版本。</p><button class="primary big" data-a="restore" data-val="${Number(val)}">确认恢复</button>`,
      )
      break
    case 'restore':
      restore(Number(val))
      break
    case 'refresh':
      mountPreview()
      break
    case 'phone':
      viewSize = !viewSize
      $('.stage').classList.toggle('phone', viewSize)
      b.classList.toggle('on', viewSize)
      b.title = viewSize ? '桌面预览' : '手机预览'
      break
    case 'full':
      toggleFull()
      break
    case 'copy':
      copy()
      break
    case 'download':
      doDownload()
      break
    case 'talk':
      mobileChat(true)
      break
    case 'show':
      mobileChat(false)
      break
    case 'code':
      viewCode(true)
      break
    case 'file':
      displayFile(val)
      break
    case 'preview':
      viewCode(false)
      mobileChat(false)
      break
  }
})
addEventListener('hashchange', route)
route()
