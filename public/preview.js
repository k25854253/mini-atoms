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
        blocked = store.error = '本机数据已在其他页面更改，已暂停保存。请先备份当前更改，再刷新页面。'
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

function previewBoot(token, raw) {
  const channel = new MessageChannel()
  const send = channel.port1.postMessage.bind(channel.port1)
  parent.postMessage(token, '*', [channel.port2])
  channel.port1.onmessage = ({ data }) => {
    if (data?.type === 'move' && /^Arrow(Up|Down|Left|Right)$/.test(data.key))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: data.key, cancelable: true }))
  }
  document.currentScript.remove()
  let ready = false
  const hasSnapshot = raw != null && raw !== 'null'
  window.loadState = (fallback) => (raw === undefined ? fallback : (JSON.parse(raw) ?? fallback))
  window.saveState = (value) => {
    if (!ready && hasSnapshot) return
    let data
    try {
      data = JSON.stringify(value)
      if (data === undefined || data.length > 400000) throw new Error()
    } catch {
      send({ type: 'saveError' })
      return
    }
    raw = data
    send({ type: 'save', data })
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
      setTimeout(() => {
        const body = document.body
        const content = body && (body.innerText.trim() || body.querySelector('input,button,canvas,svg'))
        if (!content) return fail()
        ready = true
        send({ type: 'ready' })
      }, 400),
    { once: true },
  )
}

function stage(host, html, snapshot, onSave, onSaveError, arrows = false) {
  return new Promise((resolve, reject) => {
    const state = previewHosts.get(host) || {}
    previewHosts.set(host, state)
    state.cancel?.()
    const token = crypto.getRandomValues(new Uint32Array(4)).join('-')
    const raw = JSON.stringify(snapshot ?? null)
    const policy =
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'; worker-src 'none'"
    const args = JSON.stringify([token, raw]).replace(/</g, '\\u003c')
    const bootstrap =
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '">' +
      '<script>(' +
      previewBoot.toString() +
      ')(...' +
      args +
      ')<\/script>'
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-forms')
    frame.referrerPolicy = 'no-referrer'
    frame.allow =
      "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
    frame.title = '应用预览'
    frame.className = 'pending'
    frame.style.cssText = 'position:absolute;inset:0;opacity:0;pointer-events:none'
    frame.inert = true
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
    function cancel(message = '预览已取消') {
      if (disposed || committed) return
      state.cancel = null
      dispose()
      reject(new Error(message))
    }
    function persist(data) {
      // A late edit in the old preview wins over a stale candidate.
      state.cancel?.('原应用的数据已变化，请重新生成。')
      onSave?.(JSON.parse(data))
    }
    function receive({ data }) {
      if (disposed || !data || frame.parentElement !== host) return
      if (data.type === 'save' && typeof data.data === 'string' && data.data.length <= 400000) {
        if (committed) persist(data.data)
        else if (snapshot == null) pending = data.data // Never replace prior records during startup.
      } else if (data.type === 'saveError') {
        const warning = '应用数据过大或格式不正确，当前更改未保存。'
        if (!committed) return cancel(warning)
        state.cancel?.('原应用有未保存的数据，请检查后重试。')
        onSaveError?.(warning)
      } else if (data.type === 'error') {
        cancel('应用启动时发生错误或未显示内容，请重试。')
      } else if (data.type === 'ready' && !committed) {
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
    const timer = setTimeout(() => cancel('预览启动超时，请精简需求后重试。'), 6000)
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
