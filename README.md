# Accent Lab

Personal General American accent trainer. Record or upload a take, it's saved to Supabase, and Claude analyses it (Whisper + Praat) and writes scores, mistakes, tips and the next sheet back.

- Static site: `index.html`, `style.css`, `app.js`, `data.js`, `config.js`. No build step, so Vercel serves it as is.
- Backend: Supabase tables `accent_takes` (audio as base64, owner-only RLS), `accent_sessions`, `accent_sheets` (read-only for the user, written by Claude).
