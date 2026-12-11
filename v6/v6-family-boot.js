/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 家庭身份预启动（经典脚本，放在月测/补测页最前）
 *
 * 为什么需要它：月测/补测页的内联脚本是同步 IIFE，读 `localStorage['v6-family-id']`。
 * 正式环境此前**只有隔离页** monthly80-isolated.html 会写这个键，于是真实入口永远是
 * 「未识别家庭身份」拒载。这里在页面脚本之前用真实家长会话解析身份并落盘：
 *   · 已有「已验证缓存」→ 不阻塞页面，只标记来源；
 *   · 无缓存 → 解析成功后**一次**刷新（sessionStorage 防循环），页面照旧同步读键；
 *   · 解析失败（未登录/非成员/网络）→ 不刷新、不猜测，页面按 fail-closed 拒绝读写。
 *
 * 不硬编码家庭、不接受 URL 参数、不写任何业务记录、不访问生产数据。
 */
(function () {
  'use strict';
  var ID = 'v6-family-id', SRC = 'v6-family-id-source', AT = 'v6-family-id-at';
  var RE = /^[A-Za-z0-9_-]{4,60}$/;
  // 只认两种来源：正式站的服务端成员表（growth_family_members），或**隔离宿主**下的夹具。
  var ISO = (function () { try { return !!window.__V6_TEST_BASE_URL__; } catch (e) { return false; } })();
  function srcOk(src) { return src === 'growth_family_members' || (ISO && src === 'isolated-fixture'); }
  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  var s = ls();
  var id = null, src = null, at = null;
  try { id = s && s.getItem(ID); src = s && s.getItem(SRC); at = s && s.getItem(AT); } catch (e) {}
  if (id && RE.test(id) && srcOk(src) && at && Number.isFinite(Date.parse(at))) {
    window.__V6_FAMILY__ = { id: id, familyId: id, source: 'verified-cache', verifiedAt: at };
    try { window.sessionStorage.removeItem('v6-family-boot'); } catch (e) {}
    window.__V6_FAMILY_READY__ = Promise.resolve({ ok: true, familyId: id, source: 'verified-cache' });
    window.__V6_FAMILY_BOOT__ = 'v6-family-boot-v1';
    return;
  }
  window.__V6_FAMILY_READY__ = (async function () {
    var r;
    try {
      var m = await import('./v6-family-identity.mjs');
      r = await m.ensureFamilyIdForPage();
    } catch (e) {
      r = { ok: false, code: 'BOOT_IMPORT_FAILED', detail: String(e && e.message || e) };
    }
    window.__V6_FAMILY__ = r && r.ok ? { id: r.familyId, familyId: r.familyId, source: r.source } : { id: null, familyId: null, code: r.code || null };
    if (r && r.ok && r.familyId) {
      var guarded = '0';
      try { guarded = window.sessionStorage.getItem('v6-family-boot') || '0'; } catch (e) {}
      if (guarded !== '1') {
        try { window.sessionStorage.setItem('v6-family-boot', '1'); } catch (e) {}
        window.location.replace(window.location.href);
      }
    }
    return r;
  })();
  window.__V6_FAMILY_BOOT__ = 'v6-family-boot-v1';
})();
