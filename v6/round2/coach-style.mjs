export const style=`
:host,#coach{display:block;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;--blue:#075ded;--ink:#101d37;--muted:#516078;--edge:#e3eaf4;--green:#087449;color:var(--ink);font-size:16px;line-height:1.55;-webkit-text-size-adjust:100%}
*{box-sizing:border-box}
.sheet{max-width:550px;margin:auto;background:white;overflow:hidden;box-shadow:0 7px 24px #254c8610;border-radius:20px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,h3,p{margin:0}h1,h2,h3,b,strong{font-weight:700}h1{font-size:1.54em;line-height:1.28}h2{font-size:1.26em;line-height:1.4}h3{font-size:1.11em}
p{margin-top:7px}button{margin:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:0;line-height:inherit;touch-action:manipulation;-webkit-tap-highlight-color:#dfedff;appearance:none}
button:focus-visible{outline:3px solid #5f96ec;outline-offset:-3px}button:active{opacity:.72}
svg{display:block;flex:none}.defs{width:0;height:0;position:absolute}
header,.row,.line,.weekline,.mini,.tabs,.switch,.stats,.trend{display:flex;align-items:center}
header{gap:10px;padding:13px 17px 8px;min-height:68px}header svg{width:48px;height:46px}
header small{margin-left:auto;color:#2469bb;font-size:.88em;white-space:nowrap}header .link{padding:7px 2px;font-size:1em}
.tabs{padding:0 10px;border-bottom:1px solid var(--edge)}
.tabs button{position:relative;flex:1;color:var(--muted);font-size:.97em;min-height:46px;font-weight:600}
.tabs [aria-current]{color:var(--blue);font-weight:700}
.tabs [aria-current]:after{content:"";position:absolute;bottom:0;left:17%;right:17%;height:4px;background:#1970ff;border-radius:5px}
.in,.guide{padding:0 18px}.guide>h3,.guide>h2{margin-top:20px}.guide p{color:var(--muted)}
.weekline,.row,.tight,.mini{justify-content:space-between;gap:8px}.weekline{padding:10px 2px 5px;color:var(--muted);font-size:.9em}
.weekline strong{color:var(--ink);font-size:1.08em}.weekline .link,.weekline span{min-width:52px;text-align:right}.weekline button:first-child{text-align:left}
.calendar,.switch{display:grid;gap:3px;grid-template-columns:repeat(7,minmax(0,1fr))}
.calendar button{padding:5px 0 7px;border-radius:12px;font-size:.84em;color:var(--muted);background:#f2f7ff}
.calendar em,.calendar b{display:block}.calendar b{font-size:1.37em;color:var(--ink)}.calendar em{font-size:.85em;font-style:normal;white-space:nowrap}
.calendar .sent em,.calendar .good em,.calendar .review em{color:#007544}.calendar .ongoing em{color:#0056c2}.calendar .warn em{color:#a3480f}
.calendar .unknown{background:#f6f7fb}.calendar [aria-current]{background:#1166ee}.calendar button[aria-current]>*{color:white}
.hero{background:linear-gradient(116deg,#0455ea,#2584ff);color:white;position:relative;min-height:106px;margin:16px 16px 0;padding:18px 30% 16px 17px;border-radius:18px;overflow:hidden}
.hero h2{font-size:1.29em;position:relative}.hero p{text-wrap:pretty;font-size:.94em;position:relative;line-height:1.52;margin-top:6px}.hero svg{position:absolute;right:5px;top:50%;transform:translateY(-50%);width:29%}
.stats,.trend{margin:17px 0 12px;justify-content:space-evenly;text-align:center}.stats div,.trend div{flex:1;line-height:1.45}.stats div+div,.trend div+div{border-left:1px solid #d5e2f6}
.stats b,.trend b{display:block;color:var(--blue);font-size:1.43em}.stats span,.trend span{color:var(--muted);font-size:.86em}
.row{margin:21px 0 6px}.muted,.desc,small,.minor,.small{color:var(--muted)}.minor,.small,small{font-size:.875em}.minor{flex:none}
.line{gap:8px;min-width:0}.line strong{font-size:1.06em}.line svg{width:30px;height:30px}.line small,.state{flex:none}.line b{min-width:0;text-align:left}
.item,.mini{width:100%;text-align:left;border-bottom:1px solid var(--edge);padding:13px 0;overflow-wrap:anywhere}
.item{display:block}.desc,.txt{display:block;font-size:.95em;margin-top:6px}.txt{margin-bottom:6px;white-space:pre-line}.box h3{white-space:pre-line}.box p{white-space:pre-line}.feature .link,.item>.link{display:block;margin-top:5px}
.mini{font-size:.96em}.mini span:last-child{text-align:right}.mini[aria-current]{background:#eff6ff;padding-inline:5px}
.link{color:var(--blue);font-size:.94em;font-weight:600}.row .link,.weekline .link,.in>button.link{min-height:33px;font-size:1em}
.ok{color:#087449}.warn{color:#ad4516}.banner{padding:12px 17px;background:#fff5e9}
.call,.band,.box,.blank{padding:16px 15px;border-radius:16px;background:#eff6ff;margin:16px 0 8px}
.call .line{gap:6px}.call p,.band p{color:#314f74;font-size:.94em}.call button{margin-top:11px}.box{background:#f6f9fc}.blank{color:var(--muted);font-size:.93em}
.btn{display:block;width:100%;background:#1264ed;border-radius:12px;padding:11px 9px;color:white;text-align:center;margin-top:15px;font-weight:600}
.btn.soft{background:#e8f2ff;color:#0754c9}.switch{display:flex;align-items:stretch;gap:3px;background:#f2f6fc;padding:4px;margin:14px 0;border-radius:12px}
.switch button{flex:1 1 auto;font-size:.88em;color:#435871;border-radius:9px;padding:7px 1px;line-height:1.45}
.switch [aria-current]{background:white;box-shadow:0 2px 5px #24498118;color:#075ded;font-weight:700}
.state,.subscore{background:#edf1f8;padding:3px 8px;border-radius:8px;color:#52627d;font-size:.85em}.state.watch{background:#ffefd9;color:#a34609}
.state.ready{background:#e1f8ec;color:#097545}.state.gather,.subscore{background:#e8f2ff;color:#145dbb}
.scores{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.responses{display:grid;gap:7px;margin:12px 0}.responses span{background:white;display:flex;gap:10px;justify-content:space-between;padding:8px 11px;border-radius:9px}.responses b{max-width:66%;text-align:right}
footer{font-size:.84em;color:#586987;text-align:center;padding:21px 15px calc(23px + env(safe-area-inset-bottom,0px))}
footer .btn{margin:0 0 18px;font-size:1.14em}
@media(max-width:370px){.in{padding:0 12px}.hero{margin:12px 10px 0;padding-left:13px}.calendar{gap:2px}.calendar em{font-size:10px}.tabs button,.switch button{font-size:13px}.switch{gap:1px}.band{padding:13px 9px}.band .stats span{font-size:12px}h1{font-size:1.37em}header{gap:6px;padding-inline:12px}.stats b{font-size:1.26em}.hero h2{font-size:1.15em}.hero p{text-wrap:pretty;font-size:.87em}.item{font-size:.96em}}
`
