# 碎片领取：行为回归替换字面量快照（2026-12-12）

**范围**：`v6/r5/reward-hook.mjs`（清单文件）、`v6/r5/member-fragments.mjs`、`v6/family-auto-sync.js` 入队点、`v6/r5-bridge.js` 架构不变量。
**不含**：任何产品行为改动。本轮**只增删测试**，运行时文件零改动（`git diff --stat` 可核）。
**命令**：`node --test tests/reward-hook-behavior.test.mjs` → **58/58**；`node --test tests/*.test.mjs` → **292 / 287 过 / 5 失败**。

---

## 1. 旧文件为什么必须换掉（实测，不是推断）

`tests/v6-reward-event.test.mjs` 在父版 `0b61e4a` 上的真实失败点：

```
AssertionError: reward queue accepts only V6 course record IDs
  at tests/v6-reward-event.test.mjs:20  （checks.forEach 第一条）
```

它断言 `hook.includes('const RECORD=/^v6-')`。而 `v6/r5/reward-hook.mjs:35` 现在写的是

```js
const RECORD = /^(?:v6c-...-complete-...-d<日>[-<时间串>]?|v6-<16hex>-course-<日>-<科>[-m<YYYYMM>]?)$/;
```

带空格、带 `(?:` 分组。**字面量漂移**导致首个 `a.ok` 直接抛错，`forEach` 中断，
后面 12 条**一条都没执行过**。也就是说：这份文件近几轮贡献的「失败」只有 1 条真实信号
（文件坏了），而它本应守的 12 个行为，**实际上一个都没在守**。

另外两条旧断言对照现状：

| 旧断言 | 现状 |
|---|---|
| `bridge.indexOf('enqueueVerifiedCourse(x.record_id)') > bridge.indexOf('var allThere = vf.known')` | `r5-bridge.js` 里**根本没有** `enqueueVerifiedCourse`（`indexOf` = -1），入队已移到 hook / `family-auto-sync`。`-1 > n` 恒 false。 |
| `hook.includes("!== 'active'")` | 本地 INACTIVE 闸门已按 R2 设计移除，改由服务端 `REWARD_NOT_ACTIVE` 判定。 |

---

## 2. 旧 13 条断言 → 新用例对照（意图不丢）

| # | 旧断言（意图） | 新用例 | 判定方式 |
|---|---|---|---|
| 1 | 队列只接受 V6 课程记录 ID | RH-1a/RH-1b | 真 `RECORD.test`：3 种真实形态全接受，14 种越界/伪造全拒绝（`d0`、`d61`、`course-32`、`;DROP`、非字符串…） |
| 2 | 队列只存 ID，不存凭据 | RH-5d | 真实请求头断言：只有 `x-r5-device`，无 `authorization`；请求体只有 `learning_record_id` |
| 3 | 队列去重 | RH-2b/RH-2c | 二次入队 false + 队列长度不变；非法形状不入队 |
| 4 | 已领取账本防重复提示 | RH-2d/RH-5f | SEEN 命中不再入队；结算后重放返回 `EMPTY` 且**零新增请求** |
| 5 | 未启用时不发奖 | RH-8d | `REWARD_NOT_ACTIVE` → 不弹层、不写 SEEN、**队列保留**（启用后还能领） |
| 6 | 领取走身份路由 | RH-5d（设备优先）+ RH-15a（身份模式只传 `p_record_id`） | 无设备令牌才回退 `memberClaim`；身份模式客户端无 family/数量入参 |
| 7 | 奖励层不重复领取 | RH-5c/RH-14a | 一次结算只发 1 次领取请求；注入 `claimImpl` 后奖励层零网络 |
| 8 | 过期记录被丢弃 | RH-8a/RH-8b/RH-8c | `NOT_TODAY` → `EXPIRED_OR_INVALID` + 移出队列 + 不发奖 |
| 9 | 奖励层接受本地状态覆盖 | RH-14a/RH-14b/RH-14c | `loadStateImpl` 注入生效且零联网；未知状态 fail-closed 不显示「获得」 |
| 10 | 家庭上传器写入成功后才入队 | RH-13a | `ids.add` 下标 < `enqueueVerifiedCourse` 下标（允许多行/空格） |
| 11 | bridge 云端核实后才入队 | RH-13b/RH-13f | bridge 不再调 `enqueueVerifiedCourse`、不再调 `fragment/claim`，只上报 `cloud_verified`，结算交 hook |
| 12 | 身份领取不含客户端 family/成本 | RH-15a | `memberClaim` 段内无 `p_family_id:`，只 `{p_record_id:id}` |
| 13 | （旧文件无此断言）| RH-13c/RH-13d/RH-13e | bridge 自带的记录形状正则与 hook 的 `RECORD` **逐字符 + 逐样本**同源，防两侧漂移 |

