import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { SOUNDS, FAM, BYK, BUILT } from "./data.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (w) => w.toLowerCase().replace(/^[^a-z']+|[^a-z'\-]+$/g, "");
const MAX_UPLOAD = 4 * 1024 * 1024;
const VIEWS = ["practice", "progress", "takes", "sounds"];

const state = { sheets: [], sessions: [], takes: [], mode: "passage", sheetId: null };
let toastT;
const toast = (m) => { const t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2200); };

/* ---------- access code ---------- */
const KEY = "accentlab.code";
let CODE = null, setupMode = false, loaded = false;
const digits = (s) => String(s).replace(/\D/g, "").slice(0, 12);
const fmtCode = (d) => d.replace(/(\d{4})(?=\d)/g, "$1 ");
const rpc = async (fn, args = {}) => { const { data, error } = await sb.rpc(fn, { p_code: CODE, ...args }); if (error) throw error; return data; };
function lockScreen(msg = "") {
  CODE = null; loaded = false; $("app").hidden = true; $("auth").hidden = false;
  $("code").value = ""; $("codeMsg").textContent = msg; $("code").focus();
}
async function boot() {
  let saved = null; try { saved = localStorage.getItem(KEY); } catch {}
  if (saved && await tryUnlock(saved, true)) return;
  try { setupMode = !(await sb.rpc("accent_has_code")).data; } catch { setupMode = false; }
  if (setupMode) { $("codeTitle").textContent = "Create your code"; $("codeSub").textContent = "Pick any 12 digits. You'll type this to open Accent Lab. Don't lose it: nobody can read it back, not even Claude."; $("codeBtn").textContent = "Set code"; }
  lockScreen();
}
async function tryUnlock(code, silent) {
  CODE = code;
  try { const d = await rpc("accent_load"); applyData(d); $("auth").hidden = true; $("app").hidden = false; loaded = true; renderAll(); route(); return true; }
  catch (e) { CODE = null; if (!silent) $("codeMsg").textContent = /wrong code/.test(e.message) ? "Wrong code." : "Couldn't connect. Try again."; try { if (silent) localStorage.removeItem(KEY); } catch {} return false; }
}
$("code").addEventListener("input", (e) => { e.target.value = fmtCode(digits(e.target.value)); });
$("codeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const d = digits($("code").value), btn = $("codeBtn");
  if (d.length !== 12) { $("codeMsg").textContent = "The code is exactly 12 digits."; return; }
  btn.disabled = true; $("codeMsg").textContent = setupMode ? "Saving…" : "Checking…";
  if (setupMode) {
    const { error } = await sb.rpc("accent_set_code", { p_code: d });
    if (error) { $("codeMsg").textContent = "Couldn't set the code: " + error.message; btn.disabled = false; return; }
    setupMode = false; $("codeTitle").textContent = "Enter your code"; $("codeSub").textContent = "12 digits."; $("codeBtn").textContent = "Unlock";
  }
  const ok = await tryUnlock(d, false);
  if (ok && $("remember").checked) try { localStorage.setItem(KEY, d); } catch {}
  btn.disabled = false;
});
$("signOut").addEventListener("click", () => { try { localStorage.removeItem(KEY); } catch {} lockScreen(); });

/* ---------- data ---------- */
function applyData(d) {
  state.sheets = (d?.sheets || []).filter((s) => BUILT[s.kind]);
  state.sessions = d?.sessions || [];
  state.takes = d?.takes || [];
}
async function reloadTakes() {
  try { applyData(await rpc("accent_load")); renderAll(); } catch (e) { if (/wrong code/.test(e.message)) lockScreen("Code changed. Enter it again."); }
}

/* ---------- scoring helpers ---------- */
const latest = () => state.sessions[state.sessions.length - 1];
const sc = (s, k) => { const v = Number(s?.scores?.[k]); return v >= 1 && v <= 5 ? v : null; };
const rTot = (s) => ["r_initial", "r_after", "r_vowel", "r_cluster"].reduce((a, k) => a + (sc(s, k) || 0), 0);
const oTot = (s) => SOUNDS.reduce((a, x) => a + (sc(s, x.k) || 0), 0);
function focusKey() {
  const s = latest();
  if (s?.focus && BYK[s.focus]) return s.focus;
  if (!s) return "r_vowel";
  return SOUNDS.map((x) => [x.k, sc(s, x.k) ?? 3]).sort((a, b) => a[1] - b[1])[0][0];
}
function repeats() {
  const c = {};
  for (const s of state.sessions) for (const m of Array.isArray(s.mistakes) ? s.mistakes : []) {
    const k = norm(String(m.word || "")) + "|" + m.sound; c[k] = (c[k] || 0) + 1;
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => { const [w, s] = k.split("|"); return { w, s, n }; });
}

