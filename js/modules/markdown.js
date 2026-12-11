"use strict";
// Markdown 解析模块
// 标题清洗：把标题里的 Markdown 源码变成干净文字（目录用）。
// 与 editor/plugin-utils.js 里的 cleanHeadingText 同一套规则（plain <script>
// 不能 import，那边是 ES 模块；改规则时两边一起改，测试里同一批用例两边都跑）。
function cleanHeadingText(text) {
    let t = (text || '').trim();
    t = t.replace(/\s*\{#[^}]+\}\s*$/, '');
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');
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
    t = t.replace(/`([^`]+)`/g, '$1');
    t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
    t = t.replace(/__([^_]+)__/g, '$1');
    t = t.replace(/\*([^*]+)\*/g, '$1');
    t = t.replace(/~~([^~]+)~~/g, '$1');
    t = t.replace(/\s*·\s*$/, '');
    t = t.replace(/\s{2,}/g, ' ').trim();
    t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
    return t;
}
// VitePress 容器行解析（与 plugin-utils.js 里的 parseContainerLines 同一套规则）。
const CONTAINER_OPEN_RE = /^\s*::: *(info|tip|warning|danger|details)(?:[ \t]+(.*))?$/i;
const CONTAINER_CLOSE_RE = /^\s*::: *$/;
const CONTAINER_DEFAULT_TITLES = {
    // 没写标题时默认标题是空串：种类由 CSS ::before 徽章显示（INFO/TIP/…）。
    // plugin-utils.js 里有一份同样的表，改这边时那边一起改。
    info: '',
    tip: '',
    warning: '',
    danger: '',
    details: '',
};
function matchContainerOpenLine(text) {
    const m = (text || '').match(CONTAINER_OPEN_RE);
    if (!m)
        return null;
    const kind = m[1].toLowerCase();
    const title = (m[2] || '').trim() || CONTAINER_DEFAULT_TITLES[kind] || '';
    return { kind, title };
}
function parseContainerLines(lines) {
    if (!lines || lines.length < 2)
        return null;
    const open = matchContainerOpenLine(lines[0]);
    if (!open)
        return null;
    let end = lines.length - 1;
    while (end > 0 && (lines[end] || '').trim() === '')
        end--;
    if (!CONTAINER_CLOSE_RE.test(lines[end] || ''))
        return null;
    return { kind: open.kind, title: open.title, bodyLines: lines.slice(1, end), closeLineIndex: end };
}
class MarkdownParser {
    // 解析 Markdown 为 HTML
    parse(markdown) {
        try {
            if (typeof marked === 'undefined')
                throw new Error('marked 未加载');
            return marked.parse(markdown);
        }
        catch (e) {
            console.error('Markdown parse error:', e);
            if (typeof toast !== 'undefined')
                toast.error('Markdown 解析失败，已显示原文');
            const escaped = markdown.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
            return `<div class="render-fallback">渲染失败，显示原文：</div><pre class="render-raw">${escaped}</pre>`;
        }
    }
    // 提取标题
    extractHeadings(markdown) {
        const headings = [];
        const lines = markdown.split('\n');
        let inCodeBlock = false;
        const push = (level, text) => {
            // 标题里的链接、图片/徽章、{#id} 都去掉，目录里只留干净文字
            const clean = cleanHeadingText(text);
            if (!clean)
                return;
            headings.push({
                level,
                text: clean,
                id: Utils.slugify(clean),
            });
        };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.trim().startsWith('```')) {
                inCodeBlock = !inCodeBlock;
                continue;
            }
            if (inCodeBlock)
                continue;
            // 引用块里的标题，Milkdown 也会画成标题，目录要一起收
            const quoted = line.match(/^>\s*(#{1,6})\s+(.+)$/);
            if (quoted) {
                push(quoted[1].length, quoted[2]);
                continue;
            }
            const match = line.match(/^(#{1,6})\s+(.+)$/);
            if (match) {
                push(match[1].length, match[2]);
                continue;
            }
            // 下划线式标题：上一行是文字，下一行是 === 或 ---
            const next = lines[i + 1];
            if (next && line.trim() && !line.trim().startsWith('#') && !line.trim().startsWith('>')) {
                if (/^=+\s*$/.test(next.trim())) {
                    push(1, line);
                    i += 1;
                    continue;
                }
                if (/^-+\s*$/.test(next.trim()) && next.trim().length >= 3) {
                    push(2, line);
                    i += 1;
                    continue;
                }
            }
        }
        return headings;
    }
    // 提取 YAML frontmatter
    // 定界行允许行尾空格、Windows 换行（\r\n）；文件头允许 BOM
    extractFrontmatter(markdown) {
        const match = markdown.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
        if (!match)
            return null;
        // 优先用 js-yaml，失败再回退自制解析
        if (typeof jsyaml !== 'undefined') {
            try {
                const obj = jsyaml.load(match[1]);
                if (obj && typeof obj === 'object')
                    return obj;
            }
            catch (e) {
                console.warn('[Frontmatter] js-yaml 解析失败，回退:', e.message);
            }
        }
        try {
            const frontmatter = {};
            match[1].split('\n').forEach(line => {
                const idx = line.indexOf(':');
                if (idx <= 0)
                    return;
                const key = line.substring(0, idx).trim();
                let value = line.substring(idx + 1).trim();
                if ((value.startsWith('"') && value.endsWith('"')) ||
                    (value.startsWith("'") && value.endsWith("'"))) {
                    value = value.substring(1, value.length - 1);
                }
                frontmatter[key] = value;
            });
            return frontmatter;
        }
        catch (e) {
            console.error('Frontmatter parse error:', e);
            return null;
        }
    }
    // 移除 frontmatter（与 extractFrontmatter 同一套定界规则：BOM、\r\n、行尾空格）
    removeFrontmatter(markdown) {
        if (typeof markdown !== 'string')
            return markdown;
        return markdown.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
    }
    // 只读渲染（marked，大文件走这里，不走 Milkdown 插件）后的清理：
    // 标题末尾的 {#id} 去掉、:::info 等容器转成提示块。只动渲染出来的 DOM，
    // 不动原文，保存写回不受影响。renderContent / renderContentLarge 里调。
    postProcessRendered(container) {
        if (!container || !container.querySelectorAll)
            return;
        // 1. 标题锚点：去掉渲染后标题末尾的 {#...}
        container.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
            const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
            let last = null;
            let node;
            while ((node = walker.nextNode())) {
                if (node.nodeValue.trim())
                    last = node;
            }
            if (!last)
                return;
            const cleaned = last.nodeValue.replace(/\s*\{#[^}]+\}\s*$/, '');
            if (cleaned !== last.nodeValue)
                last.nodeValue = cleaned;
        });
        // 2. VitePress 容器转提示块
        this._transformContainers(container);
    }
    // 一个 <p> 按 <br> 切行（breaks:true 时换行就是 <br>；文本节点里还残留
    // \n 的先按 \n 切开）。每行：{ nodes, text }。
    _splitParagraphLines(p) {
        const texts = [];
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode()))
            texts.push(n);
        texts.forEach((t) => {
            let idx;
            while ((idx = t.nodeValue.indexOf('\n')) !== -1) {
                t = t.splitText(idx);
                t.nodeValue = t.nodeValue.slice(1);
            }
        });
        const lines = [];
        let cur = { nodes: [], text: '' };
        Array.from(p.childNodes).forEach((child) => {
            if (child.nodeName === 'BR') {
                lines.push(cur);
                cur = { nodes: [], text: '' };
                return;
            }
            cur.nodes.push(child);
            cur.text += child.textContent || '';
        });
        lines.push(cur);
        return lines;
    }
    _transformContainers(container) {
        // 单段落：一个 <p> 里就是整个容器（最常见，行间是 <br>）
        Array.from(container.querySelectorAll('p')).forEach((p) => {
            if (!p.isConnected)
                return;
            const lines = this._splitParagraphLines(p);
            const parsed = parseContainerLines(lines.map((l) => l.text));
            if (!parsed)
                return;
            const box = document.createElement('div');
            box.className = `md-container md-container-${parsed.kind} md-container-single`;
            const title = document.createElement('div');
            title.className = 'md-container-title';
            title.textContent = parsed.title;
            box.appendChild(title);
            const body = document.createElement('div');
            body.className = 'md-container-body';
            parsed.bodyLines.forEach((_, idx) => {
                if (idx > 0)
                    body.appendChild(document.createElement('br'));
                lines[idx + 1].nodes.forEach((node) => body.appendChild(node));
            });
            box.appendChild(body);
            p.replaceWith(box);
        });
        // 多段落：<p>:::info Title</p> … 正文段 … <p>:::</p>（段落之间有空行）
        const kids = Array.from(container.children);
        for (let i = 0; i < kids.length; i++) {
            const p = kids[i];
            if (!p.isConnected || p.tagName !== 'P')
                continue;
            const firstLines = this._splitParagraphLines(p);
            if (!firstLines.length)
                continue;
            const open = matchContainerOpenLine(firstLines[0].text);
            if (!open)
                continue;
            let closeIdx = -1;
            for (let j = i + 1; j < kids.length; j++) {
                const q = kids[j];
                if (!q.isConnected || q.tagName !== 'P')
                    break;
                const qLines = this._splitParagraphLines(q);
                if (!qLines.length)
                    break;
                if (matchContainerOpenLine(qLines[0].text))
                    break;
                if (qLines.length === 1 && CONTAINER_CLOSE_RE.test(qLines[0].text)) {
                    closeIdx = j;
                    break;
                }
            }
            if (closeIdx < 0)
                continue;
            const box = document.createElement('div');
            box.className = `md-container md-container-${open.kind}`;
            const title = document.createElement('div');
            title.className = 'md-container-title';
            title.textContent = open.title;
            box.appendChild(title);
            // 开头段里标题行之后的正文行也留下来
            if (firstLines.length > 1) {
                const head = document.createElement('div');
                head.className = 'md-container-body';
                firstLines.slice(1).forEach((line, idx) => {
                    if (idx > 0)
                        head.appendChild(document.createElement('br'));
                    line.nodes.forEach((node) => head.appendChild(node));
                });
                box.appendChild(head);
            }
            for (let j = i + 1; j < closeIdx; j++) {
                box.appendChild(kids[j]);
            }
            kids[closeIdx].remove();
            p.replaceWith(box);
        }
    }
    // 统计字数
    countWords(markdown) {
        let text = markdown.replace(/```[\s\S]*?```/g, '');
        text = text.replace(/^#{1,6}\s+/gm, '');
        text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
        text = text.replace(/[*_~`]/g, '');
        // 空段落在 md 里序列化成 <br />，里面的 br 会被下面 /[a-zA-Z]+/ 当成
        // 一个英文单词；只双击一下缝隙（插了空段落）字数就多 1。换行标签不算字。
        text = text.replace(/<br\s*\/?>/gi, '');
        const chineseChars = (text.match(/[一-龥]/g) || []).length;
        const englishWords = (text.match(/[a-zA-Z]+/g) || []).length;
        return chineseChars + englishWords;
    }
}
const markdownParser = new MarkdownParser();
//# sourceMappingURL=markdown.js.map