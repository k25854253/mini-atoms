// The model owns application code only. Build scripts and dependencies come
// from this versioned scaffold, never from a model response or a user prompt.
export const sources = ['src/App.jsx', 'src/Panel.jsx', 'src/styles.css']

const manifest = {
  name: 'mini-atoms-app',
  private: true,
  version: '1.0.0',
  type: 'module',
  scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
  dependencies: { react: '19.3.1', 'react-dom': '19.3.1' },
  devDependencies: { vite: '8.4.4' },
}

const scaffold = {
  'package.json': JSON.stringify(manifest, null, 2) + '\n',
  'index.html': `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Mini Atoms · React 应用</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
  'src/main.jsx': `import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'

// 在线预览由工作台提供存储。独立运行时只读写当前站点的本地记录。
if (typeof window.loadState !== 'function') {
  const key = 'mini-atoms:app:__APP_ID__'
  window.loadState = (fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback
    } catch {
      return fallback
    }
  }
  window.saveState = (value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      document.getElementById('save-warning').hidden = false
    }
  }
  const warning = document.createElement('aside')
  warning.id = 'save-warning'
  warning.hidden = true
  warning.setAttribute('role', 'alert')
  warning.textContent = '无法写入浏览器存储，本次更改未保存。'
  document.body.prepend(warning)
}

createRoot(document.getElementById('root')).render(<App />)
`,
}

// Preserve the standalone app's storage namespace across edits.
export function createProject(code, id = crypto.randomUUID()) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid project ID')
  const files = {
    ...scaffold,
    'src/main.jsx': scaffold['src/main.jsx'].replace('__APP_ID__', id),
  }
  const paths = Object.hasOwn(code, 'src/engine.js') ? [...sources, 'src/engine.js'] : sources
  for (const path of paths) {
    const text = code?.[path]
    if (typeof text !== 'string' || !text.trim() || text.length > 32000)
      throw new Error('Invalid source file: ' + path)
    files[path] = text.trim() + '\n'
  }
  return files
}

export function projectId(files) {
  return files?.['src/main.jsx']?.match?.(/mini-atoms:app:([a-f0-9-]{36})'/)?.[1]
}

export function isProject(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) return false
  try {
    const id = projectId(files)
    if (!id) return false
    const canonical = createProject(files, id)
    return (
      Object.keys(files).length === Object.keys(canonical).length &&
      Object.entries(canonical).every(([path, content]) => files[path] === content)
    )
  } catch {
    return false
  }
}
