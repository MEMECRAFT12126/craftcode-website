// CraftCode website: serves the built landing page and answers the Discord verification callback.
//
// Discord sends users back to `/` with `?code=...&state=...`. This process exchanges the
// code for a token, reads the account id and grants the "Verificado" role, so a single
// "authorize" click is the whole verification. The account panel uses PostgreSQL; Render
// starts this server with `node server.mjs`.

import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createAccountService } from "./account.mjs"

const here = fileURLToPath(new URL(".", import.meta.url))
const dist = path.join(here, "dist")

// Non-secret values carry a default so the service works even when Render did not
// apply render.yaml (a service created by hand, not from the blueprint). They are all
// public identifiers: they travel in the authorize URL and in the guild's role list.
const CLIENT_ID = process.env.DISCORD_CLIENT_ID ?? "1582052031005204603"
const GUILD_ID = process.env.DISCORD_GUILD_ID ?? "1582045372056997930"
const VERIFIED_ROLE_ID = process.env.DISCORD_VERIFIED_ROLE_ID ?? "1582603481397723216"
const REDIRECT_URI =
  process.env.DISCORD_REDIRECT_URI ?? "https://craftcode-website.onrender.com/"
// These two are secrets and never defaulted: without them verification stays off
// instead of running with a half-configured account.
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN
const STATE_COOKIE = "cc_verify_state"
const STATE_MAX_AGE = 600

// Key management. Only the operator's Discord account may read or write the provider
// keys; the gateway fetches them through /sync/keys using SYNC_TOKEN so it can refresh
// Config/.env without exposing the values to anyone else.
const OWNER_USERNAME = (process.env.DISCORD_OWNER_USERNAME ?? "memecraft.").toLowerCase()
const SYNC_TOKEN = process.env.CRAFTCODE_SYNC_TOKEN
const KEYS_FILE = path.join(here, "keys.json")
const ADMIN_COOKIE = "cc_admin"
const KEY_NAMES = [
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "NVIDIA_API_KEY",
  "MISTRAL_API_KEY",
  "CRAFTCODE_API_KEY",
]