/* ---------- practice ---------- */
const sheetsFor = (m) => [...state.sheets.filter((s) => s.kind === m).map((s) => ({ ...s, text: s.body })), BUILT[m]];
function currentSheet() { const l = sheetsFor(state.mode); return l.find((s) => s.id === state.sheetId) || l[0]; }
function renderPractice() {
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.m === state.mode));
  const list = sheetsFor(state.mode), cur = currentSheet();
  $("sheetPick").innerHTML = list.map((s) => `<option value="${esc(s.id)}"${s.id === cur.id ? " selected" : ""}>${esc(s.title)}${s.created_at ? " · " + new Date(s.created_at).toLocaleDateString() : ""}</option>`).join("");
  const fk = focusKey(), ff = BYK[fk].f;
  $("focusChip").textContent = "Focus: " + BYK[fk].n;
  $("sheetMeta").textContent = cur.created_at ? "Written for you · " + new Date(cur.created_at).toLocaleDateString() : cur.id === "star-rover" ? "Benchmark · read this one for every progress check" : "Built-in";
  $("sheetTitle").textContent = cur.title;
  const map = {};
  for (const t of Array.isArray(cur.targets) ? cur.targets : []) if (BYK[t.sound]) map[norm(String(t.word))] = t.sound;
  $("sheetBody").innerHTML = String(cur.text || "").split(/(\s+)/).map((tok) => {
    const k = map[norm(tok)]; if (!k) return esc(tok);
    return `<span class="w${BYK[k].f === ff ? " focus" : ""}" tabindex="0" role="button" data-say="${esc(norm(tok))}" title="${esc(BYK[k].n)}">${esc(tok)}</span>`;
  }).join("");
}
$("modes").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state.mode = b.dataset.m; state.sheetId = null; stopVoice(); renderPractice(); });
$("sheetPick").addEventListener("change", (e) => { state.sheetId = e.target.value; renderPractice(); });

/* ---------- voice (model pronunciation) ---------- */
function say(text, rate = 1) {
  const ss = window.speechSynthesis; if (!ss) { toast("This browser can't speak text."); return; }
  ss.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = "en-US"; u.rate = rate;
  const vs = ss.getVoices();
  u.voice = vs.find((v) => v.lang === "en-US" && /Samantha|Google US English|Aaron|Jenny|Guy|Ava|Alex/i.test(v.name)) || vs.find((v) => v.lang === "en-US") || null;
  ss.speak(u);
}
function stopVoice() { try { speechSynthesis.cancel(); } catch {} }
document.addEventListener("click", (e) => { const t = e.target.closest("[data-say]"); if (t) say(t.dataset.say, 0.85); });
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset?.say) { e.preventDefault(); say(e.target.dataset.say, 0.85); } });
$("play").addEventListener("click", () => say(currentSheet().text, 0.95));
$("slow").addEventListener("click", () => say(currentSheet().text, 0.7));
$("stop").addEventListener("click", stopVoice);

