// --health never invokes the model. The default generation test consumes AI quota.
import { isProject } from '../src/project.js'
import { setTimeout as wait } from 'node:timers/promises'
const health = process.argv[2] === '--health'
const base = process.argv[health ? 3 : 2] || 'http://localhost:8787'
const url = new URL(health ? '/api/health' : '/api/generate', base)
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol !== 'https:')
  throw new Error('Use HTTPS.')

if (health) {
  for (let i = 1; i <= 5; i++) {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) }).catch(
      () => null,
    )
    const result = await r?.json().catch(() => null)
    if (r?.ok && result?.ok === true && result.enabled === true && result.binding === true) {
      console.log('健康检查通过，生成已开启，AI 绑定存在。未调用模型。')
      process.exitCode = 0
      break
    }
    if (i < 5) await wait(2500)
    else {
      console.error('健康检查未通过，请检查网址、生成开关和 AI 绑定。')
      process.exitCode = 1
    }
  }
} else {
  console.log('调用真实模型，会消耗账号额度。', url.origin)
  const r = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '做一个简洁的计数器，可以加一、减一和归零。' }),
    signal: AbortSignal.timeout(85000),
  }).catch(() => null)
  const data = await r?.json().catch(() => null)
  if (!r?.ok || !isProject(data?.files) || ![1, 2].includes(data?.attempts)) {
    console.error('生成检查未通过。', r?.status ?? '网络不可用或请求超时', data?.error || '')
    process.exitCode = 1
  } else {
    console.log('生成接口与 React 多文件工程结构检查通过。交互与保存仍需在浏览器中测试。', {
      files: Object.keys(data.files),
      attempts: data.attempts,
      elapsedMs: data.elapsedMs,
    })
  }
}
