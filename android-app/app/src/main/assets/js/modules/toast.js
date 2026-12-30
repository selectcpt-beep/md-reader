"use strict";
// 轻量 Toast 通知（右下角栈式弹出）
const toast = (() => {
    let host = null;
    function ensure() {
        if (host)
            return host;
        host = document.createElement('div');
        host.className = 'toast-host';
        document.body.appendChild(host);
        return host;
    }
    function show(msg, kind = 'info', ms = 2400) {
        const node = document.createElement('div');
        node.className = `toast toast-${kind}`;
        node.textContent = msg;
        ensure().appendChild(node);
        let timer = setTimeout(close, ms);
        node.addEventListener('mouseenter', () => clearTimeout(timer));
        node.addEventListener('mouseleave', () => { timer = setTimeout(close, 1200); });
        node.addEventListener('click', close);
        function close() {
            node.classList.add('toast-leaving');
            setTimeout(() => node.remove(), 220);
        }
        return close;
    }
    return {
        info: (m, ms) => show(m, 'info', ms),
        success: (m, ms) => show(m, 'success', ms),
        warn: (m, ms) => show(m, 'warn', ms),
        error: (m, ms) => show(m, 'error', ms || 4000),
    };
})();
//# sourceMappingURL=toast.js.map