/* ---------- recording ---------- */
const rec = { mr: null, chunks: [], stream: null, ctx: null, an: null, t0: 0, tick: null, blob: null, dur: 0, downAt: 0, url: null };
const canvas = $("level"), g = canvas.getContext("2d");
function pickMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) if (window.MediaRecorder?.isTypeSupported?.(m)) return m;
  return "";
}
async function startRec() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { setMsg("This browser can't record. Use the upload box below.", "err"); return; }
  try { rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
  catch { setMsg("Microphone blocked. Allow mic access for this site and try again.", "err"); return; }
  discard();
  const mime = pickMime();
  rec.mr = new MediaRecorder(rec.stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
  rec.chunks = [];
  rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.mr.onstop = () => {
    rec.blob = new Blob(rec.chunks, { type: rec.mr.mimeType || mime || "audio/webm" });
    rec.dur = (performance.now() - rec.t0) / 1000;
    rec.stream.getTracks().forEach((t) => t.stop());
    showReview(rec.blob);
  };
  rec.ctx = new (window.AudioContext || window.webkitAudioContext)();
  rec.an = rec.ctx.createAnalyser(); rec.an.fftSize = 1024;
  rec.ctx.createMediaStreamSource(rec.stream).connect(rec.an);
  rec.mr.start(1000); rec.t0 = performance.now();
  $("recBtn").classList.add("on"); $("recBtn").setAttribute("aria-label", "Stop recording");
  $("recHint").textContent = "Recording… tap to stop";
  setMsg("");
  rec.tick = requestAnimationFrame(drawLevel);
}
function stopRec() {
  if (rec.mr?.state === "recording") rec.mr.stop();
  cancelAnimationFrame(rec.tick); rec.ctx?.close().catch(() => {}); rec.ctx = null;
  $("recBtn").classList.remove("on"); $("recBtn").setAttribute("aria-label", "Record");
  $("recHint").textContent = "Tap to start, tap to stop. Or hold."; drawIdle();
}
const recording = () => rec.mr?.state === "recording";
function fmt(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
function sizeCanvas() { const r = canvas.getBoundingClientRect(), d = devicePixelRatio || 1; canvas.width = r.width * d; canvas.height = r.height * d; g.setTransform(d, 0, 0, d, 0, 0); return r; }
function drawIdle() { const r = sizeCanvas(); g.clearRect(0, 0, r.width, r.height); g.fillStyle = getComputedStyle(document.body).getPropertyValue("--line"); g.fillRect(0, r.height / 2 - 1, r.width, 2); }
function drawLevel() {
  const r = sizeCanvas(), buf = new Uint8Array(rec.an.fftSize); rec.an.getByteTimeDomainData(buf);
  g.clearRect(0, 0, r.width, r.height);
  const bars = Math.floor(r.width / 5), step = Math.floor(buf.length / bars);
  g.fillStyle = "#ff4f00";
  for (let i = 0; i < bars; i++) {
    let peak = 0; for (let j = 0; j < step; j++) peak = Math.max(peak, Math.abs(buf[i * step + j] - 128));
    const h = Math.max(2, (peak / 128) * r.height * 0.9);
    g.fillRect(i * 5, (r.height - h) / 2, 3, h);
  }
  $("timer").textContent = fmt((performance.now() - rec.t0) / 1000);
  rec.tick = requestAnimationFrame(drawLevel);
}
const btn = $("recBtn");
btn.addEventListener("pointerdown", async (e) => {
  e.preventDefault();
  if (recording()) { stopRec(); rec.downAt = 0; return; }
  rec.downAt = performance.now(); await startRec();
});
btn.addEventListener("pointerup", () => { if (rec.downAt && recording() && performance.now() - rec.downAt > 700) stopRec(); rec.downAt = 0; });
btn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); recording() ? stopRec() : startRec(); } });

function showReview(blob) {
  if (rec.url) URL.revokeObjectURL(rec.url);
  rec.url = URL.createObjectURL(blob); $("preview").src = rec.url;
  $("review").hidden = false;
  $("timer").textContent = fmt(rec.dur);
  setMsg(`Listen back, then send. ${(blob.size / 1024).toFixed(0)} KB.`);
}
function discard() { rec.blob = null; $("review").hidden = true; $("preview").removeAttribute("src"); $("timer").textContent = "0:00"; }
$("discard").addEventListener("click", () => { discard(); setMsg(""); });
function setMsg(t, cls = "") { const m = $("sendMsg"); m.textContent = t; m.className = "status " + cls; }

/* upload */
async function takeFile(f) {
  if (!f) return;
  if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|wav|aac|ogg|webm)$/i.test(f.name)) { setMsg("That isn't an audio file.", "err"); return; }
  if (f.size > MAX_UPLOAD) { setMsg("File is over 4 MB. Trim it or record here instead.", "err"); return; }
  if (recording()) stopRec();
  rec.blob = f; rec.dur = await new Promise((res) => { const a = new Audio(); a.preload = "metadata"; a.onloadedmetadata = () => res(isFinite(a.duration) ? a.duration : 0); a.onerror = () => res(0); a.src = URL.createObjectURL(f); });
  showReview(f);
}
$("fileIn").addEventListener("change", (e) => { takeFile(e.target.files[0]); e.target.value = ""; });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => takeFile(e.dataTransfer.files[0]));

