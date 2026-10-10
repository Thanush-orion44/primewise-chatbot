/** All styles live inside the shadow root, so the WordPress theme can't leak in and we can't leak out. */
export const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.pf { --p: var(--pf-primary, #5b3df5); --on-p: var(--pf-on-primary, #fff);
  --bg: #fff; --fg: #1a1a2e; --muted: #64647a; --line: #e4e4ee; --bot: #f3f3f9;
  font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--fg); }
.launcher { position: fixed; bottom: 20px; z-index: 2147483000; width: 56px; height: 56px; border-radius: 50%;
  border: 0; cursor: pointer; background: var(--p); color: var(--on-p); display: grid; place-items: center;
  box-shadow: 0 6px 24px rgba(0,0,0,.25); transition: transform .15s; }
.launcher:hover { transform: scale(1.06); }
.launcher:focus-visible, .btn:focus-visible, .x:focus-visible, .send:focus-visible, input:focus-visible,
select:focus-visible, textarea:focus-visible { outline: 3px solid color-mix(in srgb, var(--p) 55%, white); outline-offset: 2px; }
.right .launcher, .right .panel { right: 20px; } .left .launcher, .left .panel { left: 20px; }
.panel { position: fixed; bottom: 88px; z-index: 2147483000; width: 380px; height: min(640px, calc(100vh - 110px));
  background: var(--bg); border-radius: 16px; box-shadow: 0 12px 48px rgba(0,0,0,.28); display: none; flex-direction: column; overflow: hidden; }
.panel.open { display: flex; animation: rise .18s ease-out; }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { .panel.open { animation: none; } .launcher { transition: none; } }
@media (max-width: 480px) { .panel { inset: 0 !important; width: auto; height: auto; border-radius: 0; } }
.head { background: var(--p); color: var(--on-p); padding: 14px 16px; display: flex; align-items: center; gap: 10px; }
.head .t { flex: 1; } .head b { display: block; font-size: 15px; } .head small { opacity: .85; }
.x { background: transparent; border: 0; color: inherit; cursor: pointer; padding: 6px; border-radius: 8px; display: grid; }
.log { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; scroll-behavior: smooth; }
.msg { max-width: 88%; padding: 9px 12px; border-radius: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.bot { background: var(--bot); border-bottom-left-radius: 4px; align-self: flex-start; }
.me { background: var(--p); color: var(--on-p); border-bottom-right-radius: 4px; align-self: flex-end; }
.turn { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.btns { display: flex; flex-wrap: wrap; gap: 6px; }
.btn { font: inherit; cursor: pointer; border-radius: 999px; padding: 7px 13px; border: 1px solid var(--p); background: var(--bg);
  color: var(--p); text-decoration: none; display: inline-block; }
.btn.primary { background: var(--p); color: var(--on-p); }
.btn:hover { filter: brightness(.95); }
.turn.used .btn, .turn.used form { opacity: .5; pointer-events: none; }
.card { border: 1px solid var(--line); border-radius: 12px; padding: 12px; background: var(--bg); width: 100%; display: flex; flex-direction: column; gap: 6px; }
.card h4 { margin: 0; font-size: 15px; } .card .sub { color: var(--muted); font-size: 13px; }
.card .price { font-weight: 700; font-size: 16px; } .card ul { margin: 0; padding-left: 18px; font-size: 13px; }
.badge { align-self: flex-start; font-size: 11px; font-weight: 600; background: color-mix(in srgb, var(--p) 14%, white); color: var(--p); padding: 2px 8px; border-radius: 999px; }
form.f { width: 100%; border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 9px; }
form.f h4 { margin: 0; font-size: 15px; }
label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: var(--muted); }
label.chk { flex-direction: row; gap: 8px; align-items: flex-start; color: var(--fg); }
input, select, textarea { font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; color: var(--fg); background: #fff; width: 100%; }
input[type=checkbox] { width: auto; margin-top: 3px; }
.err { color: #b3261e; font-size: 12px; } .notice { font-size: 12px; color: var(--muted); }
.hp { position: absolute; left: -9999px; height: 0; overflow: hidden; }
.dots { display: inline-flex; gap: 4px; padding: 4px 0; } .dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); animation: b 1s infinite; }
.dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes b { 0%, 60%, 100% { opacity: .25; } 30% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: .6; } }
.foot { border-top: 1px solid var(--line); padding: 10px; display: flex; gap: 8px; }
.foot input { flex: 1; border-radius: 999px; padding: 9px 14px; }
.send { border: 0; background: var(--p); color: var(--on-p); border-radius: 50%; width: 38px; height: 38px; cursor: pointer; display: grid; place-items: center; }
.send:disabled { opacity: .5; cursor: default; }
.fine { text-align: center; font-size: 11px; color: var(--muted); padding: 0 10px 8px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;
