// 第七轮：双击缝隙晚落稳——100ms 守卫收工后，选区再落回表头就没人管了。
// 探针 probe-gap7-late.cjs 已证实：300ms/700ms 再把选区设回表头词，打字就进表头。
// 修法：延迟复查延长到 1000ms + selectionchange 快守卫 + 用户接管即撤防。
// 这些测试钉住源码里的关键点（真实行为由无头 Electron 探针验）。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const liveEditor = fs.readFileSync(path.join(root, 'src/renderer/js/modules/live-editor.js'), 'utf8').replace(/\r\n/g, '\n');

function dblclickBody() {
  const start = liveEditor.indexOf("host.addEventListener('dblclick'");
  expect(start).toBeGreaterThan(-1);
  return liveEditor.slice(start, liveEditor.indexOf('if (session.editing) return;', start));
}

describe('第七轮：晚落稳守卫', () => {
  it('延迟复查延长到 1000ms：[0, 30, 100, 200, 400, 700, 1000]', () => {
    const body = dblclickBody();
    expect(body).toContain('[0, 30, 100, 200, 400, 700, 1000].forEach((ms) => {');
  });

  it('待复查定时器记在 host 上，换双击/撤防时能清掉', () => {
    const body = dblclickBody();
    expect(body).toContain('host._mdRecheckTimers');
    expect(body).toContain('host._mdRecheckTimers.forEach(clearTimeout)');
  });

  it('复查只对双击时的那个 session 生效，换文件后不拿旧坐标碰新文档', () => {
    const body = dblclickBody();
    expect(body).toContain('const dblSession = session;');
    expect(body).toContain('session === dblSession');
  });

  it('用户点鼠标就撤待复查，不跟用户抢光标', () => {
    const body = dblclickBody();
    expect(body).toContain('disarmRecheckTimers');
    expect(body).toContain("document.addEventListener('mousedown', disarmRecheckTimers, true);");
    expect(body).toContain('setTimeout(disarmRecheckTimers, 1000);');
  });

  it('selectionchange 快守卫：双击后 1000ms 内选区一落回表里立刻复查', () => {
    const body = dblclickBody();
    expect(body).toContain("document.addEventListener('selectionchange', onGuardSelChange);");
    expect(body).toContain('const guardUntil = Date.now() + 1000;');
    expect(body).toContain('session.instance.recheckTableLeak(gx, gy)');
    expect(body).toContain('setTimeout(disarmSelGuard, 1000);');
  });

  it('快守卫用户接管即撤：点鼠标或按键盘都撤防', () => {
    const body = dblclickBody();
    expect(body).toContain("document.addEventListener('mousedown', disarmSelGuard, true);");
    expect(body).toContain("document.addEventListener('keydown', disarmSelGuard, true);");
  });

  it('延迟复查仍走 recheckTableLeak，不直接调 fixTableLeak（免得多插段落、挪走刚打的字）', () => {
    const body = dblclickBody();
    expect(body.match(/fixTableLeak\(e\.clientX, e\.clientY, false, true\)/g)?.length).toBe(1);
    expect(body).not.toContain('recheckTableLeak(e.clientX, e.clientY)');
  });
});
