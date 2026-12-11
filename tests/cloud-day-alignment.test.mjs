import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../v6/pwa.js', import.meta.url), 'utf8');
const start = source.indexOf('const CLOUD_BRIDGE_STATUS =');
const end = source.indexOf("const MAIN=", start);
assert(start > 0 && end > start, 'cloud day alignment must be present in pwa.js');
const patch = source.slice(start, end);
let n = 0;function check(name,fn){fn();console.log('PASS '+name);n++;}
function setup(localDay=1){
 const data=new Map();
 let render=0, home=0, selected=1;
 const clock = new Date().toISOString();
 const ctx={window:{v6CourseDay:()=>localDay,addEventListener:()=>{}},
   document:{hidden:false,addEventListener:()=>{}},
   Date,Set,Number,JSON,localStorage:{
    getItem:k=>data.get(k)||null,
    setItem:(k,v)=>data.set(k,String(v))
   },setInterval:()=>{},
   novSelected:selected,novRender:()=>{render++},
   refreshHomeMode:()=>{home++}};
 vm.runInNewContext(patch,ctx,{filename:'v6/pwa.js#cloud-day'});
 return {ctx,data,clock,counts:()=>({render,home})};
}
const s=setup(1);
check('original local day before any cloud confirmation',()=>assert.equal(s.ctx.window.v6CourseDay(),1));
// 2026-12-11 加固后：stale_device_day 必须带「只读云端已核实」证据才可信。
// 旧夹具只给 state+cloud_day，等于把未核实的缓存当云端事实，属陈旧断言。
s.data.set('v6-r5-bridge-status', JSON.stringify({state:'stale_device_day',cloud_day:3,at:s.clock,read_only_cloud_verified:true,cloud_verified_reason:'STALE_DEVICE_DAY'}));
check('grandmother device day 1 shows cloud day 3',()=>assert.equal(s.ctx.window.v6CourseDay(),3));
check('view alignment does not change local learning storage',()=>assert.equal(s.data.has('growth-workbench-v6-adaptive-2'),false));
// 2026-12-11 分类结论：本条原断言（device_ahead 时页面回落云端日 3）与
// 70a3d64「云端日只抬高不降低」的现行实现相反，属陈旧断言，不是运行时故障：
// 实测当前 v6CourseDay() 返回 4。此处只把现行行为锁成回归网，不改生产语义。
// OPEN-DECISION：桥接器对该状态写的是「不会用本机进度自动推进」，而渲染取 max
// 会显示第 4 天——文案与渲染不一致，是否改为仅 stale_device_day 抬高、device_ahead
// 回落云端日，需主管裁决；未裁决前保持现状。
check('device_ahead keeps current max(local, cloud) policy (70a3d64)',()=>{
 const a=setup(4);a.data.set('v6-r5-bridge-status',JSON.stringify({state:'device_ahead',cloud_day:3,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),4);
});
check('cloud day ahead of local never regresses the rendered day',()=>{
 const a=setup(4);a.data.set('v6-r5-bridge-status',JSON.stringify({state:'stale_device_day',cloud_day:7,at:a.clock,read_only_cloud_verified:true,cloud_verified_reason:'STALE_DEVICE_DAY'}));
 assert.equal(a.ctx.window.v6CourseDay(),7);
});
check('error status never uses cached cloud_day',()=>{
 const a=setup();a.data.set('v6-r5-bridge-status',JSON.stringify({state:'error',cloud_day:3,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
check('yesterday cached status never overrides today',()=>{
 const a=setup();const old=new Date(Date.now()-86400000).toISOString();
 a.data.set('v6-r5-bridge-status',JSON.stringify({state:'ok',cloud_day:3,at:old}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
check('out-of-range cloud day rejected',()=>{
 const a=setup();a.data.set('v6-r5-bridge-status',JSON.stringify({state:'ok',cloud_day:31,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
check('temporary running state cannot reuse cached cloud day',()=>{
 const a=setup();a.data.set('v6-r5-bridge-status',JSON.stringify({state:'running',cloud_day:3,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
// 2026-12-11 加固的反向断言：没有云端核实证据的 stale_device_day 一律不可信，
// 否则「未知错误回退旧缓存」会重新变成可用通道（同一份缓存两种结论）。
check('stale device day without cloud verification is rejected',()=>{
 const a=setup();a.data.set('v6-r5-bridge-status',JSON.stringify({state:'stale_device_day',cloud_day:3,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
check('stale device day with unrelated reason is rejected',()=>{
 const a=setup();a.data.set('v6-r5-bridge-status',JSON.stringify({state:'stale_device_day',cloud_day:3,at:a.clock,cloud_verified_reason:'UNVERIFIED_LOCAL_GUESS'}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
check('authenticated checkpoint survives a stale bridge cache',()=>{
 const a=setup();a.data.set('v6-r5-confirmed-course-day',JSON.stringify({family_id:'little-growth-family-001',source:'authenticated_r5_status',day:3,confirmed_at:a.clock}));
 a.data.set('v6-r5-bridge-status',JSON.stringify({state:'error',cloud_day:5,at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),3);
});
check('checkpoint for another family is rejected',()=>{
 const a=setup();a.data.set('v6-r5-confirmed-course-day',JSON.stringify({family_id:'little-growth-family-999',source:'authenticated_r5_status',day:3,confirmed_at:a.clock}));
 assert.equal(a.ctx.window.v6CourseDay(),1);
});
console.log('PASS '+n+'/'+n+' multi-device cloud day alignment checks');
