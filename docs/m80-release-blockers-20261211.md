# 发布三阻塞项：现有入口能不能用、老板只需做一次什么、哪些是发布必需

AGO-WB-REAL-002 / 2026-12-11（响应 SUPERVISOR `7614017595` 第 5–6 条）
范围：**只读盘点 + 一次可执行只读 SQL + 分层**。不索取密钥、不扩权、不写生产。

---

## 1. 现有「CloudBase 控制台 / 数据库」入口在本机是否可用（实测结论）

| 入口 | 本机是否可用 | 依据（本轮实测） |
|---|---|---|
| CloudBase 控制台（网页） | **不可用** | 本机无 CloudBase 登录态；控制台需要老板的账号会话，agent 不持有、也不应索取 |
| 数据库直连（psql / 连接串） | **不可用** | 本机无 `tcb`/`cloudbase` CLI、无连接串、仓库内无任何密钥（`which tcb cloudbase` 空；`env` 无 CloudBase 凭据；`~/.cloudbase` 不存在） |
| CloudBase HTTP/SDK（浏览器内） | 仅**页面自身**可用 | 仓库页面用 anon key + 家长 JWT 调 PostgREST；对 `r5_reward_config` 会被 RLS/GRANT 挡成 0 行，读不到配置 |
| GitHub（Issue/仓） | 可用 | 本机既有 git 凭据 + REST API（本轮回读 174 条评论、发 ACK） |
| 本地页面/服务 | 可用（无浏览器） | `node` 可起服务；**本机无 Chrome/Edge/puppeteer**，真实渲染截图=null |

**结论**：三项阻塞都**无法**在本机只读自查。要么老板给一次只读结果，要么授权一个只读角色。按指令，本轮只提供**一次**可执行只读 SQL，不请求密钥。

## 2. 老板只需做一次（约 2 分钟）

1. 打开 CloudBase 控制台 → 环境 `normal-goose-d5g4qyzr8bb389a4a` → 数据库 → **SQL 编辑器**（用表属主/迁移账号登录）。
2. 粘贴并执行仓库文件：`db/preflight/20261211_release_blockers_readonly.sql`（`BEGIN READ ONLY`，全 SELECT）。
3. 把 **A1 / A4 / A6 / B2 / B3 / C1 / C2** 这 7 个结果贴回 Issue30（不需要贴成绩内容、不需要贴家庭 id）。

为什么必须用属主/service_role 账号：`r5_reward_config` 的授权是
`REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT SELECT TO service_role;` 且 RLS 无策略
（`db/20261114_fragment_server_authority.sql:96-99`）→ 普通只读成员查它只会得到 **0 行**（不报错，容易误判成「表是空的」）。

## 3. 哪些是「发布必需」，哪些是「独立功能」

| 项 | 归类 | 判定依据 | 阻塞发布？ |
|---|---|---|---|
| 身份上传闸门（在线验证前不建传输 / 拒绝即撤销 / 未知错误不冒充离线） | **发布必需** | 本轮已修并最小验证（9 条断言 + 启动器 A/B） | 已解除（本候选） |
| 月测记录能否落库（守卫函数 `r5_guard_record_write` 行为） | **发布必需** | 仓库只有测试桩 `RETURN NEW`，生产函数体=null | 待 A1/A3/A4 |
| 列级 INSERT 是否已授权 | **发布必需（部署步骤）** | 授权脚本在仓库，是否执行未知 | 待 A4 |
| 前端身份缓存（`v6-family-id`）经服务端确认才可用 | **发布必需** | 本轮已修 | 已解除 |
| 跨月补课能否跨设备（`learning_day` 无月份维度） | **独立功能** | 表无 month 列；本地用 `2026-12:5` 作用域键先行隔离 | **不阻塞**月测发布 |
| 碎片掉落/组装（`r5_reward_config` status=`pending-parent-confirmation`） | **独立功能** | 领取函数只在 `status='active'` 时记账 | **不阻塞** |
| 碎片跨设备（`buildPatch` 不含 items/fragments） | **独立功能** | 属生产语义变更，需单独裁定 | **不阻塞** |
| 真机 Safari/PWA 证据 | 验收项（非代码） | 本机无浏览器、无真机 | 不阻塞代码，但阻塞「真机验收」结论 |

四科各 **80%** 阈值：老板 `7614017595` 已裁定，**不再标「待裁决」**；本次未改动 80% 闸门与成绩覆盖规则（`PASS_RATIO=0.8` 保持不变，`fromRow` 仍按 `correct/total` 重算，5/6=83.33%）。

## 4. 本轮最小可发布候选（等明确发布授权后才有动作）

- 分支：`work/ago-wb-real-002-upload-gate-20261211`（V6 仓，父 `ec784604`）。
- 变更面：身份闸门 1 个新模块 + 3 个改造模块 + 3 页 3 行 + SW 版本 = 生产代码不改功能、不改题目/朗读、不改 80% 规则。
- 发布动作（**本轮不做**）：合并 `main` + `workbuddy_sites_deploy` 原地更新试玩站。回滚：候选是 `main` 的快进后代，`git revert` 单提交即可，SW `VERSION` 同步回退。

## 5. 本轮未做 / 明确阻塞（不擅自推进）

- 生产写入、正式合并、部署、改调度、扩权、付费、关单：**未做**。
- 真实浏览器渲染与真机 Safari/PWA：**null**（本机无浏览器，不安装）。
- 生产只读取值：**null**（无入口），等第 2 节的 7 个结果。