// CraftAuth panel. Keys arrive masked (prefix + last4) and are only written, never
// read back, so a secret never reaches the browser twice.
const CRAFTAUTH_PANEL = `<!DOCTYPE html>
<html lang="es"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>CraftAuth · CraftCode</title>
<style>
:root{
  --bg:#f5f5fa; --surface:#ffffff; --border:#e3e3ee;
  --text:#17171f; --text-dim:#6c6c80;
  --accent:#6552f5; --accent-soft:#6552f51a;
  --danger:#e5484d; --danger-soft:#e5484d1a;
  --success:#2f9e62; --success-soft:#2f9e621a;
  --radius:12px;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  color-scheme:light;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:#0e0e14; --surface:#17171f; --border:#2a2a36;
    --text:#f0f0f6; --text-dim:#92929f;
    --accent:#8b7bff; --accent-soft:#8b7bff26;
    --danger-soft:#e5484d26; --success-soft:#2f9e6226;
    color-scheme:dark;
  }
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font-family:var(--sans);background:var(--bg);color:var(--text);
     padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
button,input{font-family:inherit;font-size:14px}
h3{margin:0 0 4px}
p{line-height:1.5}
.muted{color:var(--text-dim)}
.small{font-size:12px}

.shell{max-width:960px;margin:0 auto;padding:24px;animation:fadeIn .4s ease both}
.topbar{display:flex;justify-content:space-between;align-items:center;padding-bottom:18px;
  border-bottom:1px solid var(--border);margin-bottom:22px}
.brand{font-weight:700;font-size:17px;display:flex;align-items:center;gap:9px}
.brand .logo{width:26px;height:26px;border-radius:7px;background:linear-gradient(135deg,var(--accent),#22c55e);
  display:grid;place-items:center;color:#fff;font-size:14px}
.user-chip{display:flex;align-items:center;gap:10px;color:var(--text-dim);font-size:13px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:22px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  padding:16px;text-align:center;animation:fadeUp .4s ease both}
.stat .num{font-size:26px;font-weight:700;display:block}
.stat .num.ok{color:var(--success)}
.stat .num.warn{color:#f59e0b}
.stat .lbl{font-size:12px;color:var(--text-dim)}
.stats .stat:nth-child(1){animation-delay:.02s}
.stats .stat:nth-child(2){animation-delay:.07s}
.stats .stat:nth-child(3){animation-delay:.12s}

.keys{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}
.key-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  padding:16px;display:flex;flex-direction:column;gap:10px;animation:fadeUp .4s ease both;
  transition:transform .2s ease,box-shadow .2s ease}
.key-card:hover{transform:translateY(-3px);box-shadow:0 14px 34px -16px rgba(0,0,0,.28)}
.key-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}
.key-name{font-weight:600}
.key-code{font-family:var(--mono);font-size:12px;color:var(--text-dim);margin-top:4px;word-break:break-all}
.badge{font-size:11px;padding:3px 9px;border-radius:999px;font-weight:700;white-space:nowrap}
.badge.active{background:var(--success-soft);color:var(--success)}
.badge.empty{background:#f59e0b1a;color:#f59e0b}
.key-bottom{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:2px}
.actions{display:flex;gap:8px}
.btn{padding:8px 14px;border-radius:8px;border:1px solid transparent;cursor:pointer;font-weight:600;
  transition:transform .15s ease,filter .15s ease,box-shadow .15s ease}
.btn:hover{transform:translateY(-1px);filter:brightness(1.08)}
.btn:active{transform:translateY(0) scale(.96)}
.btn.primary{background:var(--accent);color:#fff}
.btn.primary:hover{box-shadow:0 8px 22px -8px var(--accent)}
.btn.ghost{background:transparent;border-color:var(--border);color:var(--text)}
.btn.sm{padding:6px 10px;font-size:12px}

.overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;
  justify-content:center;padding:20px;z-index:50;animation:fadeIn .2s ease both}
.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  padding:24px;width:100%;max-width:440px;max-height:85vh;overflow-y:auto;
  animation:panelIn .25s cubic-bezier(.19,1,.22,1) both;box-shadow:0 24px 60px -24px rgba(0,0,0,.35)}
.panel-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
.field{margin-bottom:14px}
.field label{display:block;font-size:12px;color:var(--text-dim);margin-bottom:5px;font-weight:600}
.field input{width:100%;padding:10px 12px;border:1px solid var(--border);border-radius:8px;
  background:var(--bg);color:var(--text);font-family:var(--mono);font-size:13px}
.field input:focus{outline:2px solid var(--accent);outline-offset:1px}
.alert{background:var(--danger-soft);color:var(--danger);padding:10px 12px;border-radius:8px;
  font-size:13px;margin-bottom:12px}

.bg-anim{position:fixed;inset:0;overflow:hidden;z-index:0;pointer-events:none}
.bg-anim .blob{position:absolute;border-radius:50%;filter:blur(70px);opacity:.30;will-change:transform}
.bg-anim .b1{width:420px;height:420px;background:var(--accent);top:-120px;left:-100px;animation:float1 18s ease-in-out infinite alternate}
.bg-anim .b2{width:380px;height:380px;background:#22c55e;bottom:-140px;right:-80px;animation:float2 22s ease-in-out infinite alternate}
.bg-anim .b3{width:300px;height:300px;background:#e5484d;top:45%;left:62%;animation:float3 26s ease-in-out infinite alternate}
#app{position:relative;z-index:1}
@keyframes float1{from{transform:translate(0,0) scale(1)}to{transform:translate(60px,80px) scale(1.15)}}
@keyframes float2{from{transform:translate(0,0) scale(1)}to{transform:translate(-50px,-60px) scale(1.1)}}
@keyframes float3{from{transform:translate(0,0) scale(1)}to{transform:translate(-80px,40px) scale(.9)}}
@keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes panelIn{from{opacity:0;transform:scale(.94) translateY(6px)}to{opacity:1;transform:scale(1) translateY(0)}}
.key-card:nth-child(1){animation-delay:.02s}
.key-card:nth-child(2){animation-delay:.06s}
.key-card:nth-child(3){animation-delay:.10s}
.key-card:nth-child(4){animation-delay:.14s}
.key-card:nth-child(5){animation-delay:.18s}

#toast-root{position:fixed;bottom:calc(20px + env(safe-area-inset-bottom,0px));right:20px;
  display:flex;flex-direction:column;gap:8px;z-index:100;pointer-events:none}
.toast{pointer-events:auto;padding:10px 16px;border-radius:8px;background:var(--surface);
  border:1px solid var(--border);color:var(--text);font-size:13px;font-weight:600;
  box-shadow:0 10px 30px -12px rgba(0,0,0,.35);animation:toastIn .25s ease both,toastOut .25s ease 2.3s both}
.toast.success{border-color:var(--success);color:var(--success)}
.toast.error{border-color:var(--danger);color:var(--danger)}
@keyframes toastIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@keyframes toastOut{to{opacity:0;transform:translateY(-6px)}}
@media (max-width:480px){#toast-root{left:20px;right:20px}}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.bg-anim .blob{animation:none!important}}
</style></head>
<body>
<div class="bg-anim" aria-hidden="true"><span class="blob b1"></span><span class="blob b2"></span><span class="blob b3"></span></div>
<div id="app"></div>
<div id="toast-root" aria-live="polite"></div>
<script>
var PROVIDERS = [
  {name:"OPENROUTER_API_KEY", label:"WiFi OpenRouter", model:"nvidia/nemotron-3.5-lightning:free", color:"#6552f5"},
  {name:"GROQ_API_KEY", label:"WiFi Groq", model:"openai/gpt-oss-20b", color:"#22c55e"},
  {name:"NVIDIA_API_KEY", label:"WiFi NVIDIA", model:"poolside/laguna-xs-2.1", color:"#f59e0b"},
  {name:"MISTRAL_API_KEY", label:"WiFi Mistral", model:"codestral-2508", color:"#06b6d4"},
  {name:"CRAFTCODE_API_KEY", label:"Acceso local CraftCode", model:"todos los modelos", color:"#e5484d"}
];
var state = {keys:{}, edit:null, modalError:"", toasts:[]};
var USER = "__USER__";

function escapeHtml(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&','<':'<','>':'>','"':'"',"'":'''}[c];});}
function showToast(msg,type){
  var id = Math.random().toString(36).slice(2,8);
  state.toasts.push({id:id,msg:msg,type:type||'info'});
  renderToasts();
  setTimeout(function(){state.toasts = state.toasts.filter(function(t){return t.id!==id;}); renderToasts();},2600);
}
function renderToasts(){
  var root = document.getElementById('toast-root');
  if(!root) return;
  root.innerHTML = state.toasts.map(function(t){
    return '<div class="toast ' + t.type + '">' + escapeHtml(t.msg) + '</div>';
  }).join('');
}
function mask(value){
  if(!value) return '';
  if(value.length <= 12) return value.slice(0,4) + '••••';
  return value.slice(0,10) + '••••••••••' + value.slice(-4);
}
function render(){
  var keys = state.keys;
  var total = PROVIDERS.length;
  var configured = PROVIDERS.filter(function(p){return keys[p.name];}).length;
  var pending = total - configured;
  var cards = PROVIDERS.map(function(p){
    var value = keys[p.name];
    return '<div class="key-card">'
      + '<div class="key-top"><div>'
      + '<div class="key-name">' + escapeHtml(p.label) + '</div>'
      + '<div class="key-code">' + (value ? mask(value) : 'sin configurar') + '</div>'
      + '</div>'
      + '<span class="badge ' + (value ? 'active' : 'empty') + '">' + (value ? 'Activa' : 'Vacía') + '</span></div>'
      + '<div class="key-bottom"><span class="muted small">' + escapeHtml(p.model) + '</span>'
      + '<div class="actions"><button class="btn ghost sm" data-edit="' + p.name + '">Editar</button></div></div>'
      + '</div>';
  }).join('');
  var modal = '';
  if(state.edit){
    var current = state.keys[state.edit] || '';
    modal = '<div class="overlay" data-close="1"><div class="panel">'
      + '<h3>Editar clave</h3>'
      + '<p class="muted small" id="edit-name">' + escapeHtml(state.edit) + '</p>'
      + '<div class="field" style="margin-top:14px"><label>Valor (vacío para borrarla)</label>'
      + '<input id="in-key" value="" placeholder="' + (current ? 'guardada: ' + mask(current) : 'sin clave') + '" autocomplete="off"></div>'
      + (state.modalError ? '<div class="alert">' + escapeHtml(state.modalError) + '</div>' : '')
      + '<div class="panel-actions">'
      + '<button class="btn ghost" data-action="close">Cancelar</button>'
      + '<button class="btn primary" id="btn-save">Guardar</button>'
      + '</div></div></div>';
  }
  document.getElementById('app').innerHTML = '<div class="shell">'
    + '<header class="topbar"><div class="brand"><span class="logo">🔐</span><span>CraftAuth</span></div>'
    + '<div class="user-chip"><span>' + escapeHtml(USER) + '</span>'
    + '<a class="btn ghost sm" href="/admin/logout" style="text-decoration:none">Salir</a></div></header>'
    + '<section class="stats">'
    + '<div class="stat"><span class="num">' + total + '</span><span class="lbl">Proveedores</span></div>'
    + '<div class="stat"><span class="num ok">' + configured + '</span><span class="lbl">Configuradas</span></div>'
    + '<div class="stat"><span class="num warn">' + pending + '</span><span class="lbl">Pendientes</span></div>'
    + '</section>'
    + '<section class="keys">' + cards + '</section>'
    + '</div>' + modal;
  bindEvents();
}
function bindEvents(){
  document.querySelectorAll('[data-edit]').forEach(function(b){
    b.onclick = function(){ state.edit = b.dataset.edit; state.modalError = ''; render(); };
  });
  document.querySelectorAll('[data-action="close"]').forEach(function(b){
    b.onclick = function(){ state.edit = null; render(); };
  });
  document.querySelectorAll('.overlay[data-close]').forEach(function(o){
    o.onclick = function(){ state.edit = null; render(); };
  });
  var save = document.getElementById('btn-save');
  if(save) save.onclick = saveKey;
}
async function saveKey(){
  var name = state.edit;
  var value = document.getElementById('in-key').value.trim();
  var body = {};
  if(value) body[name] = value;
  save.disabled = true; save.textContent = 'Guardando...';
  var response = await fetch('/admin/api/keys', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
  }).catch(function(){ return {ok:false}; });
  save.disabled = false; save.textContent = 'Guardar';
  if(response.ok){
    state.edit = null;
    if(value) state.keys[name] = value;
    render();
    showToast(value ? 'Clave guardada. El gateway la tomará en ~5 min.' : 'Clave borrada.', 'success');
  } else {
    state.modalError = 'No se pudo guardar.';
    render();
  }
}
document.addEventListener('keydown', function(e){
  if(e.key === 'Escape' && state.edit){ state.edit = null; render(); }
});
fetch('/admin/api/keys').then(function(r){return r.json();}).then(function(data){
  state.keys = data || {};
  render();
}).catch(function(){
  state.keys = {};
  render();
});
</script>
</body></html>`

