# Accent Lab

Personal General American accent trainer. Record or upload a take, it's saved to Supabase, and Claude analyses it (Whisper + Praat) and writes scores, mistakes, tips and the next sheet back.

- Static site: `index.html`, `style.css`, `app.js`, `data.js`, `config.js`. No build step, so Vercel serves it as is.
- Backend: Supabase. No accounts: a 12-digit access code (bcrypt-hashed in `accent_config`) is checked server-side by `accent_*` RPC functions; tables have no anon access.
- Analysis: `supabase/functions/accent-analyze` sends a 16 kHz WAV to Gemini (needs the `GEMINI_API_KEY` secret) and stores scores, mistakes, tips, transcript and a new practice sheet.
