import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const dash=read('../v6/family-dashboard.html');
const sync=read('../v6/family-auto-sync.js');
const bridge=read('../v6/r5-bridge.js');
const inline=[...dash.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(Boolean);
a.equal(inline.length,1);
new vm.Script(inline[0],{filename:'v6/family-dashboard.html'});
new vm.Script(sync,{filename:'v6/family-auto-sync.js'});
new vm.Script(bridge,{filename:'v6/r5-bridge.js'});
console.log('PASS V6 family synchronization scripts parse');
a.ok(dash.includes('restoreAutoToggle')&&dash.includes('RESTORE_OPT_IN'));
a.ok(sync.includes('RESTORE_OPT_IN')&&sync.includes('restoreMissing()'));
a.ok(sync.includes('localStorage.getItem(RESTORE_OPT_IN)!=="yes"'));
a.ok(sync.includes('backupKey')&&sync.includes('if(localStorage.getItem(backupKey)!==original)'));
a.ok(sync.includes('activeUser.id')&&sync.includes('localStorage.getItem(KEY)!==original'));
console.log('PASS auto recovery requires parent opt-in, identity recheck and verified local backup');
// 断言「守卫在 push 之前」这个不变式，而不是变量名或具体写法：
// 上传循环里的键变量改过名（day → dayRaw → restoredDay），写死文本会随之静默失效。
// 语义本身由 tests/course-month-scope.test.mjs 的 CM-10 做行为级覆盖。
const restoredAt=sync.indexOf('remoteRestored');
const coursePushAt=sync.indexOf('record_type:"course-complete"');
a.ok(restoredAt>0&&coursePushAt>0&&restoredAt<coursePushAt,
  'build() 必须在写 course-complete 之前检查 remoteRestored');
a.ok(/return/.test(sync.slice(sync.lastIndexOf('restored',coursePushAt),coursePushAt)),
  '命中 remoteRestored 时必须提前 return，不能继续上传');
a.ok(bridge.includes('alreadyCloud[day] && alreadyCloud[day][name]'));
a.ok(!/localStorage\.removeItem\(KEY\)/.test(sync));
console.log('PASS restored completions excluded from both upload paths; no local reset');
console.log('ALL 3 FAMILY AUTO-RESTORE INTEGRATION CHECKS PASSED');
