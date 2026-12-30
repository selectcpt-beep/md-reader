// 安卓朗读控制条：系统 TTS（离线）+ 云希 Edge TTS（在线）。
// 只在存在 MdBridge.ttsStart 时启用（桌面版没有，自动跳过）。
// 队列播放由原生 TtsManager 驱动，这里只负责界面、切块、高亮与事件回调。
(function () {
  if (typeof window.MdBridge === 'undefined' || typeof window.MdBridge.ttsStart !== 'function') return;

  var RATES = [0.75, 1.0, 1.25, 1.5, 2.0];
  var RATE_IDX = 1;
  var MAX_CHUNK = 150;

  var st = {
    engine: 'edge',
    rate: 1.0,
    playing: false,
    paused: false,
    blocks: [],
    chunks: [],
    offset: 0,
    index: -1,
  };

  var bar, btnToggle, selEngine, btnDown, btnUp, lblRate, lblState;

  function toastWarn(msg) {
    try {
      toast.warn(msg);
    } catch (e) {
      console.warn('[TTS]', msg);
    }
  }

  function toastErr(msg) {
    try {
      toast.error(msg);
    } catch (e) {
      console.warn('[TTS]', msg);
    }
  }

  function edgeReady() {
    try {
      return !!window.MdBridge.ttsEdgeAvailable();
    } catch (e) {
      return false;
    }
  }

  function injectCss() {
    var css = [
      '.tts-bar { display: flex; align-items: center; gap: 6px; padding: 6px 10px;',
      '  background: var(--bg-secondary); border-top: 1px solid var(--border-color);',
      '  color: var(--text-primary); font-size: 13px; }',
      'body:not(.has-file) .tts-bar { display: none; }',
      '.tts-bar button { background: var(--bg-tertiary); color: var(--text-primary);',
      '  border: 1px solid var(--border-color); border-radius: 6px; padding: 4px 8px; font-size: 13px; }',
      '#tts-toggle { min-width: 70px; }',
      '#tts-engine { background: var(--bg-tertiary); color: var(--text-primary);',
      '  border: 1px solid var(--border-color); border-radius: 6px; padding: 4px 2px; font-size: 12px; }',
      '#tts-state { flex: 1; text-align: right; color: var(--text-secondary); font-size: 11px;',
      '  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.tts-active { background: var(--bg-tertiary); border-radius: 4px; }',
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'tts-style';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function buildBar() {
    bar = document.createElement('div');
    bar.id = 'tts-bar';
    bar.className = 'tts-bar';

    btnToggle = document.createElement('button');
    btnToggle.id = 'tts-toggle';
    btnToggle.textContent = '▶ 朗读';

    selEngine = document.createElement('select');
    selEngine.id = 'tts-engine';
    var o1 = document.createElement('option');
    o1.value = 'edge';
    o1.textContent = '云希·在线';
    var o2 = document.createElement('option');
    o2.value = 'system';
    o2.textContent = '系统·离线';
    selEngine.appendChild(o1);
    selEngine.appendChild(o2);
    if (edgeReady()) {
      selEngine.value = 'edge';
      st.engine = 'edge';
    } else {
      o1.disabled = true;
      o1.textContent = '云希·未配置';
      selEngine.value = 'system';
      st.engine = 'system';
    }

    btnDown = document.createElement('button');
    btnDown.id = 'tts-rate-down';
    btnDown.textContent = '−';
    lblRate = document.createElement('span');
    lblRate.id = 'tts-rate';
    btnUp = document.createElement('button');
    btnUp.id = 'tts-rate-up';
    btnUp.textContent = '＋';
    lblState = document.createElement('span');
    lblState.id = 'tts-state';

    bar.appendChild(btnToggle);
    bar.appendChild(selEngine);
    bar.appendChild(btnDown);
    bar.appendChild(lblRate);
    bar.appendChild(btnUp);
    bar.appendChild(lblState);

    var footer = document.querySelector('.status-bar');
    if (footer && footer.parentNode) footer.parentNode.insertBefore(bar, footer);
    else document.body.appendChild(bar);

    btnToggle.addEventListener('click', onToggle);
    selEngine.addEventListener('change', function () {
      if (st.playing) stopPlayback();
      st.engine = selEngine.value;
    });
    btnDown.addEventListener('click', function () {
      changeRate(-1);
    });
    btnUp.addEventListener('click', function () {
      changeRate(1);
    });
  }

  function readBlocks() {
    var body = document.querySelector('#content-source .markdown-body');
    if (!body) return [];
    var nodes = body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li');
    var blocks = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.closest('pre')) continue;
      if (el.tagName !== 'LI' && el.closest('li')) continue;
      var text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      blocks.push({ el: el, text: text, tag: el.tagName });
    }
    return blocks;
  }

  function splitText(text) {
    var parts = text.split(/(?<=[。！？!?；;])\s*/);
    var out = [];
    var cur = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if ((cur + p).length <= MAX_CHUNK) {
        cur += p;
        continue;
      }
      if (cur) {
        out.push(cur);
        cur = '';
      }
      while (p.length > MAX_CHUNK) {
        out.push(p.slice(0, MAX_CHUNK));
        p = p.slice(MAX_CHUNK);
      }
      cur = p;
    }
    if (cur) out.push(cur);
    return out;
  }

  function buildChunks(blocks) {
    var chunks = [];
    for (var i = 0; i < blocks.length; i++) {
      var parts = splitText(blocks[i].text);
      for (var j = 0; j < parts.length; j++) {
        chunks.push({ text: parts[j], el: blocks[i].el });
      }
    }
    return chunks;
  }

  // 朗读起点：从当前屏幕最上方那块可见内容起读
  // 不依赖 .toolbar 位置（窗口整体滚动时 toolbar 会滚出视口，拿它的 bottom 当基准会偏到前面去）
  function findStartIndex(blocks, chunks) {
    function firstChunkOf(el) {
      for (var k = 0; k < chunks.length; k++) {
        if (chunks[k].el === el) return k;
      }
      return -1;
    }
    var pane = document.getElementById('reader-source');
    var top = 0;
    if (pane) {
      var pr = pane.getBoundingClientRect();
      top = Math.max(pr.top, 0);
    }
    var vh = window.innerHeight || 600;
    // 1) 取阅读区顶部往下一点的位置，看那儿是什么元素，再往上找到所属段落
    var probeY = Math.min(top + 24, Math.max(8, vh - 40));
    var probeX = Math.round((window.innerWidth || 400) / 2);
    var hit = document.elementFromPoint ? document.elementFromPoint(probeX, probeY) : null;
    var el = hit;
    while (el && el !== document.body) {
      var k = firstChunkOf(el);
      if (k >= 0) return k;
      el = el.parentElement;
    }
    // 2) 兜底：视口顶部第一块可见内容
    var limit = top + 6;
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].el.getBoundingClientRect();
      if (r.bottom > limit) {
        var kk = firstChunkOf(blocks[i].el);
        if (kk >= 0) return kk;
      }
    }
    return 0;
  }

  function setUi() {
    if (!btnToggle) return;
    if (st.playing && st.paused) {
      btnToggle.textContent = '▶ 继续';
      lblState.textContent = '已暂停';
    } else if (st.playing) {
      btnToggle.textContent = '⏸ 暂停';
    } else {
      btnToggle.textContent = '▶ 朗读';
      lblState.textContent = '';
    }
    lblRate.textContent = st.rate.toFixed(2).replace(/0$/, '') + '×';
  }

  function clearActive() {
    var els = document.querySelectorAll('.tts-active');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('tts-active');
  }

  function highlight(i) {
    clearActive();
    var c = st.chunks[st.offset + i];
    if (!c) return;
    try {
      c.el.classList.add('tts-active');
    } catch (e) {
    }
    var r = c.el.getBoundingClientRect();
    if (r.top < 70 || r.bottom > window.innerHeight - 120) {
      try {
        c.el.scrollIntoView({ block: 'center' });
      } catch (e) {
      }
    }
    lblState.textContent = i + 1 + '/' + (st.chunks.length - st.offset);
  }

  function onToggle() {
    if (!st.playing) {
      startPlayback();
    } else if (st.paused) {
      try {
        window.MdBridge.ttsResume();
      } catch (e) {
      }
    } else {
      try {
        window.MdBridge.ttsPause();
      } catch (e) {
      }
    }
  }

  function startPlayback() {
    var blocks = readBlocks();
    if (!blocks.length) {
      toastWarn('没有可朗读的内容');
      return;
    }
    var chunks = buildChunks(blocks);
    if (!chunks.length) {
      toastWarn('没有可朗读的内容');
      return;
    }
    var start = findStartIndex(blocks, chunks);
    st.blocks = blocks;
    st.chunks = chunks;
    st.offset = start;
    st.index = -1;
    st.playing = true;
    st.paused = false;
    var texts = [];
    for (var i = start; i < chunks.length; i++) texts.push(chunks[i].text);
    // 调试/测试用：起点偏移（CI 冒烟断言「从当前位置起读」）
    try {
      window.__ttsDebug = { offset: start, total: chunks.length, first: texts[0] || '' };
    } catch (e) {}
    try {
      window.MdBridge.ttsSetRate(st.rate);
      window.MdBridge.ttsStart(st.engine, st.rate, JSON.stringify(texts));
    } catch (e) {
      st.playing = false;
      toastErr('朗读启动失败');
    }
    setUi();
  }

  function stopPlayback() {
    try {
      window.MdBridge.ttsStop();
    } catch (e) {
    }
    resetIdle();
  }

  function resetIdle() {
    st.playing = false;
    st.paused = false;
    clearActive();
    setUi();
  }

  function changeRate(dir) {
    RATE_IDX = Math.max(0, Math.min(RATES.length - 1, RATE_IDX + dir));
    st.rate = RATES[RATE_IDX];
    try {
      window.MdBridge.ttsSetRate(st.rate);
    } catch (e) {
    }
    setUi();
  }

  window.__ttsEvent = function (ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'chunk') {
      st.index = ev.index;
      highlight(ev.index);
    } else if (ev.type === 'paused') {
      st.paused = true;
      setUi();
    } else if (ev.type === 'resumed') {
      st.paused = false;
      setUi();
    } else if (ev.type === 'done' || ev.type === 'stopped') {
      resetIdle();
    } else if (ev.type === 'error') {
      resetIdle();
      toastErr(ev.message || '朗读失败');
    }
  };

  function watchContent() {
    var source = document.getElementById('content-source');
    if (!source || typeof MutationObserver === 'undefined') return;
    var mo = new MutationObserver(function () {
      // 换文件/重新渲染时停掉朗读（高亮只改 class 属性，不触发 childList）
      if (st.playing) stopPlayback();
    });
    mo.observe(source, { childList: true, subtree: true });
  }

  function init() {
    injectCss();
    buildBar();
    setUi();
    watchContent();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
