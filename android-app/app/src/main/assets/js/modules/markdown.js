"use strict";
// Markdown 解析模块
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
        lines.forEach((line) => {
            if (line.startsWith('```')) {
                inCodeBlock = !inCodeBlock;
                return;
            }
            if (inCodeBlock)
                return;
            const match = line.match(/^(#{1,6})\s+(.+)$/);
            if (match) {
                const level = match[1].length;
                const text = match[2].trim();
                headings.push({
                    level,
                    text,
                    id: Utils.slugify(text),
                });
            }
        });
        return headings;
    }
    // 提取 YAML frontmatter
    extractFrontmatter(markdown) {
        const match = markdown.match(/^---\n([\s\S]*?)\n---/);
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
    // 移除 frontmatter
    removeFrontmatter(markdown) {
        return markdown.replace(/^---\n[\s\S]*?\n---\n?/, '');
    }
    // 统计字数
    countWords(markdown) {
        let text = markdown.replace(/```[\s\S]*?```/g, '');
        text = text.replace(/^#{1,6}\s+/gm, '');
        text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
        text = text.replace(/[*_~`]/g, '');
        const chineseChars = (text.match(/[一-龥]/g) || []).length;
        const englishWords = (text.match(/[a-zA-Z]+/g) || []).length;
        return chineseChars + englishWords;
    }
}
const markdownParser = new MarkdownParser();
//# sourceMappingURL=markdown.js.map