const adminSessions = new Set()

// CraftAuth: the operator's panel. Login through Discord, then the provider keys as
// cards with masked values. The design follows the CraftCode visual system: light/dark
// from the OS, animated background, cards and modals.
const CRAFTAUTH_LOGIN = `<!DOCTYPE html>
<html lang="es"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>CraftAuth · CraftCode</title>
<style>
:root{
  --bg:#f5f5fa; --surface:#ffffff; --border:#e3e3ee;
  --text:#17171f; --text-dim:#6c6c80;
  --accent:#6552f5; --accent-soft:#6552f51a;
  --danger:#e5484d; --success:#2f9e62;
  --radius:12px;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  color-scheme:light;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:#0e0e14; --surface:#17171f; --border:#2a2a36;
    --text:#f0f0f6; --text-dim:#92929f;
    --accent:#8b7bff; --accent-soft:#8b7bff26;
    color-scheme:dark;
  }
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font-family:var(--sans);background:var(--bg);color:var(--text);
     padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
button,input{font-family:inherit;font-size:14px}
p{line-height:1.5}
.muted{color:var(--text-dim)}
.small{font-size:12px}

.auth-wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px}
.auth-card{width:100%;max-width:400px;background:var(--surface);border:1px solid var(--border);
  border-radius:var(--radius);padding:32px;box-shadow:0 20px 60px -24px rgba(0,0,0,.3);
  animation:fadeUp .5s ease both}
.brand{font-weight:700;font-size:22px;display:flex;align-items:center;gap:10px}
.brand .logo{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,var(--accent),#22c55e);
  display:grid;place-items:center;color:#fff;font-size:16px}
.brand-sub{margin:14px 0 24px;font-size:14px}
.hint{font-size:12px;color:var(--text-dim);margin-top:20px;line-height:1.6}
.discord-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;
  background:#5865f2;color:#fff;border:0;padding:13px;border-radius:10px;font-weight:600;
  font-size:15px;cursor:pointer;text-decoration:none;transition:transform .15s ease,filter .15s ease}
.discord-btn:hover{transform:translateY(-1px);filter:brightness(1.08)}
.discord-btn:active{transform:translateY(0) scale(.98)}
.discord-btn svg{width:20px;height:20px;fill:currentColor}
.features{margin-top:24px;padding-top:20px;border-top:1px solid var(--border);display:grid;gap:8px}
.feature{display:flex;align-items:center;gap:9px;font-size:13px;color:var(--text-dim)}
.feature .dot{width:7px;height:7px;border-radius:50%;background:var(--success);flex:none}

.bg-anim{position:fixed;inset:0;overflow:hidden;z-index:0;pointer-events:none}
.bg-anim .blob{position:absolute;border-radius:50%;filter:blur(70px);opacity:.30;will-change:transform}
.bg-anim .b1{width:420px;height:420px;background:var(--accent);top:-120px;left:-100px;animation:float1 18s ease-in-out infinite alternate}
.bg-anim .b2{width:380px;height:380px;background:#22c55e;bottom:-140px;right:-80px;animation:float2 22s ease-in-out infinite alternate}
.bg-anim .b3{width:300px;height:300px;background:#e5484d;top:45%;left:62%;animation:float3 26s ease-in-out infinite alternate}
#app{position:relative;z-index:1}
@keyframes float1{from{transform:translate(0,0) scale(1)}to{transform:translate(60px,80px) scale(1.15)}}
@keyframes float2{from{transform:translate(0,0) scale(1)}to{transform:translate(-50px,-60px) scale(1.1)}}
@keyframes float3{from{transform:translate(0,0) scale(1)}to{transform:translate(-80px,40px) scale(.9)}}
@keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
</style></head>
<body>
<div class="bg-anim" aria-hidden="true"><span class="blob b1"></span><span class="blob b2"></span><span class="blob b3"></span></div>
<div id="app">
  <div class="auth-wrap">
    <div class="auth-card">
      <div class="brand"><span class="logo">🔐</span><span>CraftAuth</span></div>
      <p class="brand-sub muted">Gestiona el acceso y las claves de proveedores de tu servidor CraftCode.</p>
      <a class="discord-btn" href="/admin/login">
        <svg viewBox="0 0 24 24"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.947 2.418-2.157 2.418z"/></svg>
        Iniciar sesión con Discord
      </a>
      <div class="features">
        <div class="feature"><span class="dot"></span>Claves de OpenRouter, Groq, NVIDIA y Mistral</div>
        <div class="feature"><span class="dot"></span>Clave local de CraftCode para los usuarios</div>
        <div class="feature"><span class="dot"></span>Solo el operador del servidor puede entrar</div>
      </div>
      <p class="hint">Las claves se guardan cifradas en el servidor y se sincronizan solas al gateway cada 5 minutos.</p>
    </div>
  </div>
</div>
</body></html>`

