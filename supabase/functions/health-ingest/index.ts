// Nimmt Gesundheitsdaten aus einem iPhone-Kurzbefehl entgegen (Apple Health) und schreibt sie in health_daily / weight_entries.
import { createClient } from "npm:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const USER = "a1209550-e791-4623-9350-3bdd27f1291b";
const TZ = "Europe/Berlin";
const day = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(d);
const num = (v: unknown) => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null; const t = String(v).trim().replace(/\s*(kg|kcal|Schritte)$/i, ""); if (/^\d+([.,]\d+)?$/.test(t)) return parseFloat(t.replace(",", ".")); const n = parseFloat(String(v).replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".")); return isFinite(n) ? n : null; };
const sum = (v: unknown) => Array.isArray(v) ? v.reduce((a: number, x) => a + (num(x) || 0), 0) : String(v ?? "").split(/\n/).reduce((a, x) => a + (num(x) || 0), 0) || num(v);
// Shortcut-Datum wie "29.12.2026, 01:12" oder ISO
function when(s: string): Date | null {
  s = s.trim(); const m = s.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4}),?\s+(\d{1,2}):(\d{2})/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; const guess = new Date(Date.UTC(y, +m[2] - 1, +m[1], +m[4], +m[5]));
    const off = (new Date(guess.toLocaleString("en-US", { timeZone: TZ })).getTime() - new Date(guess.toLocaleString("en-US", { timeZone: "UTC" })).getTime()); return new Date(guess.getTime() - off); }
  const d = new Date(s); return isNaN(+d) ? null : d;
}
Deno.serve(async (req) => {
  try {
    const body = await req.json().catch(() => ({}));
    const tok = (await sb.from("app_secrets").select("value").eq("key", "health_token").single()).data?.value;
    if (!tok || body.token !== tok) return new Response("nope", { status: 401 });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : day(new Date());
    const row: Record<string, unknown> = { user_id: USER, date, source: "apple", updated_at: new Date().toISOString() };
    const steps = sum(body.steps), act = sum(body.active_kcal), rest = sum(body.resting_kcal), ex = sum(body.exercise_min), hr = num(body.resting_hr);
    if (steps) row.steps = Math.round(steps);
    if (act) row.active_kcal = Math.round(act);
    // Ruheenergie läuft bis Mitternacht weiter: bei heutigem Datum auf den ganzen Tag hochrechnen
    let restFull = rest;
    if (rest && date === day(new Date())) { const p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":"); const frac = (+p[0] * 60 + +p[1]) / 1440; if (frac > 0.5) restFull = rest / frac; }
    if (act && restFull) row.total_kcal = Math.round(act + restFull);
    if (ex) row.exercise_min = Math.round(ex);
    if (hr) row.resting_hr = Math.round(hr);
    // Schlaf: Zeilen "Wert;Start;Ende" (Wert z. B. Kern/Tief/REM/Wach bzw. Core/Deep/REM/Awake)
    // Mehrere Quellen (Watch + iPhone) überlappen sich: Zeitachse bilden, jede Minute nur einmal zählen
    let sleepDate: string | null = null; const sl: Record<string, number> = { deep: 0, rem: 0, light: 0, awake: 0 }; let s0: Date | null = null, s1: Date | null = null;
    const prio: Record<string, number> = { deep: 4, rem: 3, light: 2, awake: 1 }; const iv: { a: number; b: number; k: string }[] = [];
    for (const line of String(body.sleep || "").split(/\n/)) {
      const [v, a, b] = line.split(";"); if (!a || !b) continue; const A = when(a), B = when(b); if (!A || !B || B <= A) continue;
      const k = /tief|deep/i.test(v) ? "deep" : /rem/i.test(v) ? "rem" : /wach|awake/i.test(v) ? "awake" : /kern|core|leicht|light|asleep|schlaf/i.test(v) ? "light" : null;
      if (k) iv.push({ a: A.getTime(), b: B.getTime(), k });
    }
    // Nur die letzte Nacht: Abschnitte mit mehr als 3 Std Lücke gehören zu einer früheren Nacht
    iv.sort((x, y) => x.a - y.a); let cut = 0, end = -Infinity;
    for (let i = 0; i < iv.length; i++) { if (iv[i].a - end > 3 * 3600e3) cut = i; end = Math.max(end, iv[i].b); }
    iv.splice(0, cut);
    const pts = [...new Set(iv.flatMap((x) => [x.a, x.b]))].sort((x, y) => x - y);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1]; let best: string | null = null;
      for (const x of iv) if (x.a <= a && x.b >= b && (!best || prio[x.k] > prio[best])) best = x.k;
      if (!best) continue; sl[best] += (b - a) / 6e4;
      if (best !== "awake") { if (!s0 || a < +s0) s0 = new Date(a); if (!s1 || b > +s1) s1 = new Date(b); }
    }
    const asleep = sl.deep + sl.rem + sl.light;
    if (asleep > 60 && s1) {
      sleepDate = day(s1); // Schlaf gehört zum Tag des Aufwachens
      const srow = { user_id: USER, date: sleepDate, sleep_min: Math.round(asleep), sleep_deep_min: Math.round(sl.deep), sleep_rem_min: Math.round(sl.rem), sleep_light_min: Math.round(sl.light), sleep_awake_min: Math.round(sl.awake), sleep_start: s0!.toISOString(), sleep_end: s1.toISOString(), updated_at: new Date().toISOString() };
      if (sleepDate === date) Object.assign(row, srow); else { const r = await sb.from("health_daily").upsert(srow, { onConflict: "user_id,date" }); if (r.error) throw r.error; }
    }
    const r = await sb.from("health_daily").upsert(row, { onConflict: "user_id,date" }); if (r.error) throw r.error;
    let kg = num(body.weight); if (kg && (kg > 300 || kg < 30)) kg = null; if (kg) kg = Math.round(kg * 100) / 100;
    if (kg) { const wd = /^\d{4}-\d{2}-\d{2}$/.test(body.weight_date || "") ? body.weight_date : day(new Date());
      await sb.from("weight_entries").delete().eq("user_id", USER).eq("date", wd); await sb.from("weight_entries").insert({ user_id: USER, date: wd, kg }); }
    return new Response(`Kitty hat's: ${date}${row.steps ? ", " + row.steps + " Schritte" : ""}${sleepDate ? ", Schlaf " + Math.floor(asleep / 60) + ":" + String(Math.round(asleep % 60)).padStart(2, "0") : ""}${kg && kg > 30 ? ", " + kg + " kg" : ""}${body.weight != null && body.weight !== "" && !kg ? " | Gewicht nicht erkannt: " + JSON.stringify(body.weight).slice(0, 120) : ""}${body.sleep && !sleepDate ? " | Schlaf nicht erkannt: " + String(body.sleep).slice(0, 300) : ""}`);
  } catch (e) { return new Response("Fehler: " + (e as Error).message, { status: 500 }); }
});
