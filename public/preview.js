// The parent owns persistence. Each opaque-origin frame receives one isolated
// snapshot and a private channel. A generated page cannot choose a storage key.
const previewHosts = new WeakMap()

// Keep the last successful read/write for a best-effort stale-tab check.
// Never replace an unreadable entry with a fresh empty project.
function localStore(key, valid = () => true) {
  let raw,
    blocked = ''
  const store = { value: null, error: '', write }
  try {
    raw = localStorage.getItem(key)
  } catch {
    blocked = '浏览器无法访问本机存储，更改仅在当前页面保留。'
  }
  if (raw != null) {
    try {
      const value = JSON.parse(raw)
      if (!valid(value)) throw new Error()
      store.value = value
    } catch {
      blocked = '无法读取已有数据，已暂停保存以保护原记录。'
    }
  }
  store.error = blocked
  function write(value) {
    if (blocked) return
    try {
      const next = JSON.stringify(value)
      if (localStorage.getItem(key) !== raw) {
        blocked = store.error =
          '本机数据已在其他页面更改，已暂停保存。请先备份当前更改，再刷新页面。'
        return
      }
      localStorage.setItem(key, next)
      raw = next
      store.error = ''
    } catch {
      store.error = '未能保存到本机，当前更改可能丢失。请检查浏览器权限和存储空间。'
    }
  }
  return store
}

function validSteps(steps) {
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 10) return false
  const actions = ['fill', 'click', 'key', 'toggle']
  const assertions = ['number', 'text', 'changed', 'checked', 'absent', 'value']
  if (!actions.includes(steps[0]?.[0]) || !assertions.includes(steps.at(-1)?.[0])) return false
  return steps.every((step) => {
    if (!Array.isArray(step)) return false
    const [op, target, value] = step
    if (!actions.includes(op) && !assertions.includes(op)) return false
    const hasValue = !['key', 'click', 'toggle', 'changed'].includes(op)
    if (step.length !== (hasValue ? 3 : 2)) return false
    for (const [i, x] of step.entries()) {
      if (i === 2 && op === 'value' && x === '') continue
      if (typeof x !== 'string' || !x.trim() || x.length > 80 || /[\u0000-\u001f]/.test(x))
        return false
    }
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(target)) return false
    if (op === 'key' && !/^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Enter|Space)$/.test(target))
      return false
    if (op === 'checked' && !['true', 'false'].includes(value)) return false
    if (op === 'number' && !/^[+-]?\d+(?:\.\d+)?$/.test(value)) return false
    return true
  })
}

