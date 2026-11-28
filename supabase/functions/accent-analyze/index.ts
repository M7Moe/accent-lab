// Accent Lab analyzer: checks the access code, sends the take to Gemini (which hears audio),
// stores the scored session + a fresh practice sheet, and returns the session.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SOUNDS: Record<string, string> = {
  r_initial: "American R at the start of a word (red, really)",
  r_after: "R after a vowel (star, floor, door)",
  r_vowel: "the r-colored vowel /ɚ/ (world, third, better)",
  r_cluster: "R inside clusters (strange, three, green)",
  th_unvoiced: "unvoiced TH /θ/ (three, think)",
  th_voiced: "voiced TH /ð/ (the, they)",
  p_b: "aspirated P vs B (purple, pizza)",
  t_d: "aspirated word-initial T vs D (time, two)",
  k_g: "aspirated K vs G (car, cool)",
  v_w_f: "V vs W vs F (very, water)",
  i_short_long: "short /ɪ/ vs long /i/ (ship/sheep)",
  u_short_long: "short /ʊ/ vs long /u/ (full/fool)",
  schwa: "schwa and reduced vowels (about, purple)",
  flap_t: "flap T between vowels (water, better)",
  dark_l: "dark L at word end (feel, world)",
  clusters: "final consonant clusters (asked, texts)",
  stress: "word stress (REC-ord vs re-CORD)",
};
const KEYS = Object.keys(SOUNDS);

const schema = {
  type: "OBJECT",
  properties: {
    transcript: { type: "STRING" },
    summary: { type: "STRING" },
    scores: { type: "OBJECT", properties: Object.fromEntries(KEYS.map((k) => [k, { type: "INTEGER" }])), required: KEYS },
    mistakes: { type: "ARRAY", items: { type: "OBJECT", properties: { word: { type: "STRING" }, sound: { type: "STRING", enum: KEYS }, heard: { type: "STRING" }, note: { type: "STRING" } }, required: ["word", "sound", "heard", "note"] } },
    wins: { type: "ARRAY", items: { type: "STRING" } },
    tips: { type: "ARRAY", items: { type: "STRING" } },
    focus: { type: "STRING", enum: KEYS },
    next_sheet: { type: "OBJECT", properties: { title: { type: "STRING" }, body: { type: "STRING" }, targets: { type: "ARRAY", items: { type: "OBJECT", properties: { word: { type: "STRING" }, sound: { type: "STRING", enum: KEYS } }, required: ["word", "sound"] } } }, required: ["title", "body", "targets"] },
  },
  required: ["transcript", "summary", "scores", "mistakes", "wins", "tips", "focus", "next_sheet"],
};

