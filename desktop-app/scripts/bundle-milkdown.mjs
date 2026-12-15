// 把 Milkdown Crepe 打成 IIFE，供离线 Electron 渲染进程加载
import * as esbuild from 'esbuild';
import { mkdirSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'src/renderer/js/editor/milkdown-entry.js');
const outJs = join(root, 'src/renderer/vendor/milkdown-editor.js');

mkdirSync(dirname(outJs), { recursive: true });

await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  outfile: outJs,
  sourcemap: false,
  minify: true,
  logLevel: 'info',
  mainFields: ['module', 'browser', 'main'],
  loader: {
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
    '.eot': 'dataurl',
    '.svg': 'dataurl',
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const outCss = join(root, 'src/renderer/vendor/milkdown-editor.css');
console.log('[bundle-milkdown] js ->', outJs);
console.log('[bundle-milkdown] css ->', existsSync(outCss) ? outCss : '(未生成)');
