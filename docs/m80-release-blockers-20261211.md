# 发布三阻塞项：现有入口能不能用、老板只需做一次什么、哪些是发布必需

AGO-WB-REAL-002 / 2026-12-11（响应 SUPERVISOR `7614017595` 第 5–6 条）
范围：**只读盘点 + 一次可执行只读 SQL + 分层**。不索取密钥、不扩权、不写生产。

---

## 1. 现有「CloudBase 控制台 / 数据库」入口在本机是否可用（实测结论）

| 入口 | 本机是否可用 | 依据（本轮实测） |
|---|---|---|
| **CloudBase MCP（本机已有，非新装）** | **工具在、但未登录** | `@cloudbase/cloudbase-mcp v2.37.6` 在 npx 缓存里可直接启动，`tools/list` 返回 **42** 个工具（含 `auth` / `queryEnv` / `queryPgDatabase` / `queryPermissions`） |
| 该 MCP 的认证状态 | **REQUIRED（未登录）** | `auth(action=status)` → `auth_status: "REQUIRED"`、`credential_source: null`、`env_status: "NONE"`、`current_env_id: null`、`current_region: "ap-shanghai"`、`auth_mode: "device"` |
| 用该 MCP 做只读查询 | 失败，**AUTH_REQUIRED / PG_NOT_READY** | `queryEnv(action=list)` → `{"ok":false,"code":"AUTH_REQUIRED","message":"当前未登录，请先调用 auth 工具完成认证。"}`；`queryPgDatabase(action=sql, "SELECT current_database(), current_user")` → `{"success":false,"errorCode":"PG_NOT_READY","message":"…当前未登录，请先调用 auth 工具完成认证。"}` |
| 凭据库 | **不存在** | `~/.cloudbase` 不存在（MCP 的 credential store 落在那里），`~/.tccli` 也不存在 → 不是「过期」，是**本机已无凭据** |
| 历史使用证据 | 11-11 → 11-27 有，**11-28 起为 0** | `~/.cloudbase-mcp/logs/*.log` 里 `normal-goose-d5g4qyzr8bb389a4a` 的出现次数：11-14 有 1270 次，11-28 之后每天 0 次；今日日志 `envId: "unknown"`、`login_uin: "unknown"` |
| CloudBase 控制台（网页） | **不可用** | 需要老板账号会话；agent 不持有、不索取 |
| 云 API 直连（签名请求） | **不可用且不做** | 无凭据；且「不读取/输出密钥」 |
| GitHub（Issue/仓） | 可用 | 本机既有 git 凭据 + REST API（本轮回读 176 条评论、发 2 条回执） |
| 本地页面/服务 | 可用（无浏览器） | `node` 可起服务；**本机无 Chrome/Edge/puppeteer**，真实渲染截图=null |

**四类归因（按指令要求区分）**：

| 归因 | 是否命中 | 证据 |
|---|---|---|
| 工具未加载 | **否** | MCP 可启动，42 工具全部列出 |
| **登录失效 / 本机无凭据** | **是** | `auth_status: REQUIRED` + `credential_source: null` + `~/.cloudbase` 不存在 |
| 角色权限不足 | 否（还轮不到） | 未登录，任何角色校验都未发生 |
| 网络失败 | 否 | MCP 启动与 `tools/list` 均正常；云调用返回的是认证错误码而非网络错误 |

**结论（修正我上一轮的说法）**：不是「历史授权不存在」，而是**本机这份环境里的 CloudBase 凭据已经没有了**（11-28 之后未再使用，credential store 为空）。

## 1b. 老板只需做的一件事（唯一最小重连）

在有界面的 WorkBuddy 会话里让 CloudBase 连接器**设备码登录一次**（`auth` → `action: start_auth`，`authMode: device`），
扫码/确认后 `auth_status` 变 `AUTHENTICATED`、`env_status` 变回有值，随后执行 `auth` → `action: set_env`，`envId = normal-goose-d5g4qyzr8bb389a4a`。

为什么本轮没有替你发起：设备码**几分钟就过期**，无人值守跑出来的码等你看到时已经失效，反而多留一个悬空登录会话。
这一步需要在你在场的会话里做一次，之后第 2 节的 SQL 我就能自己跑完，不用你手工贴结果。

## 1c. 登录恢复后我会立刻做的只读核实（不需要你再操作）

1. `SELECT current_database(), current_user`（确认连的是 `normal-goose` 这个库、当前角色是什么）；
2. 按 `db/preflight/20261211_release_blockers_readonly.sql` 的 A/B/C 三段取月测契约、跨月补课形状、碎片配置状态；
3. 用真实取值判定「发布必需 vs 独立功能」，再谈最小服务端变更（仍不写生产）。

## 2. 若你更愿意手工跑一次（约 2 分钟）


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
- 生产只读取值：**null**，原因是「本机 MCP 已存在但未登录」（`auth_status: REQUIRED`），
  不是授权不存在。登录一次（第 1b 节）后我自己跑完，或按第 2 节手工跑同一份 SQL。
- 未做任何「为拿权限」的动作：未申请 Token、未建服务账号、未提权、未安装软件、未发起悬空登录会话。
