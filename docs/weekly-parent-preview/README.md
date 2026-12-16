# 周测家长审题试玩（12/20 第 5 次正式周测，非正式考试）

- 工单：`Sadkikyo0930/ai-growth-office#30`；授权指令：`7765163572`（`OWNER-WEEKLY-PREVIEW-20261216`）
- 唯一题库来源：已审核冻结候选 `47cc99b9090e34beaf7e0d089a9adb880d733448`（`v6/weekly-exam.js` 的 `WEEK4_QUESTIONS`，卷周 `2026-12-13`，考试日 `2026-12-20` 第 5 次正式周测），`data.js` 逐字摘取，未改题干/选项/解析/正确答案。
- 独立静态站点（4 个同源文件：`index.html` / `style.css` / `data.js` / `app.js`），无外链字体/CDN/统计/Service Worker/后端。
- 页面顶部与标题固定标识「家长审题 · 非正式考试」；直接进入第 1 题，不受星期日/日期闸门限制；可随时「重置重练」。
- 交互对齐候选 `weekly-exam.js`：`12月20日 · 第 5 次正式周测 · 第 n / 24 题 · 家长试做` 进度、科目标题、`🔊 听题`、按候选同公式（seed=20261213）排序的 3 个选项与逐项朗读（拼音认读题隐藏选项朗读）、答后判色 + 解析反馈 + 自动朗读、交卷后「本轮成绩：X / 24（Y分）」、四科分项、错题回顾（题干/你选/正确/解析）。
- 隔离边界：不连接真实云端/家庭身份/凭证/成绩/碎片/游戏闸门/计时；不读写 `localStorage`/`sessionStorage`/Cookie/Service Worker；无任何跨域请求；不合并正式 main、不发布正式 V6、不应用生产 SQL。
- 发布：通过既有 WorkBuddy 隔离静态分享（sites）发布为独立应用「周测家长审题试玩」，受控入口含 sharecode（不写入公开工单/仓库；完整链接随 WorkBuddy 运行结果直接送达老板）。
- 验证：`node docs/weekly-parent-preview/verify-preview.mjs <url> <out.json> [shotsDir]`，真实 Chromium 移动仿真（390×844、iPhone UA、触屏）对公网 HTTPS 入口 **24/24 ALL_OK**（证据 `evidence/WEEKLY-PARENT-PREVIEW-20261216/`）：
  - HTTPS 200；24 题逐题题干/选项顺序/朗读按钮/反馈/按钮文案与候选完全一致；1 错 23 对 → 23/24（96分），数学 5/6·83%，错题回顾逐字一致；重置回到第 1 题；
  - 仅 4 个同源 GET 请求，0 跨域/0 非 GET/0 生产/云/第三方请求；0 console 错误；0 localStorage/sessionStorage/Cookie/Service Worker；
  - 移动端无横向溢出，触控目标高度 ≥44px。
- 截图：`evidence/WEEKLY-PARENT-PREVIEW-20261216/preview-q1-mobile.png`、`preview-result-mobile.png`。