---

## 3. 新用例覆盖的真实分支（`v6/r5/reward-hook.mjs`）

| 分支 | 用例 | 断言要点 |
|---|---|---|
| `enqueuePending` | RH-2a…RH-2h | 首次 true/重复 false/非法 false/SEEN 命中 false/**硬上限 160（丢最早留最新）**/隐私模式写失败不抛 |
| `rotateForDefer` | RH-3a…RH-3c | 移队尾、其余顺序不变、非数组不炸 |
| 离线 / 空队列 | RH-4a…RH-4c | `OFFLINE_OR_BUSY` / `EMPTY`，**零请求**，队列原样 |
| `CLAIMED` | RH-5a…RH-5f | 记账 + 出队 + 1 次请求 + 服务端确认后才弹层 + 重放零写入 |
| `ALREADY_CLAIMED` | RH-6a…RH-6c | 出队记账但**不弹层** |
| `INELIGIBLE` | RH-7a…RH-7e | 让出队首（移到队尾）、**不写 SEEN**、不弹层、3 次后丢弃 |
| 过期类 | RH-8a…RH-8c | `NOT_TODAY` 等 → 丢弃、不写 SEEN |
| 未知/未启用 | RH-8d | 原样返回状态、队列保留 |
| 网络异常 | RH-9a…RH-9c | `RETRY_LATER/NETWORK`、**队列不丢**、恢复后同一记录可领 |
| 并发重入 | RH-10a/RH-10b | 在途时第二次调用 `OFFLINE_OR_BUSY`，在途请求只 1 次 |
| `reconcileToday` | RH-11a…RH-11f | 只入队 `claimed===false` 且形状合法者、忽略已领取/伪造、**只读列表不发奖**、重复对账幂等、非 OK → `LIST_FAILED`、`DENIED` → `RETRY_LATER` 且零改动 |
| `bootstrap` | RH-12a…RH-12c | `document`/`window` 监听各注册一次（幂等） |

> 口径提醒（沿用 §5 旧结论）：RH-10 是**同一进程内的重入**（`busy` 闸门），
> 不是多连接真并发。真并发仍为 **null**。

---

## 4. 本轮发现（不改代码，先报）

### 4.1 `r5-bridge.js` 复制了一份记录形状与入队逻辑（真实维护风险）

```
v6/r5-bridge.js:22  var R5_FRAGMENT_QUEUE_KEY = 'v6-fragment-pending-v2';
v6/r5-bridge.js:23  var R5_FRAGMENT_RECORD = /^(?:v6c-...|v6-...)$/;   ← 与 hook:35 同源复制
v6/r5-bridge.js:37  function r5SpoolFragmentRecord(recordId) { ... }  ← 与 enqueuePending 等价复制
```

现状是**两份逐字符相同**（RH-13d/RH-13e 已锁），但它们是**两份会各自演化的真相**：
hook 侧改一次（例如再加一种 id 形态），bridge 侧不改，就会出现「bridge 认、hook 不认」
（记录被塞进队列后永远结算不了）或反向（bridge 不认、hook 认，按天回填时不入队）。
这不是当前缺陷，是**下一次改动的陷阱**，也正是旧测试腐烂的同一类结构性原因。

