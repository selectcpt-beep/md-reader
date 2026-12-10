// 渲染装饰插件共用的纯函数：零依赖（不引 Milkdown、不碰 DOM），
// 方便 vitest 直接测。插件文件（safe-click / emoji-shortcode / vitepress-containers）引用它。
// 注意：渲染器普通 JS（markdown.js / ui.js / live-editor.js）是 plain <script> 加载，
// 不能 import；这里只放 Milkdown 插件用的纯函数。

// ---- 防误删三击（safe-click.js 用）----
// 和 ProseMirror 内置判定一致：500ms 内、10px 内算连击
// （源码：isNear 用 dx*dx + dy*dy < 100；lastClick.time 差 < 500）
export function classifyClick(lastClick, event) {
  const now = Date.now();
  const dx = (lastClick && lastClick.x ? lastClick.x : 0) - event.clientX;
  const dy = (lastClick && lastClick.y ? lastClick.y : 0) - event.clientY;
  const near = dx * dx + dy * dy < 100;
  const quick = now - (lastClick && lastClick.time ? lastClick.time : 0) < 500;
  if (!quick || !near) return 'singleClick';
  if (lastClick.type === 'singleClick') return 'doubleClick';
  if (lastClick.type === 'doubleClick') return 'tripleClick';
  return 'singleClick';
}

// 只有“三击 + 空白处（posAtCoords 的 inside === -1）”才拦截；段内三击（选段落）放行
export function shouldInterceptTripleClick(type, inside) {
  return type === 'tripleClick' && inside === -1;
}

// ---- emoji 短码（emoji-shortcode.js 用）----
// 常用 GitHub 短码（先收常见的；没收到的短码保持原样显示，不乱猜）
export const EMOJI_MAP = {
  '+1': '👍',
  '-1': '👎',
  '100': '💯',
  smile: '😄',
  smiley: '😃',
  grin: '😁',
  laughing: '😆',
  joy: '😂',
  wink: '😉',
  blush: '😊',
  heart_eyes: '😍',
  kissing_heart: '😘',
  sunglasses: '😎',
  thinking: '🤔',
  confused: '😕',
  cry: '😢',
  sob: '😭',
  angry: '😠',
  rage: '😡',
  skull: '💀',
  ghost: '👻',
  alien: '👽',
  robot: '🤖',
  fire: '🔥',
  star: '⭐',
  star2: '🌟',
  sparkles: '✨',
  zap: '⚡',
  boom: '💥',
  tada: '🎉',
  thumbsup: '👍',
  thumbsdown: '👎',
  ok_hand: '👌',
  pray: '🙏',
  clap: '👏',
  wave: '👋',
  eyes: '👀',
  muscle: '💪',
  brain: '🧠',
  heart: '❤️',
  broken_heart: '💔',
  blue_heart: '💙',
  green_heart: '💚',
  yellow_heart: '💛',
  orange_heart: '🧡',
  purple_heart: '💜',
  black_heart: '🖤',
  white_heart: '🤍',
  white_check_mark: '✅',
  check: '✔️',
  heavy_check_mark: '✔️',
  x: '❌',
  heavy_multiplication_x: '✖️',
  warning: '⚠️',
  no_entry: '⛔',
  question: '❓',
  exclamation: '❗',
  bulb: '💡',
  book: '📖',
  books: '📚',
  memo: '📝',
  pencil: '✏️',
  rocket: '🚀',
  airplane: '✈️',
  car: '🚗',
  gift: '🎁',
  trophy: '🏆',
  medal: '🏅',
  crown: '👑',
  gem: '💎',
  chart: '📊',
  key: '🔑',
  lock: '🔒',
  unlock: '🔓',
  hammer: '🔨',
  wrench: '🔧',
  gear: '⚙️',
  link: '🔗',
  paperclip: '📎',
  calendar: '📅',
  clock: '🕐',
  hourglass: '⏳',
  watch: '⌚',
  battery: '🔋',
  phone: '📱',
  computer: '💻',
  camera: '📷',
  tv: '📺',
  music: '🎵',
  film: '🎬',
  bug: '🐛',
  art: '🎨',
  test_tube: '🧪',
  package: '📦',
  recycle: '♻️',
  lipstick: '💄',
};

const SHORTCODE_RE = /:([a-z0-9_+\-]+):/g;

// 找出一行文字里所有在表里的短码（返回名字、表情、在行内的位置）
export function findShortcodes(text) {
  const out = [];
  SHORTCODE_RE.lastIndex = 0;
  let m;
  while ((m = SHORTCODE_RE.exec(text)) !== null) {
    const emoji = EMOJI_MAP[m[1]];
    if (!emoji) continue;
    out.push({ name: m[1], emoji, index: m.index, length: m[0].length });
  }
  return out;
}

// ---- VitePress 容器（vitepress-containers.js 用）----
export const CONTAINER_OPEN_RE = /^\s*::: *(info|tip|warning|danger|details)(?:[ \t]+(.*))?$/i;
export const CONTAINER_CLOSE_RE = /^\s*::: *$/;
export const CONTAINER_DEFAULT_TITLES = {
  info: 'Info',
  tip: 'Tip',
  warning: 'Warning',
  danger: 'Danger',
  details: 'Details',
};

// 开头行：:::info 标题文字（标题和 kind 在同一行，没写标题用默认标题）
export function matchContainerOpen(text) {
  const m = (text || '').match(CONTAINER_OPEN_RE);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const title = (m[2] || '').trim() || CONTAINER_DEFAULT_TITLES[kind] || kind;
  return { kind, title };
}

// 收尾行：:::（前面可缩进）
export function isContainerClose(text) {
  return CONTAINER_CLOSE_RE.test(text || '');
}
