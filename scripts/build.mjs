import { build } from 'esbuild'

// Bundle the trusted React runtime separately. The workspace only handles its
// text, the sandbox runs it with the network disabled. No CDN or dynamic eval.
const options = {
  bundle: true,
  platform: 'browser',
  format: 'iife',
  minify: true,
  target: 'es2020',
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'inline',
}
const runtime = await build({
  ...options,
  globalName: 'ReactRuntime',
  write: false,
  stdin: {
    resolveDir: process.cwd(),
    contents: "import react from 'react'; import client from 'react-dom/client'; export {react,client}",
  },
})
await build({
  ...options,
  globalName: 'MiniProject',
  entryPoints: ['src/compiler.js'],
  define: { ...options.define, REACT_SOURCE: JSON.stringify(runtime.outputFiles[0].text) },
  outfile: 'public/dist/project.js',
})
