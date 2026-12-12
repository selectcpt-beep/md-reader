import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { decodeTextBytes } from '../src/main/utils/text-decode';

// 「中文」的 GBK 字节：D6 D0 CE C4
const gbkZhongwen = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]);

describe('decodeTextBytes', () => {
  it('UTF-8 中文按 UTF-8 解码', () => {
    expect(decodeTextBytes(Buffer.from('# 中文标题\n正文', 'utf-8'))).toBe('# 中文标题\n正文');
  });

  it('带 BOM 的 UTF-8 去掉 BOM', () => {
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('你好', 'utf-8')]);
    expect(decodeTextBytes(buf)).toBe('你好');
  });

  it('GBK 字节在 UTF-8 解不开时按 GB18030 解码', () => {
    expect(decodeTextBytes(gbkZhongwen)).toBe('中文');
  });

  it('纯 ASCII 不变', () => {
    expect(decodeTextBytes(Buffer.from('# Title\n', 'ascii'))).toBe('# Title\n');
  });

  const gbkSample = '/workspace/combined-verify/full-test/edge/非UTF8-GBK.md';
  it.skipIf(!fs.existsSync(gbkSample))('测试样例 非UTF8-GBK.md 解出中文', () => {
    const text = decodeTextBytes(fs.readFileSync(gbkSample));
    expect(text).toContain('中文标题');
    expect(text).toContain('这是用 GBK 编码的正文');
    expect(text).not.toContain('\uFFFD');
  });

  const docsDir = '/workspace/combined-verify/full-test/docs';
  it.skipIf(!fs.existsSync(docsDir))('真实 UTF-8 文档不会被当成 GBK', () => {
    for (const f of fs.readdirSync(docsDir)) {
      const buf = fs.readFileSync(path.join(docsDir, f));
      expect(decodeTextBytes(buf)).toBe(buf.toString('utf-8'));
    }
  });
});
