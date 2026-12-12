// 文本文件解码：先按 UTF-8 严格解码；解不开时再按 GB18030（兼容 GBK）解码。
// 只要 UTF-8 能解开，就一定按 UTF-8，不会把 UTF-8 文件误判成 GBK。

function stripBom(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3);
  }
  return bytes;
}

export function decodeTextBytes(input: Uint8Array): string {
  const bytes = stripBom(input);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // 不是合法 UTF-8，按 GB18030 再试
  }
  try {
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  } catch {
    // 两种都解不开（例如二进制），退回宽松 UTF-8，用替换符显示
    return new TextDecoder('utf-8').decode(bytes);
  }
}