// Serialized into the opaque test frame. Actions and expectations are data,
// never JavaScript. A temporary snapshot may be sent to the local test host
// for one fresh load. It never goes to the model or project storage.
async function exercise(steps, progress, restore = false, hasSave = () => false) {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 90))
  const rowSelector = 'li, [role="listitem"], tr'
  const nativeBox = 'input[type="checkbox"],input[type="radio"]'
  const boxSelector = nativeBox + ',[role="checkbox"],[role="radio"],[role="switch"]'
  const isAction = ([op]) => ['fill', 'click', 'key', 'toggle'].includes(op)
  function visible(el) {
    if (el.closest('[hidden], [inert]') || !el.getClientRects().length) return false
    return (
      !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
  }
  function find(target, box = false) {
    const matches = document.querySelectorAll('[data-check="' + target + '"], #' + target)
    if (matches.length) return matches.length === 1 && visible(matches[0]) ? matches[0] : null
    // A component might not forward its marker. Never guess between rows,
    // or click an unrelated global setting such as "select all".
    if (!box) return null
    const rows = [...document.querySelectorAll(rowSelector)].filter(visible)
    if (rows.length !== 1) return null
    const boxes = [...rows[0].querySelectorAll(boxSelector)].filter(visible)
    return boxes.length === 1 ? boxes[0] : null
  }
  function usable(el) {
    const style = getComputedStyle(el)
    const rect = el.getClientRects()[0]
    if (
      el.matches(':disabled,[aria-disabled="true"]') ||
      style.pointerEvents === 'none' ||
      style.opacity < 0.1 ||
      rect.width < 6 ||
      rect.height < 6
    )
      return false
    if (!el.matches(boxSelector)) return true
    // A synthetic click can reach an off-screen, clipped or covered input.
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    if (x < 0 || y < 0) return false
    if (x >= 0 && x < innerWidth && y < innerHeight) {
      const hit = document.elementFromPoint(x, y)
      if (!el.contains(hit) && hit?.closest('label')?.control !== el) return false
    }
    if (!el.matches(nativeBox) || style.appearance !== 'none') return true
    // Reject an unpainted checkbox that .click() could still toggle.
    return (
      style.borderWidth !== '0px' ||
      style.outlineWidth !== '0px' ||
      style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
      style.backgroundImage !== 'none' ||
      style.boxShadow !== 'none' ||
      ['::before', '::after'].some((p) => getComputedStyle(el, p).content !== 'none')
    )
  }
  function customPaint(el) {
    if (!el.matches(nativeBox) || getComputedStyle(el).appearance !== 'none') return
    return [null, '::before', '::after']
      .map((part) => {
        const css = getComputedStyle(el, part)
        return [
          css.content,
          css.background,
          css.border,
          css.boxShadow,
          css.transform,
          css.opacity,
        ].join('|')
      })
      .join(';')
  }
  function checked(el) {
    if (!el?.matches(boxSelector) || !usable(el)) return null
    if (el.matches(nativeBox)) return el.indeterminate ? null : String(el.checked)
    const state = el.getAttribute('aria-checked')
    return state === 'true' || state === 'false' ? state : null
  }
  function read(el) {
    if (!el || el.matches('input,textarea,select')) return ''
    return (el.innerText || '').replace(/\s+/g, ' ').trim()
  }
  function matches(text, op, value) {
    if (text == null) return false
    if (op === 'checked' || op === 'value') return text === value
    if (op === 'text') return text.includes(value.trim())
    if (op === 'absent') return !text.includes(value.trim())
    // Never pass 12 on 112, on a line containing several metrics, or on a blank.
    const normalized = text
      .normalize('NFKC')
      .replace(/−/g, '-')
      .replace(/([+-])\s*(?:(?:\p{Sc}|[A-Z]{2,4}\$?|人民币)\s*)?(?=\d|\.\d)/giu, '$1')
      .replace(/\(\s*\p{Sc}\s*([\d,.]+)\s*\)/gu, '-$1')
    const parts = normalized.match(/[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[+-]?\.\d+/g)
    return parts?.length === 1 && Number(parts[0].replace(/,/g, '')) === Number(value)
  }
  // For submitted text a component may have consumed the marker without
  // forwarding it to the DOM. Resolve a unique semantic list, never the page.
  const listSelector = 'ul, ol, [role="list"], tbody'
  function entryText(target) {
    let scope = find(target)
    // Respect a hidden or ambiguous explicit marker. A different list
    // must not satisfy its check.
    if (!scope && document.querySelectorAll('[data-check="' + target + '"], #' + target).length)
      return null
    if (!scope || scope.matches('h1,h2,h3,h4,h5,h6,input,textarea,button,label')) {
      const lists = [...document.querySelectorAll(listSelector)].filter(visible)
      if (lists.length !== 1) return null
      scope = lists[0]
    }
    if (scope.closest('[role="status"],[role="alert"],[aria-hidden="true"]')) return null
    const rows = scope.matches(rowSelector) ? [scope] : [...scope.querySelectorAll(rowSelector)]
    if (!rows.length && !scope.matches(listSelector) && !scope.querySelector(listSelector)) {
      // Also allow a marked custom list built from divs.
      rows.push(...scope.children)
    }
    const text = []
    for (const row of rows) {
      if (!visible(row)) continue
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      let value = ''
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement
        if (
          !el.closest(
            'button,textarea,select,[role="status"],[role="alert"],[aria-hidden="true"]',
          ) &&
          visible(el)
        )
          value += walker.currentNode.nodeValue
      }
      text.push(value.replace(/\s+/g, ' ').trim())
    }
    return text.join('\n')
  }
  const isEntry = ([op, target, value], index) =>
    (op === 'text' || op === 'absent') &&
    (/list|items|tasks|todos|entries|records|rows|notes/i.test(target) ||
      steps
        .slice(0, index)
        .some(([op, name]) => op === 'click' && /^(add|append|create|insert|save)/i.test(name))) &&
    steps.slice(0, index).some(([action, , input]) => action === 'fill' && input === value) &&
    steps
      .slice(0, index)
      .some(([action, name]) => action === 'click' || (action === 'key' && name === 'Enter'))
  const entries = new Set()
  for (const [index, step] of steps.entries()) {
    if (isEntry(step, index)) entries.add(index)
  }
  function sample(index) {
    const [op, target] = steps[index]
    const el = find(target, op === 'checked')
    if (entries.has(index)) {
      const text = entryText(target)
      return !el && !text && op === 'text' ? null : text
    }
    if (!el) return null
    if (op === 'checked') return checked(el)
    if (op === 'value') return el.matches('input,textarea,select') ? el.value : null
    return el.matches('input,textarea,select') ? null : read(el)
  }
  const before = new Map()
  const stale = new Set()
  // Reject both pre-existing rows and an echo rendered while typing. Capture
  // this once at submission, not again when toggling or removing the row.
  if (!restore) {
    for (const i of entries) {
      if (steps[i][0] === 'text' && matches(sample(i), 'text', steps[i][2])) stale.add(i)
    }
  }
  const lastAction = steps.findLastIndex(isAction)
  let observedChange = false
  for (const [index, [op, target, value]] of steps.entries()) {
    if (restore && (index <= lastAction || op === 'changed')) continue
    progress(index)
    if (isAction(steps[index])) {
      // An earlier setup action cannot make an inert final action pass.
      observedChange = false
      for (let i = index + 1; i < steps.length && !isAction(steps[i]); i++) {
        before.set(i, sample(i))
      }
      if (op === 'click' || (op === 'key' && target === 'Enter')) {
        for (const i of entries) {
          const [kind, , input] = steps[i]
          if (i <= index || kind !== 'text') continue
          const fill = steps.findIndex(([type, , v]) => type === 'fill' && v === input)
          if (
            fill >= index ||
            steps.slice(fill + 1, index).some(([type]) => type === 'click' || type === 'key')
          )
            continue
          if (matches(sample(i), 'text', input)) stale.add(i)
        }
      }
    }
    if (op === 'key') {
      const key = target === 'Space' ? ' ' : target
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, code: target, bubbles: true, cancelable: true }),
      )
    } else if (op === 'fill' || op === 'click' || op === 'toggle') {
      const box =
        op === 'toggle' ||
        (op === 'click' && steps.some(([kind, name]) => kind === 'checked' && name === target))
      const el = find(target, box)
      if (!el) return 'missing'
      if (!usable(el)) return 'disabled'
      if (op !== 'fill') {
        if (
          box
            ? checked(el) === null
            : !el.matches('button, [role="button"], input[type="button"],' + boxSelector)
        )
          return 'input'
        const original = box && checked(el)
        const painted = box && customPaint(el)
        el.click()
        if (box) {
          await settle()
          const updated = find(target, true)
          // A filter can remove the row. Its disappearance must then be
          // explicitly asserted. Otherwise require the same control to flip.
          if (
            updated &&
            (checked(updated) === original || (painted && customPaint(updated) === painted))
          )
            return 'unchanged'
          continue
        }
      } else {
        if (
          !el.matches('input,textarea,select') ||
          el.readOnly ||
          el.matches(
            'input[type="file"],input[type="password"],input[type="hidden"],' + boxSelector,
          )
        )
          return 'input'
        // React tracks instance writes. Invoke the native setter before dispatch.
        const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
        if (!set) return 'input'
        set.call(el, value)
        if (!el.value && value) return 'input'
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }
    } else {
      const prior = before.get(index)
      if (stale.has(index)) return 'unchanged'
      if (!restore && op === 'absent' && !matches(prior, 'text', value)) return 'unchanged'
      // Wait briefly for asynchronous results or newly mounted controls.
      for (let retry = 0; ; retry++) {
        const text = sample(index)
        let reason
        if (text == null) reason = 'missing'
        else if (op === 'changed') {
          if (!text || text === prior) reason = 'unchanged'
        } else if (!matches(text, op, value)) reason = 'assert'
        if (!reason) {
          if (op === 'changed' || !matches(prior, op, value)) observedChange = true
          break
        }
        if (retry >= 6) return reason
        await settle()
      }
      continue
    }
    await settle()
  }
  if (!restore && !observedChange) return 'unchanged'
  if (!restore && entries.size && !hasSave()) return 'restore'
}

