"use strict";
// 技能文件特化解析模块
class SkillParser {
    constructor() {
        this.currentSkill = null;
    }
    // 完整解析技能文件
    parse(markdown, file) {
        const frontmatter = markdownParser.extractFrontmatter(markdown);
        const content = markdownParser.removeFrontmatter(markdown);
        const headings = markdownParser.extractHeadings(content);
        this.currentSkill = {
            file,
            frontmatter,
            content,
            headings,
            workflows: this.extractWorkflows(content),
            codeBlocks: this.extractCodeBlocks(content),
            docType: this.detectType(frontmatter, file, content),
        };
        return this.currentSkill;
    }
    // 识别文档类型：skill / agent / hook / plain
    detectType(fm, file, content) {
        const path = (file?.path || '').toLowerCase();
        const fmKeys = fm ? Object.keys(fm) : [];
        // hook：frontmatter 里有 hooks 字段，或路径包含 hooks/
        if (path.includes('/hooks/') || fmKeys.includes('hook') || fmKeys.includes('hooks') || fmKeys.includes('hookEventMatcher')) {
            return 'hook';
        }
        // agent：路径含 agents/，或 frontmatter 里有 model/tools+description
        if (path.includes('/agents/') || (fmKeys.includes('model') && fmKeys.includes('description'))) {
            return 'agent';
        }
        // skill：有 name + description，且 description 暗示触发条件
        if (fm && fm.name && fm.description) {
            return 'skill';
        }
        return 'plain';
    }
    // 提取工作流程
    extractWorkflows(content) {
        const workflows = [];
        const olMatch = content.match(/((?:^\d+\.\s+.+$\n?)+)/gm);
        if (olMatch) {
            olMatch.forEach(block => {
                const steps = block.split('\n').filter(l => l.trim());
                if (steps.length >= 2) {
                    workflows.push({ type: 'ordered', steps: steps.map(s => s.replace(/^\d+\.\s*/, '')) });
                }
            });
        }
        const ulMatch = content.match(/((?:^[-*+]\s+.+$\n?)+)/gm);
        if (ulMatch) {
            ulMatch.forEach(block => {
                const steps = block.split('\n').filter(l => l.trim());
                if (steps.length >= 3) {
                    workflows.push({ type: 'unordered', steps: steps.map(s => s.replace(/^[-*+]\s*/, '')) });
                }
            });
        }
        return workflows;
    }
    // 提取代码块
    extractCodeBlocks(content) {
        const codeBlocks = [];
        const regex = /```(\w*)\n([\s\S]*?)\n```/g;
        let match;
        while ((match = regex.exec(content)) !== null) {
            codeBlocks.push({ language: match[1] || 'text', code: match[2] });
        }
        return codeBlocks;
    }
    // 渲染技能卡片 HTML
    renderSkillCard(skill) {
        const fm = skill.frontmatter || {};
        let html = '<div class="skill-card">';
        // skill 类型已在正文顶部的概览卡展示名称/描述，这里不再重复，避免信息冗余。
        if (skill.docType !== 'skill') {
            html += `
      <div class="skill-header">
        <h3>${Utils.escapeHtml(fm.name || '未命名技能')}</h3>
        ${fm.description ? `<p class="skill-description">${Utils.escapeHtml(String(fm.description))}</p>` : ''}
      </div>`;
        }
        html += `
      <div class="skill-meta">
        <div class="meta-section">
          <h4>文件信息</h4>
          <ul>
            <li>大小: ${Utils.formatFileSize(skill.file.size)}</li>
            <li>标题数: ${skill.headings.length}</li>
            <li>代码块: ${skill.codeBlocks.length}</li>
            <li>工作流: ${skill.workflows.length}</li>
          </ul>
        </div>
    `;
        const extra = Object.entries(fm).filter(([k]) => !['name', 'description'].includes(k));
        if (extra.length) {
            html += `<div class="meta-section"><h4>更多属性</h4><dl>`;
            extra.forEach(([k, v]) => {
                html += `<dt>${Utils.escapeHtml(k)}</dt><dd>${this._renderFmValue(v)}</dd>`;
            });
            html += `</dl></div>`;
        }
        if (skill.workflows.length) {
            html += `<div class="meta-section"><h4>工作流程</h4>`;
            skill.workflows.forEach((wf, i) => {
                html += `<div class="workflow" data-index="${i}">`;
                wf.steps.forEach((step, j) => {
                    html += `<div class="workflow-step"><span class="step-number">${j + 1}</span><span class="step-text">${Utils.escapeHtml(step)}</span></div>`;
                });
                html += `</div>`;
            });
            html += `</div>`;
        }
        html += `</div></div>`;
        return html;
    }
    _renderFmValue(v) {
        if (v == null)
            return '<em class="muted">—</em>';
        if (Array.isArray(v)) {
            if (!v.length)
                return '<em class="muted">[]</em>';
            return '<ul class="fm-list">' + v.map(x => `<li>${this._renderFmValue(x)}</li>`).join('') + '</ul>';
        }
        if (typeof v === 'object') {
            const entries = Object.entries(v);
            if (!entries.length)
                return '<em class="muted">{}</em>';
            return '<dl class="fm-dl">' + entries.map(([k, vv]) => `<dt>${Utils.escapeHtml(k)}</dt><dd>${this._renderFmValue(vv)}</dd>`).join('') + '</dl>';
        }
        if (typeof v === 'boolean')
            return `<code>${v}</code>`;
        if (typeof v === 'number')
            return `<code>${v}</code>`;
        return Utils.escapeHtml(String(v));
    }
}
const skillParser = new SkillParser();
//# sourceMappingURL=skill-parser.js.map