$("sendTake").addEventListener("click", async () => {
  if (!rec.blob) return;
  const b = $("sendTake"); b.disabled = true; setMsg("Sending…");
  try {
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(rec.blob); });
    const cur = currentSheet();
    await rpc("accent_add_take", { p_sheet_id: String(cur.id), p_sheet_title: cur.title, p_mime: rec.blob.type || "audio/mpeg", p_duration: Math.round(rec.dur * 10) / 10, p_size: rec.blob.size, p_audio: b64 });
    discard(); setMsg("Sent. Now tell Claude \"check my takes\".", "ok"); toast("Take saved");
    reloadTakes();
  } catch (err) { setMsg("Couldn't send: " + (err.message || "network error"), "err"); }
  b.disabled = false;
});

/* ---------- progress ---------- */
function renderProgress() {
  const has = state.sessions.length > 0;
  $("progEmpty").hidden = has; $("prog").hidden = !has;
  if (!has) return;
  const L = latest(), B = state.sessions[0];
  const d = (a, b) => (state.sessions.length < 2 ? "Baseline" : (a - b >= 0 ? "+" : "") + (a - b) + " since baseline");
  $("rTotal").textContent = rTot(L); $("oTotal").textContent = oTot(L);
  $("rDelta").textContent = d(rTot(L), rTot(B)); $("oDelta").textContent = d(oTot(L), oTot(B));
  $("meters").innerHTML = SOUNDS.map((x) => {
    const v = sc(L, x.k), b = sc(B, x.k);
    return `<div class="m"><span>${esc(x.n)}</span><div class="bar"><span class="${v && v <= 2 ? "low" : ""}" style="width:${(v || 0) * 20}%"></span>${b ? `<em style="left:calc(${b * 20}% - 1px)"></em>` : ""}</div><span class="v">${v ?? "–"}/5</span></div>`;
  }).join("");
  const r = repeats();
  $("repeat").querySelector("tbody").innerHTML = r.length ? r.map((x) => `<tr><td><b>${esc(x.w)}</b></td><td>${esc(BYK[x.s]?.n || x.s)}</td><td class="num">${x.n}</td></tr>`).join("") : `<tr><td colspan="3" class="muted">None logged yet.</td></tr>`;
  drawTrend();
}
const trend = $("trend");
function drawTrend() {
  const W = trend.clientWidth, H = trend.clientHeight; if (!W || !state.sessions.length) return;
  const pts = state.sessions.map(oTot), n = pts.length;
  const px = (i) => (n < 2 ? W / 2 : 16 + (i * (W - 32)) / (n - 1)), py = (v) => H - 14 - (v / 85) * (H - 30);
  const d = pts.map((v, i) => `${i ? "L" : "M"}${px(i).toFixed(1)},${py(v).toFixed(1)}`).join("");
  trend.innerHTML = `<line x1="0" x2="${W}" y1="${py(0)}" y2="${py(0)}" stroke="currentColor" opacity=".15"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="2"/>` +
    pts.map((v, i) => `<circle cx="${px(i)}" cy="${py(v)}" r="${i === n - 1 ? 5 : 3.5}" fill="${i === n - 1 ? "#ff4f00" : "currentColor"}"/>`).join("") +
    `<text x="${px(n - 1)}" y="${py(pts[n - 1]) - 10}" text-anchor="${n < 2 ? "middle" : "end"}" font-size="12" fill="currentColor">${pts[n - 1]}</text>`;
}
new ResizeObserver(drawTrend).observe(trend);