// A disposable host gives each run its own channel and in-memory snapshot.
// It has no path to the live project's storage, even on failure or abort.
async function runChecks(
  html,
  steps,
  signal,
  seed = null,
  requireSave = false,
  autoRestore = true,
) {
  if (!validSteps(steps) || signal?.aborted) return { ok: false, index: 0, reason: 'invalid' }
  const host = document.createElement('div')
  host.inert = true
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText =
    'position:fixed;left:-2000px;top:0;width:960px;height:720px;opacity:0;pointer-events:none'
  document.body.append(host)
  const abort = () => closePreview(host)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const saved = await stage(host, html, seed, null, null, false, steps, false, autoRestore)
    if (signal?.aborted) return { ok: false, index: 0, reason: 'runtime' }
    // A changed label has no known value to compare on a fresh load.
    const finalAction = steps.findLastIndex(([op]) =>
      ['click', 'key', 'fill', 'toggle'].includes(op),
    )
    const exact = steps.slice(finalAction + 1).some(([op]) => op !== 'changed')
    if (requireSave && (saved == null || !exact))
      return { ok: false, index: steps.length - 1, reason: 'restore' }
    if (saved !== undefined && (autoRestore || requireSave)) {
      try {
        await stage(host, html, saved, null, null, false, steps, true)
      } catch (error) {
        return { ok: false, index: error.index ?? steps.length - 1, reason: 'restore' }
      }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, index: error.index ?? 0, reason: error.reason || 'runtime' }
  } finally {
    signal?.removeEventListener('abort', abort)
    closePreview(host)
    host.remove()
  }
}

