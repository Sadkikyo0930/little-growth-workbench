import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const html=readFileSync(new URL('../v6/assemble-center.html',import.meta.url),'utf8');
const member=readFileSync(new URL('../v6/r5/member-fragments.mjs',import.meta.url),'utf8');
const client=readFileSync(new URL('../v6/r5/fragment-client.mjs',import.meta.url),'utf8');
const checks=[
 ['common model thumbnail wired',html.includes("'./assets/cars/frag_common_01-thumb.png'")],
 ['rare model thumbnail wired',html.includes("'./assets/cars/frag_rare_01-thumb.png'")],
 ['thumbnail selection keyed by exact vehicle ID',html.includes('thumbById[p.vehicle_id]')],
 ['vehicle pricing still derived server-side',html.includes('progress = buildProgress(state)')],
 ['stale device token falls back only after DEVICE error',html.includes("deviceError.code) !== 'DEVICE'")],
 // 原断言把「两行相邻代码 + 8 空格缩进」写成字面量，代码内容没变、缩进一变就假失败。
 // 改成「同一段 fallback 分支里先 memberState() 再置 mode='member'」的空白无关判定。
 ['fallback reads authenticated member identity',/deviceError\.code\)\s*!==\s*['"]DEVICE['"][\s\S]{0,400}?state\s*=\s*await\s+memberState\(\);[\s\S]{0,80}?mode\s*=\s*['"]member['"]/.test(html)],
 ['member snapshot does not accept client family',member.includes("rpc('r5_fragment_member_snapshot', {}, who.token)")],
 ['member assembly accepts only car ID',member.includes("{ p_vehicle_id: v.vehicle_id }")],
 ['device token still checked by gateway',client.includes("'x-r5-device': device")],
 ['rate confirmation does not claim rewards are active',html.includes('奖励尚未启用') && !html.includes('待家长确认</b>')],
 ['weekly guaranteed rare rule stated in garage',html.includes('每周完成至少 5 天学习') && html.includes('达标必得 1 片学习徽章碎片')],
 ['birthday and non-fragment vehicle separation preserved',html.includes('BIRTHDAY_VEHICLE_FORBIDDEN') && html.includes('COIN_VEHICLE_FORBIDDEN')],
];
checks.forEach(([name,yes])=>{assert.ok(yes,name);console.log('PASS',name)});
console.log('ALL 12 GARAGE CROSS-DEVICE THUMBNAIL CHECKS PASSED');
