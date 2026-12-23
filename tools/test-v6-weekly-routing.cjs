'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const {JSDOM}=require(process.env.V6_TEST_JSDOM||'jsdom');
const source=fs.readFileSync(path.resolve(__dirname,'../v6/weekly-exam.js'),'utf8');
const worker=fs.readFileSync(path.resolve(__dirname,'../v6/sw.js'),'utf8');
const ids=['weeklyExam','weeklyActions','weeklyPlay','weeklyResult','weeklyIntro','weeklyStart','weeklyPreview','weeklyBack','weeklyNext','weeklyProgress','weeklyBar','weeklySubject','weeklyQuestion','weeklyFeedback','weeklyListen','weeklyOptions'];
let checks=0;
function ok(cond,label){assert.ok(cond,label);checks++}
function boot(date) {
 const elements=ids.map(id=>'<div id="'+id+'"></div>').join('');
 const dom=new JSDOM('<!doctype html><body><button id="goAssessment">测评</button><button id="goLearning">今日学习</button><div id="novLesson"><button id="lessonOne">语文课程</button><button id="lessonTwo">英语课程</button></div><button data-tab="assessment">测评</button><button data-art-tab="assessment">图片测评</button>'+elements+'</body>',{url:'https://example.test/v6/',runScripts:'outside-only'});
 const w=dom.window;
 const RealDate=Date,ts=new RealDate(date+'T12:00:00Z').getTime();
 class FakeDate extends RealDate {constructor(...args){super(...(args.length?args:[ts]))}static now(){return ts}}
 w.Date=FakeDate;
 let screen='',baseline=0,saves=0,marked=0,alerts=0;
 w.state={weeklyExams:{},finished:{},records:[],sessions:{}};
 w.openScreen=id=>{screen=id};w.home=()=>{baseline++;screen='assessment'};
 w.save=()=>{saves++};w.speak=()=>{};w.alert=()=>{alerts++};w.v6MarkSubject=()=>{marked++};
 w.eval(fs.readFileSync(path.resolve(__dirname,'../v6/weekly-paper-rules.js'),'utf8'));
 w.eval(source);
 const $=id=>w.document.getElementById(id);
 const click=id=>{$(id).click()};
 const legacy=()=>{baseline++;screen='assessment'};
 // Production index.html includes this script after weekly-exam.js:
 // button.onclick=openScheduledAssessment, which formerly masked the weekly route.
 $('goAssessment').onclick=legacy;
 w.document.querySelector('[data-tab="assessment"]').onclick=legacy;
 w.document.querySelector('[data-art-tab="assessment"]').onclick=legacy;
 return {w,dom,$,click,get screen(){return screen},get baseline(){return baseline},get saves(){return saves},get marked(){return marked},get alerts(){return alerts}};
}
new Function(source);ok(true,'weekly code parses');
const oldSunday=boot('2026-11-15');
oldSunday.click('goAssessment');
ok(oldSunday.screen==='assessment','missed prior Sunday not repeated retroactively');
oldSunday.dom.window.close();
const monday=boot('2026-11-16');
monday.click('goAssessment');
ok(monday.screen==='assessment','Monday make-up is removed');
ok(monday.baseline===1,'original weekday behavior preserved');
monday.dom.window.close();
const sunday=boot('2026-11-22');
sunday.click('goAssessment');
ok(sunday.screen==='weeklyExam','Nov 22 uses weekly exam not old baseline');
ok(sunday.baseline===0,'late baseline onclick intercepted');
ok(sunday.$('weeklyStart').hidden===false,'official exam available');
ok(sunday.$('weeklyIntro').textContent.includes('第一周'),'first-week make-up clearly labeled');
sunday.w.document.querySelector('[data-tab="assessment"]').click();
ok(sunday.screen==='weeklyExam','bottom navigation enters weekly exam');
sunday.w.document.querySelector('[data-art-tab="assessment"]').click();
ok(sunday.screen==='weeklyExam','artwork hotzone enters weekly exam');
sunday.click('weeklyStart');
ok(sunday.w.state.weeklyExams['2026-11-15']?.questions.length===24,'Nov 22 stores first paper under original first-week key');
ok(sunday.w.state.weeklyExams['2026-11-15'].finishedAt===null,'start does not falsely mark completed');
ok(sunday.saves===1,'real paper saved once');
ok(sunday.$('goLearning').getAttribute('aria-disabled')==='true','daily learning visibly locked on assessment Sunday');
sunday.click('goLearning');
ok(sunday.alerts===1,'daily learning blocked at home entry');
sunday.click('lessonOne');sunday.click('lessonTwo');
ok(sunday.alerts===3,'both daily lesson buttons blocked');
sunday.w.v6MarkSubject(5,'数学');
ok(sunday.marked===0,'Sunday cannot accidentally complete daily lesson via iframe');
sunday.dom.window.close();
const nextSunday=boot('2026-11-29');
nextSunday.click('goAssessment');
nextSunday.click('weeklyStart');
ok(nextSunday.w.state.weeklyExams['2026-11-22']?.questions.length===24,'second paper is shifted to Nov 29');
nextSunday.dom.window.close();
const thirdSunday=boot('2026-12-06');
thirdSunday.click('goAssessment');thirdSunday.click('weeklyStart');
ok(thirdSunday.w.state.weeklyExams['2026-11-29']?.questions.length===24,'third paper is shifted to Dec 6');
thirdSunday.dom.window.close();
const weekday=boot('2026-11-23');
weekday.click('goLearning');
weekday.w.v6MarkSubject(5,'数学');
ok(weekday.alerts===0&&weekday.marked===1,'weekday learning remains available');
ok(weekday.$('goLearning').getAttribute('aria-disabled')==='false','weekday learning unlocked');
weekday.dom.window.close();
const monthEnd=boot('2026-11-30');
monthEnd.click('goLearning');
ok(monthEnd.alerts===1,'month-end assessment locks daily study');
ok(monthEnd.$('goLearning').getAttribute('aria-disabled')==='true','month-end daily button visibly locked');
monthEnd.w.v6MarkSubject(30,'语文');
ok(monthEnd.marked===0,'month-end assessment prevents daily completion');
monthEnd.dom.window.close();
ok(worker.includes("url.pathname.endsWith('/weekly-exam.js')"),'PWA fetches weekly handler fresh');
ok(worker.includes("url.pathname.endsWith('/weekly-paper-rules.js')"),'PWA also refreshes paper rules');
const index=fs.readFileSync(path.resolve(__dirname,'../v6/index.html'),'utf8')
const scripts=[...index.matchAll(/<script[^>]*src=["'](?:[.]\/)?(weekly-[a-z-]+[.]js)/g)].map(m=>m[1])
assert.deepEqual(scripts,['weekly-paper-rules.js','weekly-exam.js'])
const sixth=boot('2026-12-27')
sixth.click('goAssessment')
ok(sixth.screen==='weeklyExam'&&!sixth.$('weeklyStart').hidden&&sixth.$('weeklyIntro').textContent.includes('第 6 次'),'first round exam six is available')
sixth.click('weeklyStart')
ok(sixth.w.state.weeklyExams['2026-12-20']?.questions.length===24,'sixth exam uses approved 24 questions')
sixth.dom.window.close()
console.log('PASS '+checks+'/'+checks+' Sunday weekly exam deferral and daily classroom lock checks');
