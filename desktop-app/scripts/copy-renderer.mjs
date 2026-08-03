// 拷贝渲染进程静态资源到 dist/renderer（index.html / css / data / vendor）
// Windows + 中文路径下 cpSync 递归目录会崩溃，改用逐文件 copyFileSync
import { mkdirSync, readdirSync, rmSync, statSync, copyFileSync, existsSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src', 'renderer');
const dest = join(root, 'dist', 'renderer');

const targets = ['index.html', 'css', 'data', 'vendor'];

function copyTree(fromDir, toDir) {
  mkdirSync(toDir, { recursive: true });
  for (const entry of readdirSync(fromDir)) {
    const from = join(fromDir, entry);
    const to = join(toDir, entry);
    const stat = statSync(from);
    if (stat.isDirectory()) {
      copyTree(from, to);
    } else {
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
  }
}

mkdirSync(dest, { recursive: true });
for (const t of targets) {
  const from = join(src, t);
  if (!existsSync(from)) {
    console.log(`[copy] skip (不存在): ${t}`);
    continue;
  }
  const to = join(dest, t);
  rmSync(to, { recursive: true, force: true });
  if (statSync(from).isDirectory()) {
    copyTree(from, to);
  } else {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  console.log(`[copy] ${t} -> dist/renderer/${t}`);
}
