/* V6 三科月测朗读（语文/数学/科学 · 题干 + 每个选项 · 普通话）
 *
 * 范围（老板 7606070744 明确授权的唯一增量）：
 *   - 只朗读，不改题库、答案、评分、80% 阈值、补测与成绩覆盖、上传与闸门。
 *   - 复用 V6 已验证的 window.V6Voice（speechSynthesis）机制，不自建第二套 TTS。
 *   - 题干按钮可播放/重播；每个选项各有独立按钮，点扬声器**不等于选答案**、不触发交卷。
 *   - 播放任一项前先停止上一项，避免重叠；切换题目/离开页面/交卷时停止。
 *
 * 朗读文本清洗（normalize）：
 *   - 去掉 HTML 标签、选项字母前缀、空括号、下划线、答案/解析标记 —— 不读标记、不泄露答案。
 *   - 数学语义化：数字转中文读法、＋加 −减 ×乘 ÷除以 =等于、?→多少、分数 a/b→「b分之a」、
 *     常见单位（cm/mm/km/kg/mL/℃ 等）转中文。
 *   - 语文/科学符号语义化：○△□☆→圆形/三角形/正方形/五角星；→ 读「到」。
 *   - 纯拼音选项（ai/ao/eng/ong）保持原样，由中文语音读作韵母，不译成英文单词。
 */
