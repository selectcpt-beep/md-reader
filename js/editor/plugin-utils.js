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
    if (!quick || !near)
        return 'singleClick';
    if (lastClick.type === 'singleClick')
        return 'doubleClick';
    if (lastClick.type === 'doubleClick')
        return 'tripleClick';
    return 'singleClick';
}
// 只有“三击 + 空白处（posAtCoords 的 inside === -1）”才拦截；段内三击（选段落）放行
export function shouldInterceptTripleClick(type, inside) {
    return type === 'tripleClick' && inside === -1;
}
// ---- 标题清洗（目录用，toc / extractHeadings 共用逻辑的纯函数版）----
// 把标题里的 Markdown 源码变成干净文字：去链接、图片/徽章、HTML 标签、
// 强调符号、行尾 {#id}。只留文字，点目录跳转用的 id 也从干净文字算。
export function cleanHeadingText(text) {
    let t = (text || '').trim();
    // 行尾 Pandoc 锚点 {#id}
    t = t.replace(/\s*\{#[^}]+\}\s*$/, '');
    // 图片/徽章 ![alt](url)：整段去掉（徽章没有文字可留）
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    // 链接 [文字](url) / [文字][ref]：只留文字
    t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');
    // 自链接 <https://...>：留网址；其余 HTML 标签去掉
    // 行内代码先取出来放一边：里面的 <template> 这类尖括号是要显示的文字，
    // 不能被下面“去 HTML 标签”一起删掉（之前目录里显示成 “v-for on ``”）。
    // 放回去时目录用 escapeHtml 输出，不会当成真标签执行。
    const codes = [];
    t = t.replace(/`([^`]+)`/g, (_, c) => {
        codes.push(c);
        return `\u0000${codes.length - 1}\u0000`;
    });
    t = t.replace(/<(https?:[^>\s]+)>/g, '$1');
    t = t.replace(/<[^>]+>/g, '');
    // 加粗、斜体、删除线：只留文字
    t = t.replace(/`([^`]+)`/g, '$1');
    t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
    t = t.replace(/__([^_]+)__/g, '$1');
    t = t.replace(/\*([^*]+)\*/g, '$1');
    t = t.replace(/~~([^~]+)~~/g, '$1');
    // 徽章去掉后常剩一个孤零零的分隔符 "·"：收尾
    t = t.replace(/\s*·\s*$/, '');
    t = t.replace(/\s{2,}/g, ' ').trim();
    t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
    return t;
}
// ---- VitePress 容器：按“行”解析（vitepress-containers.js 与 marked 只读渲染共用）----
// lines：容器所在段落按行切开的字符串（首行是 :::kind 标题行，末行是 :::）。
// 返回 { kind, title, bodyLines, closeLineIndex }，不是容器返回 null。
// 注意：不能对整段 textContent 用 ^...$ 匹配——真文档里围栏、标题、正文、收尾
// 都在同一个段落里（行与行之间没有空行），整段匹配永远失败，这就是之前
// :::info 原样印出来的原因。
export function parseContainerLines(lines) {
    if (!lines || lines.length < 2)
        return null;
    const open = matchContainerOpen(lines[0]);
    if (!open)
        return null;
    // 收尾行：最后一行；允许末尾跟几个空行
    let end = lines.length - 1;
    while (end > 0 && (lines[end] || '').trim() === '')
        end--;
    if (!isContainerClose(lines[end]))
        return null;
    return {
        kind: open.kind,
        title: open.title,
        bodyLines: lines.slice(1, end),
        closeLineIndex: end,
    };
}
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
    // HelloGitHub 等内容表头常用的短码
    card_index: '📇', jack_o_lantern: '🎃', pumpkin: '🎃', beer: '🍺', beers: '🍻', fish_cake: '🍥', octocat: '🐙',
    bookmark: '🔖', bookmark_tabs: '📑', label: '🏷️', pushpin: '📌', round_pushpin: '📍', mag: '🔍',
    bell: '🔔', globe_with_meridians: '🌐', speech_balloon: '💬', coffee: '☕', tea: '🍵',
    video_game: '🎮', smile_cat: '😸', dog: '🐶', cat: '🐱', penguin: '🐧', turtle: '🐢', whale: '🐳', bee: '🐝',
    seedling: '🌱', herb: '🌿', four_leaf_clover: '🍀', sun: '☀️', moon: '🌙', cloud: '☁️', snowflake: '❄️',
    rainbow: '🌈', apple: '🍎', pizza: '🍕', cake: '🍰', cookie: '🍪', candy: '🍬',
    dart: '🎯', game_die: '🎲', balloon: '🎈', confetti_ball: '🎊', fireworks: '🎆', birthday: '🎂',
    envelope: '✉️', email: '📧', inbox_tray: '📥', outbox_tray: '📤', wastebasket: '🗑️',
    bar_chart: '📊', chart_with_upwards_trend: '📈', moneybag: '💰', dollar: '💵',
    hourglass_flowing_sand: '⏳', alarm_clock: '⏰', stopwatch: '⏱️',
    pencil2: '✏️', pen: '🖊️', scissors: '✂️', clipboard: '📋', file_folder: '📁', open_file_folder: '📂',
    construction: '🚧', information_source: 'ℹ️', grey_question: '❔', bangbang: '‼️', interrobang: '⁉️',
    heavy_plus_sign: '➕', heavy_minus_sign: '➖', check_mark: '✔️', ballot_box_with_check: '☑️',
    arrow_right: '➡️', arrow_left: '⬅️', arrow_up: '⬆️', arrow_down: '⬇️', arrows_counterclockwise: '🔄',
    top: '🔝', soon: '🔜', new: '🆕', free: '🆓', ok: '🆗', cool: '🆒',
    zero: '0️⃣', one: '1️⃣', two: '2️⃣', three: '3️⃣',
    smirk: '😏', neutral_face: '😐', flushed: '😳', scream: '😱', sleepy: '😪', yum: '😋',
    stuck_out_tongue: '😛', sweat_smile: '😅', rofl: '🤣', partying_face: '🥳', nerd_face: '🤓',
    exploding_head: '🤯', zany_face: '🤪', face_with_monocle: '🧐',
    handshake: '🤝', raised_hands: '🙌', point_right: '👉', point_left: '👈', point_up: '👆', point_down: '👇', v: '✌️',
    sparkle: '❇️', dizzy: '💫', iphone: '📱', desktop_computer: '🖥️', keyboard: '⌨️', floppy_disk: '💾',
    movie_camera: '🎥', microphone: '🎤', headphones: '🎧',
    house: '🏠', office: '🏢', school: '🏫', bank: '🏦', hospital: '🏥', taxi: '🚕', bus: '🚌', train: '🚆', ship: '🚢',
    shirt: '👕', ring: '💍',
};
const SHORTCODE_RE = /:([a-z0-9_+\-]+):/g;
// 找出一行文字里所有在表里的短码（返回名字、表情、在行内的位置）
export function findShortcodes(text) {
    const out = [];
    SHORTCODE_RE.lastIndex = 0;
    let m;
    while ((m = SHORTCODE_RE.exec(text)) !== null) {
        const emoji = EMOJI_MAP[m[1]];
        if (!emoji)
            continue;
        out.push({ name: m[1], emoji, index: m.index, length: m[0].length });
    }
    return out;
}
// ---- VitePress 容器（vitepress-containers.js 用）----
export const CONTAINER_OPEN_RE = /^\s*::: *(info|tip|warning|danger|details)(?:[ \t]+(.*))?$/i;
export const CONTAINER_CLOSE_RE = /^\s*::: *$/;
export const CONTAINER_DEFAULT_TITLES = {
    // 没写标题时默认标题是空串：种类由 CSS ::before 徽章显示（INFO/TIP/…），
    // 标题文字不再重复写一遍（之前是 'Info'，徽章一加就成 “INFO Info”）。
    // markdown.js 里有一份同样的表，改这边时那边一起改。
    info: '',
    tip: '',
    warning: '',
    danger: '',
    details: '',
};
// 开头行：:::info 标题文字（标题和 kind 在同一行，没写标题用默认标题）
export function matchContainerOpen(text) {
    const m = (text || '').match(CONTAINER_OPEN_RE);
    if (!m)
        return null;
    const kind = m[1].toLowerCase();
    const title = (m[2] || '').trim() || CONTAINER_DEFAULT_TITLES[kind] || '';
    return { kind, title };
}
// 收尾行：:::（前面可缩进）
export function isContainerClose(text) {
    return CONTAINER_CLOSE_RE.test(text || '');
}
// ---- 表上缝隙双击落点（milkdown-entry.js 用）----
// 点在表格上方的缝隙里时，按点击点离上一块、离表格的距离选落点：
// dUp 是点到上一块底边的距离，dDown 是点到表格顶边的距离。
// 离表格近 → 'insert'：在表前插一个空段落、光标进段落（不缀标题、不进表头）；
// 离上一块近 → 'prevEnd'：落上一块末尾。
// 平局算离表近：宁可插段落，也不要悄悄缀到标题末尾。
export function pickGapLanding(dUp, dDown) {
    return dDown <= dUp ? 'insert' : 'prevEnd';
}
//# sourceMappingURL=plugin-utils.js.map