function previewBoot(token, raw, steps, restore, autoRestore, run) {
  const channel = new MessageChannel()
  const send = channel.port1.postMessage.bind(channel.port1)
  parent.postMessage(token, '*', [channel.port2])
  channel.port1.onmessage = ({ data }) => {
    if (data?.type === 'move' && /^Arrow(Up|Down|Left|Right)$/.test(data.key))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: data.key, cancelable: true }))
  }
  document.currentScript.remove()
  let ready = false
  let testing = false
  let saved
  const hasSnapshot = raw != null && raw !== 'null'
  window.loadState = (fallback) => (raw === undefined ? fallback : (JSON.parse(raw) ?? fallback))
  window.saveState = (value) => {
    if (!ready && hasSnapshot && !steps) return
    let data
    try {
      data = JSON.stringify(value)
      if (data === undefined || data.length > 400000) throw new Error()
    } catch {
      send({ type: 'saveError' })
      return
    }
    raw = data
    if (testing && !restore) saved = data
    if (!steps) send({ type: 'save', data })
  }
  const fail = () => {
    if (!ready) send({ type: 'error' })
  }
  addEventListener('error', fail)
  addEventListener('unhandledrejection', fail)
  addEventListener('securitypolicyviolation', fail)
  addEventListener(
    'load',
    () =>
      setTimeout(async () => {
        const body = document.body
        const content =
          body && (body.innerText.trim() || body.querySelector('input,button,canvas,svg'))
        if (!content) return fail()
        if (steps) {
          try {
            testing = true
            const reason = await run(
              steps,
              (index) => send({ type: 'step', index }),
              restore,
              () => !autoRestore || saved !== undefined,
            )
            if (reason) return send({ type: 'error', reason })
          } catch {
            return fail()
          }
        }
        ready = true
        send({ type: 'ready', saved })
      }, 400),
    { once: true },
  )
}

