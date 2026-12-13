# 外网 HTTPS 隔离试玩 + 可逆回滚方案（SUPERVISOR-REMOTE-PREVIEW-20261213 `7665150555`）

生成时间：2026-12-13（北京时间 12:00–14:00 区间，逐条时间为 API 实读）
候选：`2eb3cfb6`（`work/ago-real002-20261213-lan-mobile`，tree `67f8e13d`，父 `3ebe677`+`ca3dc6d`）
本文件只描述**本轮新增的两件事**：①外网可打开的隔离试玩入口；②`7664568549` 指出的回滚风险处理。
不重跑已通过的 80 题与全量测试，不合并、不部署正式站、不写生产、不改调度。

---

## 一、外网入口（老板不在家，LAN 不可达）

**链接**：`https://v6-makeup-preview.app.workbuddy.host/?sharecode=XG6WMSYIRY`
（手机蜂窝网络直接打开；同一 Wi-Fi 也能开；不需要开电脑）

发布方式：复用此前已获授权的 WorkBuddy 隔离 HTTPS 分享通道（`workbuddy_sites_deploy`，Node 单端口），
与 12-11 的 `app.workbuddy.host` 月测试玩同一机制；**新建独立应用，不覆盖**原来的「四科月测试玩」链接。

### 1.1 三条可交卷入口（服务端判分）

| 科目 | 入口 | 题量 | 达标线（既有规则） |
| --- | --- | --- | --- |
| 数学 11-20 | `/makeup-assessment.html?day=20&subject=ma` | 18 | 15/18 |
| 语文 11-20 | `/makeup-assessment.html?day=20&subject=cn` | 10 | 8/10 |
| 科学 11-15 | `/makeup-assessment.html?day=15&subject=sc` | 5 | 4/5 |

题面来自 2026-11 真实课程日卷（注册表 `cba3b2be…f7f053`，56 卷 / 755 题），
朗读（`V6Voice`）、数学图形（十格/叠块/立方体/分组/数独）、选项都在真实页面里，**不是另写的演示页**。

### 1.2 隔离边界（逐条有断言，不是承诺）

| 边界 | 做法 | 证据 |
| --- | --- | --- |
| 不连生产 | 服务端无数据库依赖、无 CloudBase 凭据；题卷来自仓库已评审注册表副本 | `/__preview` 的 `not_production` 清单 |
| 浏览器不连生产 | HTML 响应带 CSP `connect-src 'self'`，实测 CloudBase SDK 三个域名被浏览器自身拦下 | `probe-remote-https.txt` 的 `X-*` 断言（跨域请求 0） |
| 答案键不下发 | 判分在服务端；页面 DOM 逐页扫描无 `"correct":`/`answer_key` | `L-*` 断言（三科） |
| 成绩不落生产 | 合成家庭 `preview-family-0001` / 设备 `preview-device-a001`；成绩只在内存，进程重启即清空 | `G-*` 断言 + `/__preview.ledger_rows` |
| 不是「审阅冒充判分」 | 外网只提供判分入口；`?lan=1` 的「不判分审阅」在外网预览会走判分链路，入口页明确写「不存在不判分的外网入口」 | `P6-landing-truth`、`P7-lan-param` |

### 1.3 必须如实说的限制

- 这套预览**不是生产语义**：没有 Postgres/PGlite，`r5_assert_member`、RLS、`r5_record_write_guard`、
  「真实缺课派生补测资格」「月测课程资格」都不存在；幂等只在内存按 `record_id` 去重。
- 判分口径与 `db/candidates/20261211_r5_assessment_rpc.sql` **同一条整数规则**
  （`correct*100 >= total*80`、`score = round(correct*10000/total)/100`、卷版本 `source_digest` 必须一致），
  但实现是「同一规则的最小 JS 版」，不是那份 SQL 的执行。
- 响应时 4 处适配（文件与候选树逐字节一致，只在响应里改写，清单见 `/__preview.adaptations`）：
  1. `r5/rdb-client.mjs`：`RDB_BASE` → 同源 `/isolated-r5/v1/rdb/rest`；
  2. 同上：`callRpc` 追加 `?__t=<isolated token>` —— **部署侧反向代理会剥掉 `Authorization` 头**（实测 401），
     这是本轮踩到的真实环境差异，不是把鉴权做松：令牌内容与校验规则没变，只是换了个能穿过代理的携带位置；
  3. `r5/assessment-page-rpc.mjs` 的 `isolatedBase()`：由「http + 回环」放宽为「**同源** + `/isolated-r5` 前缀」，
     仍然拒绝跨源与带账号密码的地址；`prodBase()`（生产双闸门）**一位未改**；
  4. `makeup-assessment.html`：注入 `__V6_ASSESSMENT_RPC__` / 同源端点 / 合成身份 / 11 月课程状态。
