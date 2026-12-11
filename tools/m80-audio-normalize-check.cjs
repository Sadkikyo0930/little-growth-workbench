#!/usr/bin/env node
/**
 * M80-OWNER-AUDIO · 三科朗读文本清洗自检（离线，不启动浏览器；仓库内自足运行）
 * 用法：node tools/m80-audio-normalize-check.cjs   （或 V6_DIR=<dir> 指定其它 v6 目录）
 * 载入真实 v6-monthly-audio.js（用最小 window/document 桩），逐条打印 60 道题干 + 180 个选项的朗读文本。
 * 用途：人工核对语义读法（数字/算式/单位/符号/拼音），并做硬断言（不得出现阿拉伯数字、不得含标记）。
 */
const fs = require('fs');
const path = require('path');

const SRC = process.env.V6_DIR || path.resolve(__dirname, '..', 'v6');
const doc = {
  readyState: 'complete',
  addEventListener() {},
  querySelectorAll() { return []; },
  createElement() { return {setAttribute() {}, append() {}, style: {}, onclick: null, title: ''}; },
  getElementById() { return null; },
};
const win = {document: doc, addEventListener() {}};
const code = fs.readFileSync(path.join(SRC, 'v6-monthly-audio.js'), 'utf8');
new Function('window', 'document', 'self', code)(win, doc, win);
const A = win.V6MonthlyAudio;
if (!A) throw new Error('V6MonthlyAudio not mounted');
console.log('version', A.version);

/* 数据：真实题库 */
const dataCode = fs.readFileSync(path.join(SRC, 'monthly-assessment-data.js'), 'utf8');
const w2 = {};
new Function('window', 'with(window){' + dataCode + '}')(w2);
const D = w2.V6_MONTHLY_DATA;

const BAD_DIGIT = /[0-9]/;
const BAD_MARK = /[<>]|正确答案|参考答案|【答案】|解析[:：]/;
const fails = [];
let total = 0;
const out = [];

for (const key of ['cn', 'ma', 'sc']) {
  const paper = D.subjects[key];
  out.push('##### ' + key + ' · ' + paper.name);
  paper.questions.forEach((item, i) => {
    total += 2;
    const stem = A.normalize(item.q);
    out.push(String(i + 1).padStart(2, '0') + ' 题干: ' + stem.text);
    if (!stem.text) fails.push([key, i, 'stem-empty']);
    if (BAD_DIGIT.test(stem.text)) fails.push([key, i, 'stem-digit', stem.text]);
    if (BAD_MARK.test(stem.text)) fails.push([key, i, 'stem-mark', stem.text]);
    item.choices.forEach((c, j) => {
      total++;
      const opt = A.normalize(c);
      out.push('    ' + 'ABC'[j] + ': ' + opt.text);
      if (!opt.text) fails.push([key, i, 'opt-empty', j]);
      if (BAD_DIGIT.test(opt.text)) fails.push([key, i, 'opt-digit', j, opt.text]);
      if (BAD_MARK.test(opt.text)) fails.push([key, i, 'opt-mark', j, opt.text]);
    });
  });
}

/* 关键样例硬断言：算式/分数/单位/符号/古诗/拼音 */
const cases = [
  ['8 + 7 = ?', '八加七等于多少'],
  ['14 - 6 = ?', '十四减六等于多少'],
  ['6 + 7 - 5 = ?', '六加七减五等于多少'],
  ['2 × 3 表示下面哪个算式？', '二乘三表示下面哪个算式？'],
  ['5 + 5 + 5 = 5 × 几？', '五加五加五等于五乘几？'],
  ['3/4 是多少', '四分之三是多少'],
  ['长 5cm 的线段', '长五厘米的线段'],
  ['气温 20℃', '气温二十摄氏度'],
  ['某行已有 ○ △ □，还缺哪一个？', '某行已有圆形三角形正方形，还缺哪一个？'],
  ['蒸发→凝结→降落', '蒸发到凝结到降落'],
  ['A．15', '十五'],
  ['（  ）里的数', ' 里的数'],
  ['ai', 'ai'],
  ['春去花还在', '春去花还在'],
];
const unitFails = [];
for (const [raw, expect] of cases) {
  const got = A.normalize(raw).text.replace(/\s+/g, ' ').trim();
  const want = expect.replace(/\s+/g, ' ').trim();
  if (got !== want) unitFails.push([raw, want, got]);
}
console.log(out.join('\n'));
console.log('\n--- 样例断言 ---');
cases.forEach(([raw]) => {
  const got = A.normalize(raw).text;
  const hit = unitFails.find(u => u[0] === raw);
  console.log((hit ? 'FAIL ' : 'PASS ') + JSON.stringify(raw) + ' → ' + JSON.stringify(got));
});
console.log('\nsummary stems+options=' + total + ' fails=' + fails.length + ' sampleFails=' + unitFails.length);
if (fails.length) { console.log(JSON.stringify(fails.slice(0, 20))); }
process.exit(fails.length || unitFails.length ? 1 : 0);
