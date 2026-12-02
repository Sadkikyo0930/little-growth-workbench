# REWORK-07 / P0-2 evidence (isolated candidate)

- Emergency blocker fixed: hub click fabricating passed:true writeback removed (click only navigates, zero completion write).
- recordMakeupCompletion new contract: only real assessment submission accepted (type=assessment-submit, answers[], correct recomputed from answers, submittedAt); low-score/unsubmitted/field-mismatch/fabricated-pass all rejected with zero write; pass(>=80%) writes v6Course.subjects[orig-month-day][subject], idempotent best-score kept.
- Real state key growth-workbench-v6-adaptive-2 verified consistent; real entry v6/index.html does not recognize #day-XX anchor, makeup URL changed to runnable makeup-assessment.html?day=&subject=.
- transport actually wired into submit/restore flow (submitAndSync/restoreAndRender + page push/restore), not just exported; fail-closed when unconfigured.
- 80% gate / weekly best-of / score-overwrite rules unchanged; regression 9/9 PASS. Real-device/browser evidence=null.
