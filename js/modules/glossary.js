"use strict";
// 轻量术语提示模块 - 纯 hover 展示中文翻译
class Glossary {
    constructor() {
        this.terms = [];
        this.loaded = false;
    }
    // 加载术语库
    async load() {
        try {
            let text;
            if (typeof window.api !== 'undefined') {
                text = await window.api.fs.readAppAsset('data/tech-terms.json');
            }
            else {
                const res = await fetch('data/tech-terms.json');
                if (!res.ok)
                    throw new Error('HTTP ' + res.status);
                text = await res.text();
            }
            const data = JSON.parse(text);
            // 按长度降序，长词优先匹配
            this.terms = Object.entries(data)
                .filter(([k]) => !k.startsWith('_'))
                .map(([source, target]) => ({ source, target }))
                .sort((a, b) => b.source.length - a.source.length);
            this.loaded = true;
            console.log(`[Glossary] 加载 ${this.terms.length} 个术语`);
        }
        catch (e) {
            console.warn('[Glossary] 加载失败:', e);
        }
    }
    // 在 HTML 中高亮术语（只处理可见文本，不侵入代码块）
    highlightHTML(html, excludeSelector) {
        if (!this.loaded || !this.terms.length)
            return html;
        // 用临时容器解析 HTML，只处理文本节点
        const temp = document.createElement('div');
        temp.innerHTML = html;
        const container = excludeSelector ? temp.querySelector(excludeSelector) : temp;
        this._walkTextNodes(container || temp);
        return temp.innerHTML;
    }
    // 递归遍历文本节点
    _walkTextNodes(node) {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent;
            const replaced = this._replaceTerms(text);
            if (replaced !== text) {
                const span = document.createElement('span');
                span.innerHTML = replaced;
                node.parentNode.replaceChild(span, node);
            }
            return;
        }
        // 跳过代码块和已有标注
        if (node.nodeType === Node.ELEMENT_NODE) {
            const tag = node.tagName?.toLowerCase();
            if (tag === 'code' || tag === 'pre' || node.classList?.contains('glossary-term')) {
                return;
            }
        }
        // 递归子节点
        let child = node.firstChild;
        while (child) {
            const next = child.nextSibling;
            this._walkTextNodes(child);
            child = next;
        }
    }
    // 替换文本中的术语
    // 注意：_walkTextNodes 已经确保不会处理 <code> 内的文本
    _replaceTerms(text) {
        let result = text;
        const seen = new Set();
        for (const term of this.terms) {
            // 术语已含在更大匹配中则跳过
            if ([...seen].some(s => s.includes(term.source)))
                continue;
            const escaped = term.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`(?<!<[^>]*)\\b${escaped}\\b(?!;?)`, 'g');
            if (regex.test(result)) {
                result = result.replace(regex, (match) => {
                    seen.add(match);
                    return `<span class="glossary-term" title="${Utils.escapeHtml(term.target)}">${match}</span>`;
                });
            }
        }
        return result;
    }
}
const glossary = new Glossary();
//# sourceMappingURL=glossary.js.map