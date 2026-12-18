// Compile source to text only. Application modules never execute in the workbench.
// The preview frame receives React and all modules inline so it needs no network.
import { transform } from 'sucrase'
import { zipSync, strToU8 } from 'fflate'
import { isProject } from './project.js'

function assertProject(files) {
  if (!isProject(files)) throw new Error('项目文件不完整或构建配置已改变。')
}

export function zip(files) {
  assertProject(files)
  const entries = Object.entries(files).map(([name, value]) => [name, strToU8(value)])
  return new Blob([zipSync(Object.fromEntries(entries))], { type: 'application/zip' })
}

function compile(files, path) {
  try {
    const { code } = transform(files[path], {
      transforms: ['jsx', 'imports'],
      jsxRuntime: 'classic',
      production: true,
      filePath: path,
    })
    return code
  } catch {
    throw new Error(path + ' 编译失败，请重新生成。')
  }
}

export async function preview(files) {
  assertProject(files)
  const paths = ['Panel.jsx', 'App.jsx', 'main.jsx']
  if (files['src/engine.js']) paths.unshift('engine.js')
  const modules = paths.map((file) => {
    const code = compile(files, 'src/' + file)
    return `define('./${file}', function(exports, require) {\n${code}\n});`
  })
  // Only the selected modules and bundled dependencies exist.
  const runtime = `${REACT_SOURCE}
;(function () {
  const exportsByPath = new Map([
    ['react', ReactRuntime.react], ['react-dom/client', ReactRuntime.client], ['./styles.css', {}]
  ]);
  function require(path) {
    if (!exportsByPath.has(path)) throw new Error('Unknown module');
    return exportsByPath.get(path);
  }
  function define(path, factory) {
    const exports = {};
    factory(exports, require);
    exportsByPath.set(path, exports);
    exportsByPath.set(path.slice(0, path.lastIndexOf('.')), exports);
  }
  ${modules.join('\n')}
})();`
  const style = files['src/styles.css'].replace(/<\/style/gi, '<\\/style')
  const code = runtime.replace(/<\/script/gi, '<\\/script')
  return files['index.html']
    .replace('</head>', () => '<style>' + style + '</style></head>')
    .replace(
      '<script type="module" src="/src/main.jsx"></script>',
      () => '<script>' + code + '</script>',
    )
}

export { isProject }