async function gemini(model: string, key: string, body: unknown) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body),
  });
  return r;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const { code, take_id, wav_b64, sheet_title, sheet_text } = await req.json();
    const { data: uid } = await SB.rpc("accent_ok", { p_code: String(code || "") });
    if (!uid) return json({ error: "wrong code" }, 401);

    const { data: take } = await SB.from("accent_takes").select("id,user_id,sheet_title").eq("id", take_id).eq("user_id", uid).single();
    if (!take) return json({ error: "take not found" }, 404);
    if (typeof wav_b64 !== "string" || wav_b64.length < 1000) return json({ error: "no audio" }, 400);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "GEMINI_API_KEY is not set in Supabase secrets" }, 500);

    const { data: prev } = await SB.from("accent_sessions").select("scores,focus,created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(1);
    const last = prev?.[0]?.scores ? JSON.stringify(prev[0].scores) : "none (this is the first take)";

    const prompt = `You are an expert phonetician and accent coach for General American English.
The speaker is a 16-year-old native Arabic speaker (also fluent in Hebrew) training toward a natural General American accent. He wants blunt, specific, useful feedback, written simply.

He was reading this sheet titled "${String(sheet_title || take.sheet_title || "").slice(0, 120)}":
"""
${String(sheet_text || "").slice(0, 4000)}
"""
(He may stumble, skip or add words; judge what he actually says.)

Listen closely to the recording and score each of these 17 sounds from 1 to 5, using ONLY what you hear:
${KEYS.map((k) => `- ${k}: ${SOUNDS[k]}`).join("\n")}
Scale: 1 = native-language sound every time; 2 = target sound rarely; 3 = about half right; 4 = mostly right, slips in fast speech; 5 = consistent and natural. Use 0 only if the sound never occurs in the recording.
Typical substitutions to listen for: tapped/rolled or throat R; T/S for unvoiced TH; D/Z for voiced TH; unaspirated P/T/K that sound like B/D/G; V/F/W confusion; merged ship/sheep and full/fool; full vowels instead of schwa; hard T instead of flap T; light L; extra vowels in clusters; stress on the wrong syllable.
His previous scores were: ${last}. Mention real improvements or regressions against them in the summary.

Return:
- transcript: what he actually said.
- summary: 2-3 direct sentences on where his accent stands.
- scores: all 17 keys.
- mistakes: 6-15 specific words he got wrong, each with the sound key, what it sounded like ("heard", e.g. "sounded like 'dime'"), and a one-line fix that works by feel (air puff, lip shape, throat buzz, length), not tongue anatomy.
- wins: 1-3 things he did well.
- tips: exactly 3 concrete drills for the next session.
- focus: the single sound key to work on next (the weakest that matters most).
- next_sheet: an ORIGINAL practice passage of 90-130 words (gaming, space, football, school or friends; some dialogue) packed with his weakest sounds and some missed words, plus 20-35 targets (exact word as written + sound key).`;

    const body = {
      contents: [{ parts: [{ inline_data: { mime_type: "audio/wav", data: wav_b64 } }, { text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.3 },
    };
    const models = [Deno.env.get("GEMINI_MODEL"), "gemini-flash-latest", "gemini-2.5-flash"].filter(Boolean) as string[];
    let res: Response | null = null, used = "";
    for (const m of models) { res = await gemini(m, key, body); used = m; if (res.status !== 404) break; }
    if (!res || !res.ok) return json({ error: `Gemini error ${res?.status}: ${(await res?.text())?.slice(0, 300)}` }, 502);
    const g = await res.json();
    const text = g?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
    const a = JSON.parse(text);

    const clamp = (v: unknown) => { const n = Math.round(Number(v)); return n >= 1 && n <= 5 ? n : 0; };
    const scores = Object.fromEntries(KEYS.map((k) => [k, clamp(a.scores?.[k])]));
    const label = `${take.sheet_title || "Take"} · ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;

    const { data: sess, error: e1 } = await SB.from("accent_sessions").insert({
      user_id: uid, take_id, label, summary: String(a.summary || "").slice(0, 1200), focus: KEYS.includes(a.focus) ? a.focus : null,
      scores, mistakes: (a.mistakes || []).slice(0, 20), wins: (a.wins || []).slice(0, 5), tips: (a.tips || []).slice(0, 5),
      transcript: String(a.transcript || "").slice(0, 6000), model: used,
    }).select("*").single();
    if (e1) throw e1;
    await SB.from("accent_takes").update({ status: "analyzed" }).eq("id", take_id);

    const ns = a.next_sheet;
    if (ns?.body) await SB.from("accent_sheets").insert({
      user_id: uid, kind: "passage", title: String(ns.title || "Next sheet").slice(0, 60), body: String(ns.body).slice(0, 2000),
      targets: (ns.targets || []).filter((t: { sound: string }) => KEYS.includes(t.sound)).slice(0, 50),
    });

    const { user_id: _u, ...out } = sess;
    return json({ session: out });
  } catch (err) {
    return json({ error: String((err as Error)?.message || err).slice(0, 300) }, 500);
  }
});