/* ---------- takes ---------- */
function renderTakes() {
  const bySession = Object.fromEntries(state.sessions.filter((s) => s.take_id).map((s) => [s.take_id, s]));
  const orphan = state.sessions.filter((s) => !s.take_id || !state.takes.some((t) => t.id === s.take_id));
  const items = [...state.takes.map((t) => ({ t, s: bySession[t.id] })), ...orphan.map((s) => ({ t: null, s }))]
    .sort((a, b) => new Date((b.t || b.s).created_at) - new Date((a.t || a.s).created_at));
  $("takeList").innerHTML = items.length ? items.map(({ t, s }) => {
    const when = new Date((t || s).created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const mk = Array.isArray(s?.mistakes) ? s.mistakes : [];
    return `<article class="take"><div class="take-head"><div><strong>${esc(s?.label || t?.sheet_title || "Take")}</strong><div class="muted small">${esc(when)}${t?.duration_s ? " · " + fmt(t.duration_s) : ""}${s ? ` · R ${rTot(s)}/20 · overall ${oTot(s)}/85` : ""}</div></div>
      <div class="row"><span class="badge${s ? " done" : ""}">${s ? "Analysed" : "Waiting for Claude"}</span>${t ? `<button class="btn sm ghost" data-listen="${esc(t.id)}">Listen</button>` : ""}${t && !s ? `<button class="btn sm ghost" data-del="${esc(t.id)}">Delete</button>` : ""}</div></div>
      <audio controls hidden id="a-${esc(t?.id || "")}"></audio>
      ${s?.summary ? `<p>${esc(s.summary)}</p>` : ""}
      ${Array.isArray(s?.wins) && s.wins.length ? `<h3>Wins</h3><ul>${s.wins.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      ${mk.length ? `<h3>Mistakes</h3><table><thead><tr><th>Word</th><th>Sound</th><th>What happened</th></tr></thead><tbody>${mk.map((m) => `<tr><td><b>${esc(m.word)}</b></td><td>${esc(BYK[m.sound]?.n || m.sound)}</td><td>${esc(m.note || m.heard || "")}</td></tr>`).join("")}</tbody></table>` : ""}
      ${Array.isArray(s?.tips) && s.tips.length ? `<h3>Do this next</h3><ul>${s.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    </article>`;
  }).join("") : `<div class="empty">No takes yet. Record one on the Practice tab.</div>`;
}
$("takeList").addEventListener("click", async (e) => {
  const l = e.target.closest("[data-listen]"), del = e.target.closest("[data-del]");
  if (l) {
    const id = l.dataset.listen, a = $("a-" + id); l.disabled = true;
    let data; try { data = await rpc("accent_get_audio", { p_id: id }); } catch { data = null; }
    l.disabled = false; if (!data) { toast("Couldn't load audio"); return; }
    const bin = Uint8Array.from(atob(data.audio_b64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bin], { type: data.mime }));
    a.src = url; a.hidden = false; a.play().catch(() => {});
    if (!l.nextElementSibling?.matches("a.dl")) {
      const ext = /mp4|m4a|aac/.test(data.mime) ? "m4a" : /mpeg|mp3/.test(data.mime) ? "mp3" : /wav/.test(data.mime) ? "wav" : /ogg/.test(data.mime) ? "ogg" : "webm";
      const d = document.createElement("a"); d.className = "btn sm ghost dl"; d.textContent = "Download"; d.href = url; d.download = "accent-take." + ext;
      d.style.display = "inline-flex"; d.style.alignItems = "center"; d.style.textDecoration = "none"; l.after(d);
    }
  }
  if (del) {
    if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Tap again to delete"; return; }
    try { await rpc("accent_delete_take", { p_id: del.dataset.del }); reloadTakes(); } catch { toast("Couldn't delete"); }
  }
});

/* ---------- sounds ---------- */
function renderLib() {
  $("lib").innerHTML = SOUNDS.map((x) => `<div class="panel"><p class="eyebrow">${esc(FAM[x.f])}</p><h2>${esc(x.n)}</h2><p class="muted small"><b>Usual habit:</b> ${esc(x.habit)}</p><p>${esc(x.trick)}</p><div class="row">${x.w.map((w) => `<button class="btn sm" data-say="${esc(w)}">${esc(w)}</button>`).join("")}</div></div>`).join("");
}

/* ---------- routing ---------- */
function route() {
  const h = (location.hash || "#practice").slice(1), v = VIEWS.includes(h) ? h : "practice";
  for (const x of VIEWS) $("v-" + x).hidden = x !== v;
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + v));
  if (v === "progress") requestAnimationFrame(drawTrend);
  if (v === "takes" && loaded) reloadTakes();
}
addEventListener("hashchange", route);
function renderAll() { renderPractice(); renderProgress(); renderTakes(); renderLib(); }

renderLib(); renderPractice(); drawIdle(); boot();