- 真机（老板手机 Safari/PWA）本轮仍是 **null**：本机 Chromium iPhone 形态不等于真机；
  外网可达性只证到「本机经公网 HTTPS 走完整链路」。

### 1.4 外网实测（28/28，公共 HTTPS 上跑，不是本机回环）

```
node preview/probe.mjs --base https://v6-makeup-preview.app.workbuddy.host --sharecode XG6WMSYIRY
RESULT 28 PASS / 0 FAIL
```

覆盖：数学 18 题渲染（图形容器实测 >0）、全对 → 服务端 18/18·100·已达到、全错 → 0/18·0·未达到、
语文 10/10、科学 5/5、DOM 无答案键、跨域请求 0、页面脚本错误 0、入口页声明、`?lan=1` 口径、审阅题卷路由无答案键。

---

## 二、回滚风险（承接 `7664568549`）

### 2.1 读代码确认的真实风险（不是猜测）

| 前滚文件 | 对既有生产对象做了什么 |
| --- | --- |
| `20261211_r5_monthly_paper_registry.sql` | `CREATE TABLE IF NOT EXISTS r5_exam_papers / r5_course_month_plan`；4 卷 + 60 个排课行 `INSERT … ON CONFLICT (paper_id, subject) DO UPDATE` |
| `20261212_r5_day_paper_registry.sql` | `CREATE TABLE IF NOT EXISTS r5_day_papers`；56 卷 `INSERT … ON CONFLICT … DO UPDATE` |
| `20261211_r5_assessment_rpc.sql` | `CREATE OR REPLACE` 6 个函数；`CREATE TABLE IF NOT EXISTS r5_makeup_grants` |
| 旧回滚脚本 | `DROP TABLE` —— 一旦 `ON CONFLICT DO UPDATE` 覆盖过既有 `answer_key`/`source_digest`，**删表也回不去旧内容** |

结论：风险不是「表会不会建」，而是 **`DO UPDATE` 静默覆盖既有卷的答案键**，而旧回滚把整表删掉。

### 2.2 本轮产出的可逆方案（只生成，未执行）

| 文件 | 作用 |
| --- | --- |
| `db/candidates/20261213_r5_preflight_ro.sql` | **只读**：20 个对象的 `to_regclass`/`to_regprocedure`/`pg_trigger` 是否存在；三张表在候选键集上的既有行数；既有行 `to_jsonb` 原文；既有函数 `pg_get_functiondef` 原文 |
| `db/candidates/20261213_r5_presnapshot.sql` | 只写 `public.r5_migrate_backup_20261213`（不改业务行）：把键集内的既有行、对象存在性、函数原文落进快照 |
| `db/candidates/20261213_r5_restore_guarded.sql` | 受控回滚：①按同一键集 **DELETE → 从快照逐行写回**（覆盖过的答案键/版本号复原）；②函数用快照原文 `CREATE OR REPLACE` 还原；③`DROP TABLE/TRIGGER/FUNCTION` **只在快照证明「原本不存在」时**执行，原本存在的一律不删；④快照缺记录 → `RAISE` 整事务回滚 |
| `docs/v6-registry-rollback-plan-20261213.json` | 机器可读清单：对象 20 个、键集 60/4/56、前滚 sha256、不变量、限制 |
| `tools/build-registry-rollback-guarded.mjs` / `tools/check-rollback-plan.mjs` | 生成器（`--check` 默认不落盘）/ 静态校验器 |

### 2.3 静态校验（12/0，**不是**执行结果）

```
node tools/check-rollback-plan.mjs
STATIC_CHECK 12 PASS / 0 FAIL  （本机无 PG/PGlite，未执行任何 SQL）
```

主要不变量：预检只读；`DO` 块内不用 psql 变量（psql 不替换块内变量，这条曾写错→已改 `current_setting`）；
`$tag$` 成对；无顶层无条件 `DROP TABLE`；三张种子表都有 DELETE+写回；14 条 `DROP FUNCTION` 都带精确签名且受 existed 条件保护。

### 2.4 仍是 null 的项

- **生产只读确认 = null**：没有生产只读凭据，本机也无 PG/PGlite，`preflight_ro.sql` 本轮**未执行**。
  执行权在主管：先跑预检并保存输出，再决定是否前滚。
