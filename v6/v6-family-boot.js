/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 家庭身份预启动（经典脚本，放在月测/补测页最前）
 * IDENTITY-REJECT-GUARD（2026-12-11 补，响应 SUPERVISOR 7610862634）：
 *   旧版在**没有任何服务端校验**的情况下，只要 localStorage 里有 id+来源+时间就直接
 *   `__V6_FAMILY_READY__ = ok:true`（等价于「服务端已拒绝，页面仍用旧家庭缓存」）。
 *   现在改为：缓存只作为**本机只读**用途，上传权限必须来自**本轮在线验证**。
 *
 * 行为：
 *   · 页面脚本仍可同步读到 `localStorage['v6-family-id']`（隔离/试玩种子路径不变）；
 *   · 上传闸门 `window.__V6_FAMILY_UPLOAD_ALLOWED__` 只在「本轮在线验证成功」时为 true；
 *     会话内用 sessionStorage 记住验证结果，避免刷新后竞态；
 *   · 服务端明确拒绝（NO_SESSION/NO_MEMBER）→ 清正式缓存、闸门关闭、页面 fail-closed；
 *   · 暂时离线 → 允许本机只读，闸门关闭（不上传），不清缓存。
 *
 * 不硬编码家庭、不接受 URL 参数、不写任何业务记录、不访问生产数据。
 */
(function () {
  'use strict';
  var ID = 'v6-family-id', UID = 'v6-family-id-uid', SESS = 'v6-family-online-verified';
  var VERIFY_TTL = 30 * 60 * 1000;
  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function ss() { try { return window.sessionStorage; } catch (e) { return null; } }
  var s = ls(), sess = ss();

  // 同步闸门：只有会话内「本轮在线验证成功」且 uid 仍与缓存一致时才允许上传。
  window.__V6_FAMILY_UPLOAD_ALLOWED__ = false;
  try {
    var raw = sess && sess.getItem(SESS);
    if (raw) {
      var v = JSON.parse(raw);
      var cachedUid = s && s.getItem(UID);
      if (v && v.uid && cachedUid && v.uid === cachedUid &&
          Number.isFinite(v.at) && (Date.now() - v.at) < VERIFY_TTL) {
        window.__V6_FAMILY_UPLOAD_ALLOWED__ = true;
      } else if (sess) { sess.removeItem(SESS); }
    }
  } catch (e) { /* ignore */ }

  window.__V6_FAMILY_READY__ = (async function () {
    var r;
    try {
      var m = await import('./v6-family-identity.mjs');
      r = await m.ensureFamilyIdForPage();
    } catch (e) {
      r = { ok: false, code: 'BOOT_IMPORT_FAILED', detail: String(e && e.message || e) };
    }
    window.__V6_FAMILY__ = r && r.ok
      ? { id: r.familyId, familyId: r.familyId, source: r.source,
          offline: !!r.offline, uploadAllowed: r.uploadAllowed === true }
      : { id: null, familyId: null, code: (r && r.code) || null };
    window.__V6_FAMILY_UPLOAD_ALLOWED__ = !!(r && r.ok && r.uploadAllowed === true && !r.offline);
    try {
      if (window.__V6_FAMILY_UPLOAD_ALLOWED__ && r.uid) {
        sess && sess.setItem(SESS, JSON.stringify({ uid: String(r.uid), at: Date.now() }));
      } else if (sess) {
        sess.removeItem(SESS); // 离线/拒绝：本次会话不得上传
      }
    } catch (e) { /* ignore */ }
    if (r && !r.ok) window.__V6_FAMILY_REJECTED__ = r.code || 'UNKNOWN';
    // 仅「本轮在线验证成功」才需要刷新一次（页面脚本同步读 localStorage）；离线不刷新。
    if (r && r.ok && r.familyId && !r.offline) {
      var guarded = '0';
      try { guarded = sess && sess.getItem('v6-family-boot') || '0'; } catch (e) { /* ignore */ }
      if (guarded !== '1') {
        try { sess && sess.setItem('v6-family-boot', '1'); } catch (e) { /* ignore */ }
        window.location.replace(window.location.href);
      }
    }
    return r;
  })();
  window.__V6_FAMILY_BOOT__ = 'v6-family-boot-v2';
})();