function stage(
  host,
  html,
  snapshot,
  onSave,
  onSaveError,
  arrows = false,
  steps = null,
  restore = false,
  autoRestore = true,
) {
  return new Promise((resolve, reject) => {
    const state = previewHosts.get(host) || {}
    previewHosts.set(host, state)
    state.cancel?.()
    const token = crypto.getRandomValues(new Uint32Array(4)).join('-')
    const raw = JSON.stringify(snapshot ?? null)
    const policy =
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'; worker-src 'none'"
    const args = JSON.stringify([token, raw, steps, restore, autoRestore]).replace(/</g, '\\u003c')
    const bootstrap =
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '">' +
      '<script>(' +
      previewBoot.toString() +
      ')(...' +
      args +
      (steps ? ',' + exercise.toString() : '') +
      ')<\/script>'
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-forms')
    frame.referrerPolicy = 'no-referrer'
    frame.allow =
      "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
    frame.title = steps ? '隔离功能测试' : '应用预览'
    frame.className = 'pending'
    frame.style.cssText = 'position:absolute;inset:0;opacity:0;pointer-events:none'
    frame.inert = true
    if (steps) {
      frame.style.width = '100%'
      frame.style.height = '100%'
    }
    let index = 0
    let port,
      pending,
      committed = false,
      disposed = false

    // Route arrows through the private port only when the playable frame
    // is visible. Events from a focused iframe do not bubble to its parent.
    function forward(event) {
      if (
        !committed ||
        disposed ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !/^Arrow(Up|Down|Left|Right)$/.test(event.key) ||
        document.querySelector('dialog[open]') ||
        document.activeElement?.closest('textarea, input, select, [contenteditable]') ||
        host.closest('.viewing-code') ||
        !frame.getClientRects().length ||
        getComputedStyle(frame).visibility !== 'visible'
      )
        return
      event.preventDefault()
      port.postMessage({ type: 'move', key: event.key })
    }
    function dispose() {
      window.removeEventListener('keydown', forward)
      disposed = true
      clearTimeout(timer)
      window.removeEventListener('message', connect)
      port?.close()
      frame.remove()
    }
    function cancel(message = '预览已取消', reason = 'runtime') {
      if (disposed || committed) return
      state.cancel = null
      dispose()
      const error = new Error(message)
      if (steps) Object.assign(error, { reason, index })
      reject(error)
    }
    function persist(data) {
      // A late edit in the old preview wins over a stale candidate.
      state.cancel?.('原应用的数据已变化，请重新生成。')
      onSave?.(JSON.parse(data))
    }
    function receive({ data }) {
      if (disposed || !data || frame.parentElement !== host) return
      if (
        steps &&
        data.type === 'step' &&
        Number.isInteger(data.index) &&
        data.index >= 0 &&
        data.index < steps.length
      ) {
        index = data.index
      } else if (
        data.type === 'save' &&
        typeof data.data === 'string' &&
        data.data.length <= 400000
      ) {
        if (committed) persist(data.data)
        else if (snapshot == null) pending = data.data // Never replace prior records during startup.
      } else if (data.type === 'saveError') {
        const warning = '应用数据过大或格式不正确，当前更改未保存。'
        if (!committed) return cancel(warning)
        state.cancel?.('原应用有未保存的数据，请检查后重试。')
        onSaveError?.(warning)
      } else if (data.type === 'error') {
        const reason = ['missing', 'input', 'disabled', 'assert', 'unchanged', 'restore'].includes(
          data.reason,
        )
          ? data.reason
          : 'runtime'
        cancel('应用启动时发生错误或未显示内容，请重试。', reason)
      } else if (data.type === 'ready' && !committed) {
        if (steps) {
          state.cancel = null
          dispose()
          return resolve(data.saved === undefined ? undefined : JSON.parse(data.saved))
        }
        clearTimeout(timer)
        state.cancel = null
        state.dispose?.()
        state.dispose = dispose
        committed = true
        if (arrows) window.addEventListener('keydown', forward)
        frame.inert = false
        frame.className = ''
        frame.removeAttribute('style')
        resolve()
        // Let the host commit the project before accepting any startup write.
        if (pending !== undefined)
          queueMicrotask(() => {
            if (!disposed) persist(pending)
          })
      }
    }
    function connect(event) {
      if (
        event.source !== frame.contentWindow ||
        event.origin !== 'null' ||
        event.data !== token ||
        !event.ports[0]
      )
        return
      window.removeEventListener('message', connect)
      port = event.ports[0]
      port.onmessage = receive
    }
    const timer = setTimeout(() => cancel('预览启动超时，请精简需求后重试。', 'timeout'), 6000)
    state.cancel = cancel
    window.addEventListener('message', connect)
    frame.srcdoc = bootstrap + html.replace(/^[\s\S]*?<html\b[^>]*>\s*(?:<head\b[^>]*>)?/i, '')
    host.append(frame)
  })
}

function closePreview(host) {
  const state = previewHosts.get(host)
  state?.cancel?.()
  state?.dispose?.()
  previewHosts.delete(host)
}

// Export a trusted outer shell, never the generated code as a top-level page.
function exportPage(html, key) {
  const args = JSON.stringify([html, 'mini-atoms:' + key]).replace(/</g, '\\u003c')
  const runtime = [localStore, previewBoot, stage].map((fn) => fn.toString()).join('\n')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'self' about:; base-uri 'none'; form-action 'none'">
<title>Mini Atoms · 独立应用</title>
<style>body{margin:0;font:16px system-ui}main{position:relative}iframe{display:block;border:0;width:100%;height:100vh;height:100dvh}aside:not(:empty){background:#fff5da;color:#744619;position:fixed;bottom:8px;left:8px;padding:12px}</style>
</head><body><main></main><aside role="status"></aside><script>
const previewHosts = new WeakMap();
${runtime}
const [source, key] = ${args};
const note = document.querySelector('aside');
const storage = localStore(key);
function warn(message = '') { note.textContent = [storage.error, message].filter(Boolean).join(' '); }
warn();
stage(document.querySelector('main'), source, storage.value, value => {
  storage.write(value);
  warn();
}, warn).catch(e => warn(e.message));
<\/script></body></html>`
}
