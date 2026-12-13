# preview/remote-isolated —— 外网 HTTPS 隔离试玩（不部署正式站）

本目录只放**可复现的源码**，不放静态产物（`v6/` 有 77 MB，不入库）。

## 复现

```bash
# 1) 组装一个临时站点目录（静态产物 = 候选树里 v6/ 的原样拷贝）
mkdir -p /tmp/v6-preview && cp -r v6 /tmp/v6-preview/public
cp preview/remote-isolated/preview.html /tmp/v6-preview/public/preview.html
mkdir -p /tmp/v6-preview/data
cp evidence/DAY-PAPER-REGISTRY-20261212.json /tmp/v6-preview/data/day-papers.json
cp preview/remote-isolated/server.mjs preview/remote-isolated/package.json /tmp/v6-preview/

# 2) 起服务（PORT 必填，绑定 0.0.0.0）
cd /tmp/v6-preview && PORT=8791 node server.mjs

# 3) 真浏览器自检（iPhone 形态；无 playwright-core/chromium 时明确报不可用，不安装软件）
node preview/remote-isolated/probe.mjs --base http://127.0.0.1:8791
```

外网发布走 `workbuddy_sites_deploy`（Node 单端口），链接见交付帖；`?sharecode=` 是分享通道自己的门禁。

## 边界（不要放宽）

- 只服务 `public/` 下的文件；`data/` 与 `__*` 路径 403（答案键永不经静态路径下发）。
- 判分只在服务端，成绩只在内存；家庭/设备是合成身份 `preview-family-0001` / `preview-device-a001`。
- HTML 响应带 CSP `connect-src 'self'`：浏览器无法连 CloudBase 等生产端点。
- 响应时改写 4 处（文件本身与候选树逐字节一致），清单见 `/__preview` 的 `adaptations`
  与 `docs/v6-remote-preview-and-rollback-20261213.md` 第 1.3 节。
- 判分规则与 `db/candidates/20261211_r5_assessment_rpc.sql` 同一整数 80% 口径，
  但**不是**那份 SQL 的执行（本预览没有 Postgres/PGlite、没有 RLS/触发器/资格派生）。