**建议修法（下一轮，需评审）**：`r5SpoolFragmentRecord` 改为调用 hook 导出的
`enqueuePending`（bridge 已有动态 `import('./r5/reward-hook.mjs')` 的现成通道），
删掉本地正则与队列写入；若调用点必须是同步的，则至少把正则改为从 hook 导入后复用。
**本轮未动**：`r5-bridge.js` 在发布清单内，改运行时文件应单独一轮带 A/B 证据。

### 4.2 `enqueuePending` 在写失败时仍返回 `true`（乐观返回值，轻微）

`put()` 内部 `catch` 吞掉 `localStorage.setItem` 异常（隐私模式/配额满），
`enqueuePending` 仍返回 `true`。影响面：`reconcileToday` 的 `added` 计数会偏高（纯展示）；
**不会发错奖**（发奖只认服务端 `CLAIMED`）。已在 RH-2h 以「当前行为」锁定并在断言描述里标注，
是否改成「落盘成功才 true」列入观察项，不擅自改。

### 4.3 `DENIED` 走的是「可重试」而不是「拒绝」

`fragment-client.post()` 把 `status==='DENIED'` 转成 `FragmentError('SERVER')`，
于是 `reconcileToday` 返回 `RETRY_LATER`（每轮上线都会再试一次），而不是 `LIST_FAILED`。
无害（零写入、不发奖），但**错误分诊不准**，会让「权限被撤」看起来像「网络抖动」。
已在 RH-11f 锁定现状，列入观察项。

---

## 5. 仍然留白（不假报）

| 项 | 状态 |
|---|---|
| `r5-bridge.js` 的 `cloudView` / `verifyRecords` 判定函数级行为 | **null**：老式 IIFE，需整套 window/CFG/REST 假环境，本轮只加 3 条可执行不变量（RH-13b/f + 同源校验） |
| 真并发（两个连接同时进服务端函数） | **null**，无多连接测试环境 |
| 生产 `REWARD_NOT_ACTIVE` / `REWARD_ACTIVE` 真实开关状态 | **null**，无生产只读入口（沿用 §8.4 的 `pg_proc.prosrc` + 参数核验路径） |
| 真机 Safari/PWA 三设备同步 | **null**，无真机通道 |

## 6. 复现

```bash
cd work/v6-cl-20261211
node --test tests/reward-hook-behavior.test.mjs     # 58/58
node --test tests/*.test.mjs                        # 292 / 287 过 / 5 失败
git diff --stat 0b61e4a..HEAD -- v6/                # 运行时文件：本轮应为空
```

---

## 7. 同类腐烂风险清单（当前**通过**，但和旧文件是同一类写法）

本轮顺手扫了全仓库仍用「源码字面量 `includes()/indexOf()`」当断言的测试文件（4 个，全部通过）：

| 文件 | 行数 | 钉住的字面量（样本） | 断一次就会怎样 |
|---|---|---|---|
| `tests/sw-assessment-client-precache.test.mjs` | 37 | `indexOf('const CORE_FILES=[')`、`indexOf('const freshSync` | `sw.js` 只要被格式化（`const CORE_FILES = [` 加空格）就假失败——**恰是本轮要保护的预缓存清单** |
| `tests/cloud-day-alignment.test.mjs` | 82 | `indexOf('const CLOUD_BRIDGE_STATUS =` | 变量改名/换行即假失败，而它守的是跨日对齐 |
| `tests/garage-thumbnail-priority.test.mjs` | 22 | `includes('if (art.thumb && (thumbById[p.vehicle_id` | 缩进/条件重排即假失败，守的是车库缩略图优先级 |
| `tests/monthly-flow-reviewg.test.mjs` | 124 | `includes('export function `、`includes('type="module"` | 只要文件仍是模块就恒真，**等于没断言** |

两类问题相反：前三个**太脆**（改格式就红，久了就被当成噪音忽略），第四个**太空**（恒真）。
建议按本轮同一手法逐个换成行为或结构化断言（结构化 = 解析而不是拼字符串），
**本轮不动**：它们当前全绿，一轮内改 4 个通过中的测试会把「本轮到底改了什么」搅浑。
