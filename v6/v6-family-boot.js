/**
 * AGO-WB-REAL-002 / PLAN-A / 2026-12-11 — 家庭身份预启动（经典脚本，放在月测/补测页最前）
 * IDENTITY-REJECT-GUARD（2026-12-11 补，响应 SUPERVISOR 7610862634）
 * M80-PRIORITY-CORRECTION（2026-12-11 补，响应 7614017595）：
 *   旧版在本轮在线校验完成前，用「sessionStorage 里的 uid」与「localStorage 里的 uid」
 *   互比即可把上传闸门打开 —— 两个值都是本地值，**不构成当前真实会话的证明**，
 *   换了账号或残留旧档时仍然放行。现予删除：
 *
 *   现在：`window.__V6_FAMILY_UPLOAD_ALLOWED__` 初值恒为 false，**只**在
 *   `ensureFamilyIdForPage()` 本轮在线解析成功（`uploadAllowed===true && !offline`）后置 true；
 *   任何早于该 Promise 的写入尝试都拿不到上传权限（失败即关闭，不靠时间窗）。
 *   服务端明确拒绝 → 清正式缓存 + **撤销已建立/已登记的月测传输** + 闸门保持 false。
 *   暂时离线 → 允许本机只读，闸门 false，并标记 identityUnverified（未与当前账号核对）。
 *   未知错误 → 不算离线、不回退缓存，闸门 false。
 *
 * 不硬编码家庭、不接受 URL 参数、不写任何业务记录、不访问生产数据。
 */
(function () {
  'use strict';
  var SESS = 'v6-family-online-verified';
  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function ss() { try { return window.sessionStorage; } catch (e) { return null; } }
  var s = ls(), sess = ss();

  // 同步闸门：默认关闭。**没有任何「本地值互比」的快路**——
  // 页面脚本若在异步解析完成前就需要上传权限，只能拿到 false（失败即关闭）。
  window.__V6_FAMILY_UPLOAD_ALLOWED__ = false;
  // 上一次会话留下的验证回执不再用于授权上传；只是本标签页的留痕，供诊断显示。
  try {
    if (sess && sess.getItem(SESS)) window.__V6_FAMILY_SESSION_HINT__ = true;
  } catch (e) { /* ignore */ }

  function revokeTransports(code) {
    // 同 realm 的模块实例共享登记表：拒绝后把已建传输逐个标记撤销并清空登记。
    return import('./r5/transport-registry.mjs').then(function (m) {
      try { return m.revokeAll(code); } catch (e) { return 0; }
    }).catch(function () { return 0; });
  }

  window.__V6_FAMILY_READY__ = (async function () {
    var r;
    try {
      var m = await import('./v6-family-identity.mjs');
      r = await m.ensureFamilyIdForPage();
    } catch (e) {
      r = { ok: false, code: 'BOOT_IMPORT_FAILED', unknownError: true,
        detail: String(e && e.message || e) };
    }
    window.__V6_FAMILY__ = r && r.ok
      ? { id: r.familyId, familyId: r.familyId, source: r.source,
          offline: !!r.offline, identityUnverified: !!r.identityUnverified,
          uploadAllowed: r.uploadAllowed === true }
      : { id: null, familyId: null, code: (r && r.code) || null,
          unknownError: !!(r && r.unknownError) };
    // 只有本轮在线解析成功且非离线，才允许上传；其余一律 false。
    window.__V6_FAMILY_UPLOAD_ALLOWED__ = !!(r && r.ok && r.uploadAllowed === true && !r.offline);
    try {
      if (window.__V6_FAMILY_UPLOAD_ALLOWED__ && r.uid) {
        sess && sess.setItem(SESS, JSON.stringify({ uid: String(r.uid), at: Date.now() }));
      } else if (sess) {
        sess.removeItem(SESS); // 离线/拒绝/未知错误：本次会话不得上传
      }
    } catch (e) { /* ignore */ }
    if (r && !r.ok) {
      window.__V6_FAMILY_REJECTED__ = r.code || 'UNKNOWN';
      await revokeTransports(r.code || 'UNKNOWN');
    }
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
  window.__V6_FAMILY_BOOT__ = 'v6-family-boot-v3';
})();