- 生产既有行/既有函数原文：同 null，原因同上。

---

## 三、PGlite 实际演练（SUPERVISOR-1316 `7666569595`：不再只做静态校验）

执行：`node db/isolated/run-rollback-drill.mjs`（PGlite 0.5.16 / WASM PostgreSQL，全内存库，**零生产连接**）
证据：`evidence/ROLLBACK-DRILL-20261213.json`（19 项：**16 PASS / 3 FAIL**，FAIL 均为本轮抓到的真实缺陷）

### 3.1 演练口径（先说清什么是「演练」）

| 项 | 处理方式 | 是否等价生产 |
| --- | --- | --- |
| psql 元命令 `\set run_id`、`:'run_id'` | 渲染层机械替换为字面量（语句逻辑一字未改） | 否（psql 客户端路径未验） |
| Supabase 角色 `anon/authenticated/service_role` | 演练前 `CREATE ROLE` | 否（仅让 GRANT/REVOKE 可执行） |
| 既有生产对象（`growth_learning_records`、`r5_reward_config` 等） | 原文载入 `db/isolated/schema.sql` 与 `db/20261114_fragment_server_authority.sql` | 是（同形定义，非伪造） |
| 既有辅助函数 `r5_safe_int` | 原文（取自既有隔离脚本） | 是 |
| 前滚面 | 只含本批次真正改表的三份 DDL（月度卷/日卷/周测兜底）；`assessment_rpc`/`fragment_claim` 需更多生产前置，本轮不入前滚面 | **部分** |

### 3.2 通过的项（16）

既有库：预检只读零写入（D1）；快照 120 行 + 7 函数原文 + 4 表/2 触发器存在性（D2）；前滚确实覆盖 56 行（D3）；
重复前滚幂等（D4）；受控回滚把 56 日卷 / 4 月卷按快照原样写回（D5）；**迁移后新增行（2026-12-01）在回滚后仍在**（D6）；
原本存在的表一律不 DROP（D7）；函数漂移被原文还原且签名集合不变（D8）；触发器不被删（D9）；
**11 个函数 ACL 逐项不变**（D10）；快照表保留审计（D11）。
空库：前滚两次可执行且种子只入一次（D15）；条件 DROP 在 `existed=false` 时生效（D16，合成快照已标注）。
失败路径：单文件前滚中途失败 → 该事务零残留（D17）；回滚缺 `run_id` → `RAISE` 且业务行逐字节不变（D18）。

### 3.3 抓到的缺陷（3 项未修，1 项已修）

- **已修（阻断级）**：`20261213_r5_preflight_ro.sql` **整段语法错误**——生成器 `tools/build-registry-rollback-guarded.mjs`
  用 `L.pop()` 删掉了最后一个对象的整行，却留下上一行的行尾逗号（`... IS NOT NULL,\n  ));`），
  导致 PostgreSQL 报 `syntax error at or near ")"`，且预检只剩 19 个对象（应为 20）。
  修法：只裁掉最后一行行尾逗号、不删行；重生成后 20 个对象、可执行。**上一轮静态校验没发现这个错**。
- **未修 D12**：`preflight_ro.sql` B/C 两段直接 `FROM public.r5_course_month_plan` 等表，
  空库（对象尚未创建）上整段失败 `relation ... does not exist`。预检本来的用途就是「先看有没有」，空库跑不通属自相矛盾。
- **未修 D13**：`presnapshot.sql` 同因——空库上 `INSERT ... SELECT FROM 缺表` 直接失败，快照建不出来。
- **未修 D14**：`presnapshot.sql` 的 `function-def` 行 `existed` 恒写 `true`（即使函数不存在、`payload.def` 为 null），
  于是空库场景下回滚的「原本不存在才 DROP FUNCTION」分支永远不触发，函数会残留。
- **事实边界（非缺陷）D17b**：每份候选 DDL 自带 `BEGIN;…COMMIT;`，**外层事务包不住它**——
  某个文件提交后再注入失败，前面已提交的内容仍在。跨文件原子性靠应用层事务无法实现，
  只能靠 `run_id` 快照整体恢复；这也是「前滚必须一个批次内跑完 + 回滚只认快照」的理由。

### 3.4 生产执行结论（不变）

生产只读确认仍为 **null**（无生产凭据）；本轮**不批准、也未执行**任何生产 DDL。
D12–D14 修复前，空库/半空库场景不具备可回滚性，生产前滚仍应停等主管裁决。
