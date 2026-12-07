# RESUME-11 REVIEW-D — 隔离可运行 fixture / 严格白名单 / 端到端验收

响应指令 7472573422；领取回执 7473667634。候选分支与 SHA 见回帖。

## 逐项整改
1. **guard arm 后白名单缺口修复**：`fragment-isolation-guard.mjs` 的 `arm(base)` 只接受严格回环 + `/isolated-r5` 路径基址；`defaultFetch` 在 arm 之后仍逐条校验 URL（http/loopback/路径边界/无 userinfo/search/hash/编码穿越），强制 `redirect:'error'`（不突变调用方 init），响应 redirected/3xx 再拒。网关 `validateIsolatedBase`/`isAllowedIsolatedUrl` 改为从 guard 单一来源导入，删除重复实现（保留对既有测试的导出别名）。
2. **生成器不再只复制 HTML**：`build-isolated-real-pages.mjs` 把真实 V6 main 完整 v6 目录（224 文件）复制到 `.isolated-build/www/`，生成页覆盖原页并注入 classic guard + module bootstrap；原页面所有 script 先 inert（data-v6-iso-orig），保存 data-v6-iso-src/type，只有参数齐全 + 网关 arm 成功 + 隔离持久存储安装成功才按原顺序恢复执行；缺参/非法家庭/存储失败一律 __v6IsoBlocked，原脚本不启动、正式 localStorage 零触碰。内部跳转（goGarage/backLink/锚点）自动带 isolated/gw/family/d。
3. **独立回环 origin 可运行 fixture**：`isolated-fixture-server.mjs` 在同一 origin 提供完整静态依赖 + `/isolated-r5/...` API（save/get、pending-list、claim、storage/get|set、archive/restore、延迟注入），严格校验 family_id + x-r5-device；所有生产网关路径（/v1/...、/r5...）返回 403 ISOLATED_GATEWAY_DENIED。实测：静态 200、生产路径 403、隔离网关 200、302 目标零请求。
4. **持久隔离存储**：`fragment-isolated-persistent-storage.mjs` 以 iso:<family>: 命名空间把队列/seen 回写 fixture，跨页面/刷新从 /storage/get hydrate 恢复，正式存储全程零写入零删除。
5. **端到端**：从真实 `family-auto-sync.js` 原文提取上传成功回调并真实执行（非正则纸面检查），走真实 reward-hook → fragment-client → gateway → fixture claim → 车库 loadState/buildProgress；A/B 家庭余额不同、设备凭证严格分离；延迟响应期间 stop 后迟到响应不改 UI/不写正式存储。

## 测试
- REVIEW-D 新测试 **7/7 PASS**（D1–D7）。
- 回归：REVIEW-C 7/7、REVIEW-B 11/11、REAL-MODULES 11/11、RECONCILE 12/12、STUDY-TO-GARAGE 10/10 = **51/51 PASS**。
- 赛车同步实际增量（`isolation/test-reworkd-p0-1-coin-authority.mjs`）**4/4 PASS**：本地旧档 9999 金币不覆盖云端权威 100；在途本地 8888 仍以云端 100 为准；云端 revision 上升余额回退到 3 仍以云端为准；三设备（妈妈手机 Safari / 外婆手机 PWA / iPad Safari）身份隔离与重复 event_id 零重复记账。

## 诚实边界
- 服务端掉落仍为按科目硬编码桩：只验证接线与幂等，**不验证真实 60% 概率算法**。仓库 SQL 原文可获取：drop_percent=60 / daily_cap=2 / pity_target=5、REWARD_NOT_ACTIVE 家长批准硬门槛、eligible_record_types 白名单、duplicate_course 同日同科去重；**正式配置未知（null）**，无法据仓库 SQL 解释固定 3 片，不擅自补发。
- 真实浏览器/截图/视频/真机：null（本机无 Chrome/Edge/Firefox/playwright/puppeteer/ffmpeg，未安装）。本轮以 Node 真 HTTP 回环 + vm 执行生成页原文 classic guard/module script 实现真实接线验证。
- 月测阈值未擅定（仍待老板裁决）；80% 闸门与成绩覆盖规则未改。冰川视觉证据仍待。
- 未合并 main、未部署、未写生产、未扩权付费、未改安全配置/调度。
