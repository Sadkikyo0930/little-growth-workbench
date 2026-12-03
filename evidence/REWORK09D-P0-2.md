# RESUME-09-D / P0-2 — 听音题防泄答案 + 语数科逐日覆盖 + 跨月独立存储恢复（隔离候选）

主管指令：SUPERVISOR REVIEW RESUME-09-D（评论 7380709025，2026-12-03T13:59:23Z）
基线：RESUME-09-C 候选 `8cde5bad4f76a93940cfbbb3e0ed0b90f498a5ab`（分支 work/ago-wb-real-002-resume09c-p0-2-20261203）。
本轮最小增量候选，**未合并 main、未部署、未写生产数据/存档/ledger、未扩权付费、未碰 Issue26**。

## D-1 听音题不得在题干泄露答案
- `v6/english-day-bank.js`：原 68 处题干泄露答案组合（51×「选出含有 /at/ 组合的例词」、17×「拼读块读作 /at/？」），
  全部改为中性表述（「听单词发音，选出你听到的例词」/「听组合发音，选出你听到的拼读块」）。
  `listen`/`audioKey` 听音字段保留，真实音频仍可播放；题目仍来自真实 17 课、6 题/日、答案位置不固定。
- `v6/makeup-assessment.html`：播放按钮原回显 `item.listen`（如 "cat"/"pat"/"组合音 /at/"）= 直接显示答案，
  改为中性文案「🔊 播放本题音频（听后作答）」；页面如实标注「题干不含答案」。
- 证据：R9D-V1 遍历 17×6=102 题断言题干无组合泄露、按钮不回显答案，且听音字段仍在。

## D-2 逐日列出语数科真实课程覆盖及缺题清单，补齐并接入隔离首页
- `v6/real-course-coverage.js`：由真实 `november-subject-schedule.js` + `monthly-assessment-data.js` +
  `chinese-daily-questions.js` 程序化生成 43 条逐日覆盖（day/subject/lesson/status/count/source）。
  原始缺口：语文 10 日（14/16/18/20/21/23/25/27/28/30），数学/科学 0 缺口。
- `v6/cn-daily-supplement.js`：10 个缺口日共 65 题，逐题来自真实 `v6/chinese-daily-questions.js` additions
  （每题带 evidence，source 标注 `#day-N`），选项按 day+lesson 确定性洗牌、答案位置不固定；不写月测 key。
- `v6/monthly-assessment-hub.html`：新增「逐日真实课程覆盖（语/数/科）」区块，加载 coverage manifest，
  展示各科覆盖/补齐/剩余缺口数；`v6/makeup-assessment.html` 加载 supplement，语文缺口日按 day 精确筛选真实题，
  无题仍拒绝，不拿整月卷替代。
- 证据：R9D-V2 断言 43 条覆盖、10 条补齐、0 剩余缺口，且补齐题逐条可在真实源中检索到原文。

## D-3 跨月补课与月测独立存储及恢复；闸门规则保持
- R9D-V3：首次低分 `recordMakeupAttempt` 实际落库 `pass:false`，高分 `pass:true`（5/6=80%）；
  独立 key `v6-makeup-attempt-v1:*`，`classifySyncRecords(...,'monthly')` 拒收补课记录（不混入月测载荷）。
- R9D-V4：真实 `createCloudSim` push 补课+月测两条记录 → 换设备 `restoreToStorage` →
  补课记录回到 `v6-makeup-attempt-v1:*`，月测成绩回到月测 key，互不串档。
- R9D-V5：80% 日闸门不变（4/6 拒绝回写、5/6 回写、重复提交幂等保留最佳成绩审计）。
- R9D-V6：跨月补完四科后 `assessmentDayLocked` 在非月末日仍 `UNLOCKED`；周日周测独立开放、
  不受课程完成度影响；core 中 `PASS_RATIO=0.8` 与月测独立阈值 `undefined`（待老板裁决）未改。

## 实测结果（Node v22.22.2）
- `tests/monthly-assessment-rework09d.test.mjs`：**6/6 PASS**。
- 基线回归：`tests/monthly-assessment-rework09.test.mjs` **11/11 PASS**。
- 真实浏览器 DOM 点击流 / 真机 PWA：**null**（本机无浏览器自动化与真机，未安装软件、未扩权）。

## 无法获取（如实 null）
- 月测独立阈值：待老板裁决（未擅改，core 保持 undefined）。
- 浏览器端到端截图/录屏、真机性能：null。
