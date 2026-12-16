/* 家长审题试玩（非正式考试）— 12/20 第 5 次正式周测。
 * 题库逐字取自审核冻结候选 47cc99b9090e34beaf7e0d089a9adb880d733448
 * (v6/weekly-exam.js WEEK4_QUESTIONS)。
 * 渲染、选项排序、朗读、判题反馈、成绩与错题回顾口径对齐候选的 weekly-exam.js；
 * 仅去掉周日/身份/云端/存储逻辑：本页不发起任何网络请求、不读写正式数据、
 * 不使用 localStorage / Cookie / Service Worker，刷新即重置。
 */
(function () {
  'use strict';
  var PAPER = window.PREVIEW_PAPER;
  if (!PAPER) return;
  var SUBJECTS = PAPER.subjects;
  var WEEK4_QUESTIONS = PAPER.bank;
  var ids = PAPER.subjectOrder;
  var WEEK = PAPER.week;          // '2026-12-13'（12/20 对应卷周，与候选一致）
  var EXAM_DATE = PAPER.examDate; // '2026-12-20'
  var $ = function (id) { return document.getElementById(id); };

  /* ---- 与候选 weekly-exam.js 一致的头部/日期文案 ---- */
  function monthDayText(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    return m ? (Number(m[2]) + '月' + Number(m[3]) + '日') : (String(date || '') || '—');
  }
  function roundNoForExam(examDate) {
    var a = Date.parse('2026-11-22' + 'T12:00:00Z');
    var t = Date.parse(String(examDate) + 'T12:00:00Z');
    if (!isFinite(a) || !isFinite(t) || t < a) return null;
    return Math.round((t - a) / 604800000) + 1;
  }
  function examHeaderText(examDate) {
    var n = roundNoForExam(examDate), d = monthDayText(examDate);
    return n ? (d + ' · 第 ' + n + ' 次正式周测') : d;
  }

  /* ---- 与候选 build() 一致的 24 题顺序：每轮 cn,ma,en,sc 各 1 题 ---- */
  function build() {
    var picked = {};
    ids.forEach(function (id) {
      picked[id] = WEEK4_QUESTIONS[id].map(function (_, i) {
        return { id: id, idx: i, bank: 'week4' };
      });
    });
    var ordered = [];
    for (var r = 0; r < 6; r++) ids.forEach(function (id) { ordered.push(picked[id][r]); });
    return {
      week: WEEK,
      examDate: EXAM_DATE,
      questions: ordered,
      answers: {},
      finishedAt: null
    };
  }

  var current = null;

  function question(i) {
    var ref = current.questions[i];
    var row = WEEK4_QUESTIONS[ref.id][ref.idx];
    return { ref: ref, row: row };
  }
  function answeredCount() { return Object.keys(current.answers).length; }

  /* ---- 与候选 speakOption 相同的朗读实现（无外部依赖） ---- */
  function speakOption(message, id) {
    if (!('speechSynthesis' in window)) return;
    var synth = window.speechSynthesis;
    try { synth.cancel(); } catch (e) {}
    var input = String(message || '');
    var hasChinese = /[\u3400-\u9fff]/.test(input);
    var parts;
    if (!hasChinese) {
      parts = [{ text: input, lang: id === 'en' ? 'en-US' : 'zh-CN' }];
    } else {
      var english = /[A-Za-z]+(?:[ \t'-]+[A-Za-z]+)*/g;
      parts = [];
      var pos = 0, match;
      while ((match = english.exec(input)) !== null) {
        if (match.index > pos) parts.push({ text: input.slice(pos, match.index), lang: 'zh-CN' });
        parts.push({ text: match[0], lang: 'en-US' });
        pos = match.index + match[0].length;
      }
      if (pos < input.length) parts.push({ text: input.slice(pos), lang: 'zh-CN' });
    }
    parts.filter(function (p) { return p.text.trim(); }).forEach(function (p) {
      var u = new SpeechSynthesisUtterance(p.text);
      u.lang = p.lang;
      u.rate = p.lang === 'en-US' ? 0.75 : 0.82;
      synth.speak(u);
    });
  }
  function speakPrompt(message, id) { speakOption(message, id); }

  function render() {
    var n = answeredCount();
    if (n >= current.questions.length) { finish(); return; }
    var q = question(n), ref = q.ref, row = q.row;
    $('weeklyPlay').hidden = false;
    $('weeklyResult').hidden = true;
    $('weeklyProgress').textContent = examHeaderText(current.examDate) + ' · 第 ' + (n + 1) + ' / ' + current.questions.length + ' 题 · 家长试做';
    $('weeklyBar').style.width = Math.round(n / current.questions.length * 100) + '%';
    $('weeklySubject').textContent = SUBJECTS[ref.id] + ' · 知识挑战';
    $('weeklyQuestion').textContent = row[0];
    $('weeklyFeedback').textContent = '';
    $('weeklyNext').hidden = true;
    $('weeklyListen').style.display = 'inline-block';
    $('weeklyListen').onclick = function () { speakPrompt(row[0], ref.id); };

    /* 与候选完全相同的选项顺序算法（seed = 卷周数字 20261213） */
    var order = [0, 1, 2].sort(function (a, b) {
      return ((a + n * 7 + ref.idx * 3 + Number(current.week.replace(/-/g, ''))) % 3) -
             ((b + n * 7 + ref.idx * 3 + Number(current.week.replace(/-/g, ''))) % 3);
    });
    var box = $('weeklyOptions');
    box.innerHTML = '';
    order.forEach(function (choice) {
      var text = row[1][choice];
      var wrap = document.createElement('div');
      wrap.className = 'opt-row';
      var option = document.createElement('button');
      option.type = 'button';
      option.className = 'opt weekly-choice';
      option.dataset.choice = String(choice);
      option.textContent = text;
      option.onclick = function () { answerQuestion(n, choice); };
      wrap.appendChild(option);

      var voice = document.createElement('button');
      voice.type = 'button';
      voice.className = 'weekly-option-audio';
      voice.setAttribute('aria-label', '朗读选项：' + text);
      voice.title = '朗读这个选项（不会提交答案）';
      voice.textContent = '🔊';
      voice.onclick = function () { speakOption(text, ref.id); };
      /* 拼音认读测评要求独立辨音，选项不提供朗读提示（与候选一致）。 */
      var isPinyinRecognition = ref.id === 'cn' && /拼音|音节|声母|韵母|认读/.test(row[0]);
      if (!isPinyinRecognition) wrap.appendChild(voice);

      box.appendChild(wrap);
    });
    if (n > 0) {
      requestAnimationFrame(function () {
        try { $('weeklyPlay').scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'smooth' }); }
        catch (e) { $('weeklyPlay').scrollIntoView(); }
      });
    }
  }

  function answerQuestion(index, choice) {
    if (current.answers[index]) return;
    var q = question(index), ref = q.ref, row = q.row;
    var ok = choice === row[2];
    /* 字段与候选一致：展示用 chosen/answer/explanation（仅在客户端内存，不提交） */
    current.answers[index] = {
      subject: ref.id, selected: choice, correct: ok, question: row[0],
      chosen: row[1][choice], answer: row[1][row[2]], explanation: row[3]
    };
    var buttons = $('weeklyOptions').querySelectorAll('.weekly-choice');
    Array.prototype.forEach.call(buttons, function (b) {
      b.disabled = true;
      if (Number(b.dataset.choice) === row[2]) b.style.background = '#e2f7e9';
      else if (Number(b.dataset.choice) === choice && !ok) b.style.background = '#fff0e9';
    });
    $('weeklyFeedback').textContent = (ok ? '🌟 恭喜你回答正确！ ' : '💡 这道题再记住：') + row[3];
    speakOption(ok ? '恭喜你回答正确' : '哦哦，正确答案是：' + row[1][row[2]], ref.id);
    $('weeklyNext').hidden = false;
    $('weeklyNext').textContent = index + 1 === 24 ? '查看四科成绩' : '下一题 →';
    requestAnimationFrame(function () {
      try { $('weeklyNext').scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); }
      catch (e) { $('weeklyNext').scrollIntoView(); }
    });
  }

  function finish() {
    if (current.finishedAt) { renderResult(); return; }
    current.finishedAt = new Date().toISOString();
    renderResult();
  }

  function renderResult() {
    var exam = current;
    var ans = Object.values(exam.answers || {});
    var score = ans.filter(function (a) { return a.correct; }).length;
    $('weeklyPlay').hidden = true;
    var el = $('weeklyResult');
    el.hidden = false;
    el.replaceChildren();

    var h = document.createElement('h2');
    h.textContent = '🏆 ' + examHeaderText(exam.examDate) + ' · 家长试做结果（非正式考试）';
    el.appendChild(h);

    var p = document.createElement('p');
    p.style.cssText = 'font-size:23px;font-weight:900';
    p.textContent = '本轮成绩：' + score + ' / 24（' + Math.round(score / 24 * 100) + '分）';
    el.appendChild(p);

    var info = document.createElement('p');
    info.style.cssText = 'margin:0 0 10px;color:#5b7891;font-size:14px;line-height:1.6';
    info.textContent = '家长审题试玩 · 非正式考试 · 不计入云端成绩 · 交卷时间：' + new Date(exam.finishedAt).toLocaleString('zh-CN');
    el.appendChild(info);

    ids.forEach(function (id) {
      var a = ans.filter(function (x) { return x.subject === id; });
      var c = a.filter(function (x) { return x.correct; }).length;
      var line = document.createElement('p');
      line.textContent = SUBJECTS[id] + '：' + c + ' / 6 · ' + Math.round(c / 6 * 100) + '%';
      el.appendChild(line);
    });

    var wrong = ans.filter(function (x) { return !x.correct; });
    var sub = document.createElement('h3');
    sub.textContent = '错题回顾（' + wrong.length + '题）';
    el.appendChild(sub);
    if (!wrong.length) {
      var all = document.createElement('p');
      all.textContent = '全部答对！继续保持！';
      el.appendChild(all);
    }
    wrong.forEach(function (x, i) {
      var wp = document.createElement('p');
      wp.style.cssText = 'padding:12px;border-bottom:1px solid #d6eaf6;line-height:1.8';
      wp.textContent = (i + 1) + '. 【' + SUBJECTS[x.subject] + '】' + x.question + '  你选：' + x.chosen + '。正确：' + x.answer + '。' + x.explanation;
      el.appendChild(wp);
    });

    var again = document.createElement('button');
    again.type = 'button';
    again.className = 'primary';
    again.id = 'previewRetry';
    again.textContent = '🔄 重置并重新试玩（24题）';
    again.onclick = resetAll;
    el.appendChild(again);

    var note = document.createElement('p');
    note.style.cssText = 'margin:10px 0 0;color:#5b7891;font-size:13px;line-height:1.6';
    note.textContent = '重置后从第 1 题重新开始，不保留上次答案；本页不向任何服务器发送数据。';
    el.appendChild(note);
    try { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {}
  }

  function resetAll() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    current = build();
    render();
    try { $('weeklyExam').scrollIntoView({ block: 'start' }); } catch (e) {}
  }

  $('weeklyNext').onclick = function () { render(); };
  $('resetTop').onclick = resetAll;

  /* 直接进入，不受星期日/日期限制 */
  resetAll();
})();
