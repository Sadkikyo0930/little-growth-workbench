/**
 * v6/r5/fragment-reconcile-bootstrap.mjs — RESUME-11 P0 缺陷候选修复（隔离候选，未合并）
 *
 * 缺陷（老板实机 7468292928 链）：V6 学习正常完成、金币正常增长，唯「我的车库」碎片固定 3 片。
 *
 * 根因定位（静态 + 端到端隔离测试 10/10 证据）：
 *   · 结算/概率/保底/幂等/跨日拒绝/车库读云端真值等节点本身正常（见
 *     tests/fragment-study-to-garage-e2e.test.mjs）。
 *   · 缺口在「入队触发」：现有 reward-hook.bootstrap() 只 resume 本地待处理队列，
 *     而入队只发生在 family-auto-sync 插入成功 / r5-bridge 服务端派生成功这两个瞬间。
 *     若学习记录由其他授权路径落库（另一台设备、往日补传、恢复导入、或入队那一刻
 *     页面被关闭/离线），本地队列为空，bootstrap 永远无东西可结算 → 碎片不增。
 *   · 现有 reconcileToday() 已具备「按服务端 pending_list 把真实未领取记录入队」的能力，
 *     但它只在 fragment-reward.html?reconcile=1 或 r5-bridge 往日补传确认路径被调用，
 *     不在常规页面启动链路里。
 *
 * 本模块做一件事：在 bootstrap 阶段先做一次「对账补领」（reconcileToday），
 * 有新入队再 resume。全程只把服务端确认存在且未领取的 record_id 入队，
 * 领取资格、概率(60%)、每日上限(2)、保底(5)、80% 闸门、成绩覆盖规则一律不改，
 * 也不本地发奖、不写生产数据。重复执行零写入。
 *
 * 用法：在 reward-hook.bootstrap() 之后（或页面启动脚本里）调用一次：
 *   import { bootstrapWithReconcile } from './r5/fragment-reconcile-bootstrap.mjs';
 *   bootstrapWithReconcile();
 */
import { reconcileToday, resumeRewardQueue } from './reward-hook.mjs';

let started = false;

/**
 * 幂等启动：对账补领 + 结算。返回结构化结果供隔离测试断言。
 * @param {{reconcileImpl?:Function, resumeImpl?:Function}} opts 可注入桩，便于测试
 */
export async function bootstrapWithReconcile(opts = {}) {
  if (started) return { status: 'ALREADY_STARTED' };
  started = true;
  const reconcile = opts.reconcileImpl || reconcileToday;
  const resume = opts.resumeImpl || resumeRewardQueue;
  let rec;
  try {
    rec = await reconcile();
  } catch (e) {
    return { status: 'RECONCILE_ERROR', error: String((e && e.code) || (e && e.message) || 'SERVER') };
  }
  if (!rec || String(rec.status) !== 'OK') {
    return { status: 'NO_RECONCILE', raw: rec && rec.status };
  }
  let settled = null;
  if (Number(rec.added) > 0) {
    try {
      settled = await resume();
    } catch (e) {
      settled = { status: 'RESUME_ERROR', error: String((e && e.code) || (e && e.message) || 'SERVER') };
    }
  }
  return { status: 'OK', added: Number(rec.added) || 0, unclaimed: Number(rec.unclaimed) || 0,
           settled: settled && settled.status, weekly: rec.weekly || null };
}

/** 仅供隔离测试重置幂等标志。 */
export function __resetForTest() { started = false; }

export default bootstrapWithReconcile;