async function readKeys() {
  try {
    return JSON.parse(await readFile(KEYS_FILE, "utf8"))
  } catch {
    return {}
  }
}

async function writeKeys(keys) {
  const { writeFile } = await import("node:fs/promises")
  await writeFile(KEYS_FILE, JSON.stringify(keys, null, 2))
}

async function adminUser(request) {
  const session = readCookie(request.headers.cookie ?? "", ADMIN_COOKIE)
  if (!adminSessions.has(session)) return null
  const me = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bot ${BOT_TOKEN}` },
  }).catch(() => null)
  if (!me || !me.ok) return null
  const user = await me.json()
  return user.username.toLowerCase() === OWNER_USERNAME ? user : null
}

function adminCookie(value) {
  return `${ADMIN_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${
    REDIRECT_URI.startsWith("https://") ? "; Secure" : ""
  }; Max-Age=86400`
}

const configured = Boolean(CLIENT_ID && CLIENT_SECRET && BOT_TOKEN && GUILD_ID && VERIFIED_ROLE_ID)

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".webmanifest", "application/manifest+json"],
  [".zip", "application/zip"],
  [".exe", "application/octet-stream"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
])

function readCookie(header, name) {
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=")
    if (key === name) return decodeURIComponent(rest.join("="))
  }
  return ""
}

function stateCookie(value) {
  const secure = REDIRECT_URI.startsWith("https://")
  return `${STATE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${
    secure ? "; Secure" : ""
  }; Max-Age=${STATE_MAX_AGE}`
}

function page(title, text, status = 200) {
  // html() answers {status, page}; response.end() needs the string itself.
  return html(title, { mark: "🔐", text }, status).page
}

function html(title, body, status = 200) {
  const page = `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} - CraftCode</title>
<style>
 :root{color-scheme:dark}
 body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d10;color:#e6e8eb;
      font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}
 .card{max-width:32rem;text-align:center;border:1px solid #1f2429;border-radius:16px;padding:40px 32px;background:#11151a}
 .mark{font-size:44px;line-height:1}
 h1{margin:16px 0 8px;font-size:22px}
 p{margin:0;color:#9aa4ae}
 a{color:#2ecc71;text-decoration:none;font-weight:600}
</style>
<body><div class="card"><div class="mark">${body.mark}</div><h1>${title}</h1><p>${body.text}</p></div>`
  return { status, page }
}

async function sendDiscordExchange(code) {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
  })
  const response = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!response.ok) {
    const detail = await response.text()
    return { ok: false, detail: `token exchange failed (${response.status})` , raw: detail }
  }
  const token = await response.json()

  const me = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  })
  if (!me.ok) return { ok: false, detail: `could not read the account (${me.status})` }
  const user = await me.json()

  const grant = await fetch(
    `https://discord.com/api/guilds/${GUILD_ID}/members/${user.id}/roles/${VERIFIED_ROLE_ID}`,
    { method: "PUT", headers: { Authorization: `Bot ${BOT_TOKEN}` } },
  )
  if (grant.status === 204) {
    await joinNetwork(token.access_token, user.id)
    return { ok: true, user }
  }
  if (grant.status === 404) return { ok: false, user, detail: "not a member of this server yet" }
  return { ok: false, user, detail: `could not assign the role (${grant.status})` }
}

// Adds the verified user to the other servers of the network. The bot must already be in
// each guild with Manage Server; a guild that refuses the join is skipped instead of
// failing a verification that already succeeded.
const NETWORK_GUILDS = (process.env.DISCORD_NETWORK_GUILDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean)

async function joinNetwork(accessToken, userId) {
  for (const guildId of NETWORK_GUILDS) {
    try {
      await fetch(`https://discord.com/api/guilds/${guildId}/members/${userId}`, {
        method: "PUT",
        headers: { Authorization: `Bot ${BOT_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access_token: accessToken }),
      })
    } catch {
      continue
    }
  }
}

function handleVerify(url, headers) {
  if (!configured) {
    return {
      ...html("Verificación no configurada", {
        mark: "⚠️",
        text: 'Faltan las variables de entorno de Discord en Render. Añade <a href="#">DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID y DISCORD_VERIFIED_ROLE_ID</a>.',
      }, 503),
      headers: { "content-type": "text/html; charset=utf-8" },
    }
  }

  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  const expected = readCookie(headers.cookie ?? "", STATE_COOKIE)

  if (!code || !state || !expected) {
    return {
      ...html("Enlace incompleto", { mark: "🔗", text: "Vuelve a pulsar el botón de verificación en el servidor de Discord." }, 400),
      headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
    }
  }

  const matches =
    state.length === expected.length &&
    timingSafeEqual(Buffer.from(state), Buffer.from(expected))
  if (!matches) {
    return {
      ...html("Verificación caducada", { mark: "⏳", text: "El enlace expiró o se abrió en otra pestaña. Vulve a pulsar el botón." }, 400),
      headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
    }
  }

  return {
    pending: true,
    headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
  }
}

function handleStart(headers) {
  const state = randomBytes(16).toString("hex")
  const authorize = new URL("https://discord.com/oauth2/authorize")
  authorize.search = new URLSearchParams({
    client_id: CLIENT_ID ?? "",
    response_type: "code",
    // identify grants the role; guilds.join lets the bot add the user to the other
    // servers of the network once DISCORD_NETWORK_GUILDS lists their ids.
    scope: "identify guilds.join guilds",
    state,
    redirect_uri: REDIRECT_URI,
    prompt: "none",
  })
  return {
    status: 302,
    headers: { location: authorize.toString(), "set-cookie": stateCookie(state) },
  }
}

async function serveStatic(pathname) {
  const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "")
  const target = path.join(dist, safe)
  if (!target.startsWith(dist)) return null
  try {
    const info = await stat(target)
    if (info.isDirectory()) return null
    const body = await readFile(target)
    return {
      status: 200,
      headers: {
        "content-type": MIME.get(path.extname(target).toLowerCase()) ?? "application/octet-stream",
        "content-length": String(body.length),
      },
      body,
    }
  } catch {
    return null
  }
}

const account = createAccountService()

async function readJsonBody(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 8_192) return undefined
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
  } catch {
    return undefined
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost")
  const body =
    request.method === "POST" && (url.pathname === "/api/machines/link" || url.pathname.startsWith("/api/machines/"))
      ? await readJsonBody(request)
      : undefined
  const accountResponse = await account.handle({ method: request.method ?? "GET", url, headers: request.headers, body })
  if (accountResponse) {
    response.writeHead(accountResponse.status, accountResponse.headers)
    response.end(accountResponse.body)
    return
  }

  if (url.pathname === "/admin/logout") {
    response.writeHead(302, { "set-cookie": `${ADMIN_COOKIE}=; HttpOnly; Max-Age=0`, location: "/admin" })
    response.end()
    return
  }

  if (url.pathname === "/admin/login" && !url.searchParams.has("code")) {
    const state = randomBytes(16).toString("hex")
    adminSessions.add(state)
    const authorize = new URL("https://discord.com/oauth2/authorize")
    authorize.search = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: "code",
      scope: "identify",
      state,
      redirect_uri: REDIRECT_URI,
    })
    response.writeHead(302, {
      location: authorize.toString(),
      "set-cookie": adminCookie(state),
    })
    response.end()
    return
  }

  // Discord always redirects to the root URL, so both the verification and the admin
// login land on `/?code=...`. The state tells them apart: an admin login registered
// its state in adminSessions at /admin/login.
async function handleAdminCallback(code, response) {
    const token = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
      }),
    }).catch(() => null)

    if (!token || !token.ok) {
      // Discord answers invalid_client when the credentials are wrong (the secret is
      // missing or stale in Render) and invalid_grant when only the code is bad (expired,
      // already used, or a stale URL from history). They need different fixes, so the
      // server says which one instead of a single generic message.
      const detail = token ? await token.text().catch(() => "") : "no response"
      const kind = detail.includes("invalid_client")
        ? "credentials"
        : detail.includes("invalid_grant") || detail.includes("invalid")
        ? "code"
        : "unknown"
      console.log("admin oauth failed:", token ? token.status : "network", detail.slice(0, 200))

      const messages = {
        credentials: {
          title: "El secreto de la aplicación no es válido",
          text:
            "Render tiene un DISCORD_CLIENT_SECRET incorrecto o vacío. " +
            "Genera uno nuevo en el Developer Portal (OAuth2 → Reset Secret) y pégalo en Render.",
        },
        code: {
          title: "El enlace ya no sirve",
          text:
            "Ese código de Discord ya expiró o ya se usó (los códigos son de un solo uso). " +
            "Vuelve a /craftauth y pulsa Iniciar sesión otra vez; no recargues una URL antigua.",
        },
        unknown: {
          title: "No se pudo iniciar sesión",
          text: "Error inesperado al canjear el código con Discord. Inténtalo de nuevo.",
        },
      }
      const { title, text } = messages[kind]
      response.writeHead(400, { "content-type": "text/html; charset=utf-8" })
      response.end(page(title, text, 400))
      return
    }
    const access = await token.json()
    const me = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${access.access_token}` },
    }).catch(() => null)
    const user = me && me.ok ? await me.json() : null

    if (!user || user.username.toLowerCase() !== OWNER_USERNAME) {
      response.writeHead(403, { "content-type": "text/html; charset=utf-8" })
      response.end(
        page(
          "Acceso denegado",
          `Solo ${OWNER_USERNAME} puede gestionar las claves desde este panel.`,
          403,
        ),
      )
      return
    }
    const session = randomBytes(16).toString("hex")
    adminSessions.add(session)
    response.writeHead(302, {
      location: "/admin",
      "set-cookie": adminCookie(session),
    })
    response.end()
  }

  if (url.pathname === "/admin/api/keys") {
    const user = await adminUser(request)
    if (!user) {
      response.writeHead(403, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: "not the operator" }))
      return
    }
    if (request.method === "POST") {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}")
      const current = await readKeys()
      for (const name of KEY_NAMES) {
        if (typeof body[name] === "string") current[name] = body[name].trim()
      }
      await writeKeys(current)
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ ok: true }))
      return
    }
    const keys = await readKeys()
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(keys))
    return
  }

  // The gateway polls this with CRAFTCODE_SYNC_TOKEN; it never exposes the values elsewhere.
  if (url.pathname === "/sync/keys") {
    if (!SYNC_TOKEN || request.headers["x-sync-token"] !== SYNC_TOKEN) {
      response.writeHead(401, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: "bad sync token" }))
      return
    }
    const keys = await readKeys()
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(keys))
    return
  }

  if (url.pathname === "/craftauth" || url.pathname === "/admin") {
    const user = await adminUser(request)
    if (!user) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(CRAFTAUTH_LOGIN)
      return
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    response.end(CRAFTAUTH_PANEL.replace("__USER__", user.username))
    return
  }

  if (url.pathname === "/verify/start") {
    const started = handleStart(request.headers)
    response.writeHead(started.status, started.headers)
    response.end()
    return
  }

  if (url.pathname === "/" && url.searchParams.has("code")) {
    // An admin login registered its state at /admin/login; verification uses its own cookie.
    if (adminSessions.has(url.searchParams.get("state"))) {
      await handleAdminCallback(url.searchParams.get("code"), response)
      return
    }
    const result = handleVerify(url, request.headers)
    if (!result.pending) {
      response.writeHead(result.status, result.headers)
      response.end(result.page)
      return
    }
    const outcome = await sendDiscordExchange(url.searchParams.get("code"))
    const settled = outcome.ok
      ? html("Verificado", {
          mark: "✅",
          text: `Listo${outcome.user?.username ? `, <b>${outcome.user.username}</b>` : ""}. Ya puedes volver a Discord: los canales de CraftCode están desbloqueados. Usa <b>/key</b> para recibir tu clave.`,
        })
      : html("No se pudo verificar", {
          mark: "❌",
          text: `${outcome.detail}. Entra al servidor de Discord y vuelve a pulsar el botón de verificación.`,
        }, 502)
    response.writeHead(settled.status, { ...result.headers, ...settled.headers })
    response.end(settled.page)
    return
  }

  const file = await serveStatic(
    url.pathname === "/" || url.pathname === "/account" || url.pathname === "/chatsesion" ? "/index.html" : url.pathname,
  )
  if (file) {
    response.writeHead(file.status, file.headers)
    response.end(file.body)
    return
  }
  response.writeHead(404, { "content-type": "text/html; charset=utf-8" })
  response.end(page_404())
})

function page_404() {
  return html("No encontrado", { mark: "🔍", text: 'Esa pagina no existe. Vuelve al <a href="/">inicio</a>.' }, 404).page
}

const port = Number(process.env.PORT ?? 3000)
server.listen(port, () => {
  console.log(`craftcode-website listening on ${port}`)
  if (!configured) console.log("Discord verification is off: missing environment variables")
})