(function () {
  'use strict';
  if (window.V6MonthlyAudio) return;

  var VERSION = 'v6-monthly-audio-20261211-1';
  var CN_DIGIT = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  var UNITS = ['', '十', '百', '千'];

  /** 整数转中文读法（0–9999 标准读法，超出范围退化为逐位读，绝不返回阿拉伯数字）。 */
  function numToCn(num) {
    var n = Math.trunc(Math.abs(Number(num)));
    if (!isFinite(n)) return String(num);
    if (n === 0) return '零';
    if (n > 9999) {
      return String(n).split('').map(function (d) { return CN_DIGIT[Number(d)] || d; }).join('');
    }
    var digits = String(n).split('').map(Number);
    var out = '';
    var pendingZero = false;
    for (var i = 0; i < digits.length; i++) {
      var d = digits[i];
      var pos = digits.length - 1 - i;
      if (d === 0) { pendingZero = true; continue; }
      if (pendingZero && out) out += '零';
      pendingZero = false;
      out += CN_DIGIT[d] + UNITS[pos];
    }
    return out.replace(/^一十/, '十');
  }

  var UNIT_WORDS = [
    ['km', '千米'], ['kg', '千克'], ['cm', '厘米'], ['mm', '毫米'],
    ['mL', '毫升'], ['ml', '毫升'], ['℃', '摄氏度'], ['°C', '摄氏度'], ['°', '度']
  ];

  /** 把题面/选项文本转成「适合儿童听、不含标记、不泄露答案」的朗读文本。 */
  function normalize(raw, opts) {
    opts = opts || {};
    var t = String(raw == null ? '' : raw);

    // 1) 去掉 HTML 标签与实体（不读标记）
    t = t.replace(/<[^>]*>/g, ' ');
    t = t.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '和').replace(/&lt;/gi, '小于').replace(/&gt;/gi, '大于');

    // 2) 去掉选项字母前缀 / 空括号 / 下划线 / 答案·解析标记
    t = t.replace(/^\s*[A-DＡ-Ｄa-d][．.、)）:：]\s*/, '');
    t = t.replace(/[（(]\s*[）)]/g, ' ');
    t = t.replace(/[_＿]{2,}/g, ' ');
    t = t.replace(/(正确答案|参考答案|标准答案|答案|解析|【答案】|【解析】)\s*[:：]?/g, ' ');
    // 行内「（　）」全角空格占位
    t = t.replace(/[（(][\s\u3000]+[）)]/g, ' ');

    // 3) 语文/科学符号语义化
    t = t.replace(/[○〇◯]/g, '圆形').replace(/△/g, '三角形').replace(/□/g, '正方形').replace(/[☆★]/g, '五角星');
    t = t.replace(/→|->|⇒|➡/g, '到');

    // 4) 分数 a/b →「b分之a」（必须在除号规则之前）
    t = t.replace(/(\d+)\s*\/\s*(\d+)/g, function (m, a, b) {
      return numToCn(b) + '分之' + numToCn(a);
    });

    // 5) 数学运算符（保留数字，用先行断言支持链式算式）
    t = t.replace(/(\d)\s*[×✕✖]\s*(?=\d)/g, '$1 乘 ');
    t = t.replace(/(\d)\s*[÷]\s*(?=\d)/g, '$1 除以 ');
    t = t.replace(/(\d)\s*[+＋]\s*(?=\d)/g, '$1 加 ');
    t = t.replace(/(\d)\s*[-−–]\s*(?=\d)/g, '$1 减 ');
    t = t.replace(/(\d)\s*[=＝]\s*/g, '$1 等于 ');
    // 无数字上下文的符号（如「几 × 几」）
    t = t.replace(/[×✕✖]/g, ' 乘 ').replace(/[÷]/g, ' 除以 ');
    t = t.replace(/[=＝]/g, ' 等于 ');

    // 6) 单位（数字后的 ASCII/符号单位）
    for (var i = 0; i < UNIT_WORDS.length; i++) {
      var u = UNIT_WORDS[i][0];
      var w = UNIT_WORDS[i][1];
      var esc = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      t = t.replace(new RegExp('(\\d)\\s*' + esc, 'g'), '$1 ' + w);
    }

    // 7) 阿拉伯数字 → 中文读法（整段统一替换，保证「14」读「十四」而不是「一四」）
    t = t.replace(/\d+/g, function (m) { return numToCn(m); });

    // 7b) 拼音声调符号转基础字母：「来 lái」读作「来 lai」，避免中文语音把 lái 逐字母念。
    //     只映射拼音元音，不动 ü（ü 是真实韵母，逐字替换会读错）。
    t = t.replace(/[āáǎà]/g, 'a').replace(/[ēéěè]/g, 'e').replace(/[īíǐì]/g, 'i')
         .replace(/[ōóǒò]/g, 'o').replace(/[ūúǔù]/g, 'u')
         .replace(/[ǖǘǚǜ]/g, 'ü');

    // 8) 数学提问的 ? 读「多少」；其它问号保留（语气由语音处理）
    t = t.replace(/(等于|加|减|乘|除以)\s*[?？]/g, '$1多少');

    // 9) 空白清理：中文之间不留空格；标点前后不留空格
    t = t.replace(/\s+/g, ' ');
    t = t.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1');
    t = t.replace(/\s+([，。、；：？！）】》])/g, '$1');
    t = t.replace(/([（【《])\s+/g, '$1');
    t = t.trim();

    return { text: t, lang: opts.lang || 'zh-CN' };
  }

  var activeBtn = null;
  var lastSpoken = null;

  function setBtnState(btn, on) {
    if (!btn) return;
    if (on) {
      btn.setAttribute('data-speaking', '1');
      btn.setAttribute('aria-pressed', 'true');
      btn.textContent = '⏹';
    } else {
      btn.removeAttribute('data-speaking');
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = '🔊';
    }
  }

  function stop() {
    if (activeBtn) { setBtnState(activeBtn, false); activeBtn = null; }
    try {
      if (window.V6Voice && typeof window.V6Voice.stop === 'function') window.V6Voice.stop();
      else if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) { /* 停止失败不影响页面 */ }
  }

  function speakText(text, btn, label) {
    var norm = normalize(text);
    if (!norm.text) return false;
    var V = window.V6Voice;
    if (!V || typeof V.tts !== 'function') {
      // 不静默失败：明确告知，不假装已朗读
      if (btn) { btn.title = '本设备没有可用的语音朗读能力'; btn.setAttribute('data-voice-unavailable', '1'); }
      return false;
    }
    // 同一按钮再点 = 停止（可随时打断，避免重叠）
    if (activeBtn === btn) { stop(); return true; }
    stop();
    activeBtn = btn;
    setBtnState(btn, true);
    lastSpoken = { text: norm.text, lang: norm.lang, label: label || null, at: Date.now() };
    var p = V.tts(norm.text, norm.lang, { rate: 0.8 });
    if (p && typeof p.then === 'function') {
      var done = function () { if (activeBtn === btn) { setBtnState(btn, false); activeBtn = null; } };
      p.then(done, done);
    }
    return true;
  }

  var seq = 0;

  /** 题干朗读按钮（▶/🔊 可播放、可重播）。 */
  function stemButton(opts) {
    opts = opts || {};
    seq++;
    var b = document.createElement('button');
    b.type = 'button';                       // 绝不当 form submit
    b.className = 'spk spk-stem';
    b.setAttribute('data-v6-audio', 'stem');
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', '朗读第' + (opts.index || seq) + '题题干');
    b.title = '朗读题干（再点一次停止）';
    b.textContent = '🔊';
    b.onclick = function (ev) {
      // 阻止冒泡：不触发外层卡片的任何选择/提交逻辑
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      speakText(opts.text, b, 'stem');
    };
    return b;
  }

  /** 选项朗读按钮（每项独立，点击不改变选择、不交卷）。 */
  function optionButton(opts) {
    opts = opts || {};
    var label = String(opts.label || '');
    var b = document.createElement('button');
    b.type = 'button';                       // 关键：不触发所在表单/卡片的选择与提交
    b.className = 'spk spk-option';
    b.setAttribute('data-v6-audio', 'option');
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', '朗读第' + (opts.index || 1) + '题选项' + (label ? ' ' + label : ''));
    b.title = '朗读这个选项（不选答案）';
    b.textContent = '🔊';
    b.onclick = function (ev) {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      speakText(opts.text, b, 'option' + (label ? ':' + label : ''));
    };
    return b;
  }

  /** 交卷/离开页面时统一停止，避免交卷后仍在念题。 */
  function installStopHooks() {
    try {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') stop();
      });
      window.addEventListener('pagehide', stop);
    } catch (e) { /* 老浏览器忽略 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installStopHooks, { once: true });
  else installStopHooks();

  window.V6MonthlyAudio = {
    version: VERSION,
    normalize: normalize,
    numToCn: numToCn,
    stemButton: stemButton,
    optionButton: optionButton,
    stop: stop,
    state: function () {
      return {
        version: VERSION,
        active: activeBtn ? (activeBtn.getAttribute('data-v6-audio') || 'button') : null,
        stems: document.querySelectorAll('[data-v6-audio="stem"]').length,
        options: document.querySelectorAll('[data-v6-audio="option"]').length,
        last: lastSpoken
      };
    }
  };
})();
