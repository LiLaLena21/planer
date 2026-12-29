import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { kitty, measureReply, addDarts, DARTS_URL, ROUTE_SCHEMA, ROUTE_PROMPT, IMAGE_SCHEMA, imagePrompt, healthReply, foodReply, waterLine, kcalLine, moodReply, waterKeyboard, todayB } from "./kitty.ts";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
const G_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const G_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const TZ = "Europe/Berlin";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-planner-app",
  "access-control-allow-methods": "POST, OPTIONS",
};

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const tg = (method: string, body: unknown) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => r.json());
const say = (chat_id: number, text: string, extra: Record<string, unknown> = {}) =>
  tg("sendMessage", { chat_id, text, ...extra });

function todayBerlin(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(d);
}
function weekdayBerlin(): string {
  return new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "long" }).format(new Date());
}

async function googleAccess(userId: string): Promise<{ token: string; cal: string } | null> {
  const { data } = await db.from("planner_google").select("refresh_token,calendar_id").eq("user_id", userId).maybeSingle();
  if (!data?.refresh_token || !data.calendar_id) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: G_ID, client_secret: G_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }),
  }).then((r) => r.json());
  return r.access_token ? { token: r.access_token, cal: data.calendar_id } : null;
}
function addDays(d: string, n: number) {
  const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}
function plusMinutes(date: string, time: string, min: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + min;
  const day = addDays(date, Math.floor(total / 1440));
  const t = ((total % 1440) + 1440) % 1440;
  return `${day}T${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}:00`;
}
function recurrence(t: { repeat?: string | null; repeat_until?: string | null; all_day?: boolean }) {
  const map: Record<string, string> = { daily: "FREQ=DAILY", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" };
  let r = t.repeat ? map[t.repeat] : undefined;
  if (!r) return undefined;
  if (t.repeat_until) r += t.all_day ? `;UNTIL=${t.repeat_until.replace(/-/g, "")}` : `;UNTIL=${t.repeat_until.replace(/-/g, "")}T225959Z`;
  return ["RRULE:" + r];
}
type Row = { repeat?: string | null; repeat_until?: string | null; id: string; title: string; area: string; due_date: string; due_time: string | null; duration_min: number | null; all_day: boolean; google_event_id: string | null; google_dirty: boolean };
function eventBody(t: Row) {
  const base = t.all_day
    ? { start: { date: t.due_date }, end: { date: addDays(t.due_date, 1) } }
    : { start: { dateTime: `${t.due_date}T${t.due_time!.slice(0, 5)}:00`, timeZone: TZ }, end: { dateTime: plusMinutes(t.due_date, t.due_time!.slice(0, 5), t.duration_min!), timeZone: TZ } };
  const darts = /darts/i.test(t.title) ? `\n\n🎯 Darts-App: ${DARTS_URL}` : "";
  return { ...base, recurrence: recurrence(t) ?? [], summary: t.title, description: (t.area === "arbeit" ? "Arbeit" : "Privat") + darts, colorId: t.area === "arbeit" ? "9" : "4" };
}
async function syncEvents(userId: string): Promise<number> {
  const { data: rows } = await db.from("planner_tasks").select("id,title,area,due_date,due_time,duration_min,all_day,google_event_id,google_dirty,repeat,repeat_until")
    .eq("user_id", userId).eq("kind", "event").eq("status", "open").not("due_date", "is", null)
    .or("google_event_id.is.null,google_dirty.eq.true").limit(25);
  const ready = ((rows ?? []) as Row[]).filter((t) => t.all_day || (t.due_time && t.duration_min));
  if (!ready.length) return 0;
  const g = await googleAccess(userId);
  if (!g) return 0;
  let n = 0;
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(g.cal)}/events`;
  for (const t of ready) {
    const res = await fetch(t.google_event_id ? `${base}/${t.google_event_id}` : base, {
      method: t.google_event_id ? "PUT" : "POST",
      headers: { authorization: `Bearer ${g.token}`, "content-type": "application/json" },
      body: JSON.stringify(eventBody(t)),
    }).then((r) => r.json());
    if (res.id) { await db.from("planner_tasks").update({ google_event_id: res.id, google_dirty: false }).eq("id", t.id); n++; }
    else console.error("google save failed", JSON.stringify(res).slice(0, 300));
  }
  return n;
}
async function googleDelete(userId: string, eventId: string) {
  const g = await googleAccess(userId);
  if (!g) return;
  await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(g.cal)}/events/${eventId}`, {
    method: "DELETE", headers: { authorization: `Bearer ${g.token}` },
  });
}

// Bei Überlastung (429/5xx) kurz warten und auf ein anderes Modell ausweichen
const MODELS = [GEMINI_MODEL, GEMINI_MODEL, "gemini-2.5-flash-lite", "gemini-2.0-flash"];
async function gemini(parts: unknown[], schema: unknown) {
  let last = "";
  for (let i = 0; i < MODELS.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 800 * i));
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELS[i]}:generateContent?key=${GEMINI_KEY}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.1, responseSchema: schema } }),
    });
    if (res.ok) { const data = await res.json(); return JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}"); }
    last = `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`;
    if (res.status !== 429 && res.status < 500) break;
  }
  throw new Error(last);
}

type Item = { title: string; kind: "task" | "event"; area: "arbeit" | "privat"; due_date: string | null; due_time: string | null; duration_min: number | null; all_day?: boolean; end_date?: string | null };

function tidyTitle(t: string): string {
  let s = t.trim();
  const letters = s.replace(/[^A-Za-zÄÖÜäöü]/g, "");
  if (letters.length > 3 && letters === letters.toUpperCase()) {
    s = s.toLowerCase().replace(/(^|\s)(\S)/g, (_m, a, b) => a + b.toUpperCase());
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const okDate = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
const okTime = (t: unknown) => (typeof t === "string" && /^\d{2}:\d{2}$/.test(t) ? t : null);

const ITEM_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    kind: { type: "STRING", enum: ["task", "event"] },
    area: { type: "STRING", enum: ["arbeit", "privat"] },
    due_date: { type: "STRING", nullable: true },
    due_time: { type: "STRING", nullable: true },
    duration_min: { type: "INTEGER", nullable: true },
    all_day: { type: "BOOLEAN", nullable: true },
    end_date: { type: "STRING", nullable: true },
  },
  required: ["title", "kind", "area", "due_date", "due_time", "duration_min", "all_day", "end_date"],
};
const VALUES_SCHEMA = {
  type: "OBJECT",
  properties: {
    set_due_date: { type: "STRING", nullable: true },
    set_due_time: { type: "STRING", nullable: true },
    set_duration_min: { type: "INTEGER", nullable: true },
    set_all_day: { type: "BOOLEAN", nullable: true },
    set_title: { type: "STRING", nullable: true },
    set_area: { type: "STRING", enum: ["arbeit", "privat"], nullable: true },
  },
  required: ["set_due_date", "set_due_time", "set_duration_min", "set_all_day", "set_title", "set_area"],
};

type Plan = {
  intent: "new" | "update" | "delete" | "answer" | "skip" | "unclear";
  task_id?: string | null;
  set_title?: string | null; set_area?: string | null; set_due_date?: string | null; set_due_time?: string | null; set_duration_min?: number | null; set_all_day?: boolean | null;
  items?: Item[] | null;
};
type Known = { id: string; title: string; kind: string; due_date: string | null; due_time: string | null };
type Pending = { task_id: string; title: string; field: string } | null;

async function understand(parts: unknown[], known: Known[], pending: Pending): Promise<Plan> {
  const list = known.map((k) => `- id=${k.id} | ${k.kind === "event" ? "Termin" : "Aufgabe"} | ${k.title} | ${k.due_date ?? "ohne Datum"} ${k.due_time?.slice(0, 5) ?? ""}`).join("\n") || "(keine)";
  const q = pending ? `Kitty hat gerade gefragt: ${pending.field === "date" ? `An welchem Tag ist "${pending.title}"?` : pending.field === "time" ? `Um wie viel Uhr ist "${pending.title}"?` : `Wie lange dauert "${pending.title}"?`} (task_id=${pending.task_id})` : "Kitty hat gerade nichts gefragt.";
  const prompt = `Du bist Kitty, der Assistent einer persoenlichen Planer-App. Heute ist ${weekdayBerlin()}, der ${todayBerlin()} (Europe/Berlin).
${q}
Bereits gespeicherte Eintraege:
${list}

Entscheide, was die Nachricht der Nutzerin will (Feld intent):
- "answer": sie beantwortet die offene Frage. task_id = die gefragte id.
- "update": sie korrigiert oder aendert einen gespeicherten Eintrag, z.B. "das Minigolf ist am Freitag", "Nageltermin ist von 10 bis 12 Uhr". task_id = passende id aus der Liste. Auch eine Nachricht, die nur Datum/Uhrzeit nennt und sich offensichtlich auf den zuletzt besprochenen Eintrag bezieht, ist ein update.
- "delete": sie will einen Eintrag loeschen oder absagen. task_id = passende id.
- "skip": sie will die offene Frage nicht beantworten (egal, weiss nicht, abbrechen).
- "new": sie nennt neue Aufgaben oder Termine mit einem echten Inhalt. items = Liste. Ein Eintrag, der schon in der Liste steht, ist KEIN neuer Eintrag. Ein Titel darf nie nur aus Datum oder Uhrzeit bestehen.
- "unclear": nichts davon passt eindeutig, oder sie sagt nur dass etwas falsch ist, ohne den richtigen Wert.

Bei answer und update traegst du die NEUEN Werte in set_due_date, set_due_time, set_duration_min, set_all_day, set_title, set_area ein. Felder, die sie nicht nennt, sind null.
Formate: Datum YYYY-MM-DD ("11.12.26" = 2026-12-11), Uhrzeit HH:MM, Dauer in Minuten ("von 10 bis 12 Uhr" = set_due_time "10:00" und set_duration_min 120).
Bei intent ungleich "new" ist items eine leere Liste. Fuer items: kind "event" fuer Termine und Verabredungen, sonst "task". Mehrtaegiges (Urlaub, Reise, \"vom 21.12. bis 8.1.\"): EIN Eintrag mit due_date = erster Tag, end_date = letzter Tag (einschliesslich), all_day true. Sonst end_date null. area "arbeit" fuer Job-Themen, sonst "privat". title kurz, ohne Datum/Uhrzeit, normale deutsche Schreibweise. Nichts raten.`;
  return await gemini([{ text: prompt }, ...parts], {
    type: "OBJECT",
    properties: {
      intent: { type: "STRING", enum: ["new", "update", "delete", "answer", "skip", "unclear"] },
      task_id: { type: "STRING", nullable: true },
      ...VALUES_SCHEMA.properties,
      items: { type: "ARRAY", items: ITEM_SCHEMA },
    },
    required: ["intent", "task_id", ...VALUES_SCHEMA.required, "items"],
    propertyOrdering: ["intent", "task_id", ...VALUES_SCHEMA.required, "items"],
  }) as Plan;
}

async function extractValues(parts: unknown[], title: string, cur: { due_date: string | null; due_time: string | null }): Promise<Plan> {
  const prompt = `Heute ist ${weekdayBerlin()}, der ${todayBerlin()} (Europe/Berlin).
Die Nutzerin aendert den Eintrag "${title}" (bisher: ${cur.due_date ?? "ohne Datum"} ${cur.due_time?.slice(0, 5) ?? ""}).
Ziehe aus ihrer Nachricht die NEUEN Werte heraus. Nicht genannte Werte sind null.
Formate: set_due_date YYYY-MM-DD ("11.12.26" = 2026-12-11, "Freitag" = naechster Freitag ab heute), set_due_time HH:MM, set_duration_min in Minuten ("von 10 bis 12 Uhr" = set_due_time "10:00", set_duration_min 120).`;
  return await gemini([{ text: prompt }, ...parts], { ...VALUES_SCHEMA, propertyOrdering: VALUES_SCHEMA.required }) as Plan;
}

function localValues(text: string): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  const s = text.toLowerCase();
  const d = s.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/);
  if (d) {
    let y = d[3] ? Number(d[3]) : Number(todayBerlin().slice(0, 4));
    if (y < 100) y += 2000;
    const iso = `${y}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
    r.due_date = !d[3] && iso < todayBerlin() ? `${y + 1}${iso.slice(4)}` : iso;
  }
  const hm = (h: string, m?: string) => `${h.padStart(2, "0")}:${m ?? "00"}`;
  const range = s.match(/(?:von\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:uhr\s*)?(?:bis|-|–)\s*(\d{1,2})(?:[:.](\d{2}))?\s*uhr/);
  if (range && +range[1] < 24 && +range[3] < 24) {
    const a = +range[1] * 60 + +(range[2] ?? 0), b = +range[3] * 60 + +(range[4] ?? 0);
    if (b > a) { r.due_time = hm(range[1], range[2]); r.duration_min = b - a; r.all_day = false; }
  } else {
    const at = s.match(/\bum\s+(\d{1,2})(?:[:.](\d{2}))?\s*(?:uhr)?/);
    if (at && +at[1] < 24) { r.due_time = hm(at[1], at[2]); r.all_day = false; }
  }
  return r;
}

async function readScreenshot(image: unknown, caption: string): Promise<Item[]> {
  const prompt = `Heute ist ${weekdayBerlin()}, der ${todayBerlin()} (Europe/Berlin).
Das Bild ist ein Screenshot oder Foto mit Terminen (z.B. Kalender, Dienstplan, Terminbestaetigung, Aushang). Lies ALLE Termine heraus, die darauf zu sehen sind.
${caption ? `Die Nutzerin schreibt dazu: "${caption}"` : ""}
Regeln:
- Nur was wirklich auf dem Bild steht. Nichts erfinden.
- due_date als YYYY-MM-DD. Fehlt das Jahr, nimm das naechste passende ab heute. Bei Wochenansichten das Datum aus dem Spaltenkopf nehmen.
- due_time HH:MM, duration_min aus Start und Ende berechnen. Ganztaegige Termine: all_day true.
- kind "event" fuer Termine, "task" fuer reine To-dos/Fristen.
- area "arbeit" fuer Job-Termine (Meetings, Calls, Kunden, Workshops), sonst "privat".
- title kurz, normale Schreibweise.
- Vergangene Termine vor heute weglassen.`;
  const out = await gemini([{ text: prompt }, image], {
    type: "OBJECT",
    properties: { items: { type: "ARRAY", items: ITEM_SCHEMA } },
    required: ["items"],
  });
  return cleanItems(out.items).filter((i) => !i.due_date || i.due_date >= todayBerlin());
}

function patchFromPlan(p: Plan) {
  const r: Record<string, unknown> = {};
  if (typeof p.set_title === "string" && p.set_title.trim()) r.title = tidyTitle(p.set_title);
  if (p.set_area === "arbeit" || p.set_area === "privat") r.area = p.set_area;
  if (okDate(p.set_due_date)) r.due_date = p.set_due_date;
  if (okTime(p.set_due_time)) { r.due_time = p.set_due_time; r.all_day = false; }
  if (typeof p.set_duration_min === "number" && p.set_duration_min > 0) r.duration_min = p.set_duration_min;
  if (p.set_all_day === true) r.all_day = true;
  return r;
}
const onlyDateish = (s: string) => /^[\d\s.:,\-]*(uhr|bis|von|am|um|\s)*[\d\s.:,\-]*(uhr)?$/i.test(s.trim());
function cleanItems(items: Item[] | null | undefined): Item[] {
  return (items ?? []).filter((i) => i?.title?.trim() && !onlyDateish(i.title)).map((i) => ({
    ...i, title: tidyTitle(i.title), due_date: okDate(i.due_date), due_time: okTime(i.due_time),
    duration_min: i.duration_min && i.duration_min > 0 ? i.duration_min : null, all_day: !!i.all_day,
    end_date: okDate(i.end_date) && okDate(i.due_date) && i.end_date! > i.due_date! ? i.end_date : null,
  }));
}

function quickAnswer(field: string, answer: string): Record<string, unknown> | "skip" | null {
  const s = answer.trim().toLowerCase();
  if (/^(abbrechen|egal|lass|vergiss|keine ahnung|wei(ß|ss) (ich )?nicht)\b/.test(s)) return "skip";
  if (/^ganzt(ä|ae)gig$/.test(s)) return { all_day: true };
  if (field === "time") {
    const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(uhr)?$/);
    if (m && +m[1] < 24) return { due_time: `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`, all_day: false };
  }
  if (field === "duration") {
    const h = s.match(/^(\d+(?:[.,]\d+)?)\s*(h|std|stunden?)$/);
    if (h) return { duration_min: Math.round(parseFloat(h[1].replace(",", ".")) * 60) };
    const mi = s.match(/^(\d+)\s*(min|minuten)$/);
    if (mi) return { duration_min: +mi[1] };
  }
  return null;
}

function missingField(t: { due_date: string | null; due_time: string | null; duration_min: number | null; all_day: boolean }) {
  if (!t.due_date) return "date";
  if (t.all_day) return null;
  if (!t.due_time) return "time";
  if (!t.duration_min) return "duration";
  return null;
}

async function askNext(chatId: number, userId: string): Promise<boolean> {
  const { data: rows } = await db.from("planner_tasks").select("id,title,due_date,due_time,duration_min,all_day")
    .eq("user_id", userId).eq("kind", "event").eq("status", "open").is("google_event_id", null)
    .order("created_at", { ascending: true }).limit(25);
  for (const t of rows ?? []) {
    const f = missingField(t);
    if (!f) continue;
    await db.from("planner_settings").update({ pending_task_id: t.id, pending_field: f }).eq("user_id", userId);
    if (f === "date") await say(chatId, `An welchem Tag ist „${t.title}“?`);
    if (f === "time") await say(chatId, `Um wie viel Uhr ist „${t.title}“?`, {
      reply_markup: { inline_keyboard: [[{ text: "Ganztägig", callback_data: "allday" }]] },
    });
    if (f === "duration") await say(chatId, `Wie lange dauert „${t.title}“?`, {
      reply_markup: { inline_keyboard: [[
        { text: "30 Min", callback_data: "dur:30" }, { text: "1 Std", callback_data: "dur:60" },
        { text: "1,5 Std", callback_data: "dur:90" }, { text: "2 Std", callback_data: "dur:120" },
      ]] },
    });
    return true;
  }
  await db.from("planner_settings").update({ pending_task_id: null, pending_field: null }).eq("user_id", userId);
  return false;
}

async function finish(chatId: number | null, userId: string, reply: (s: string) => Promise<unknown>) {
  const asked = chatId ? await askNext(chatId, userId) : false;
  if (!asked) {
    const n = await syncEvents(userId);
    if (n) await reply(`📅 Kalender aktualisiert (${n === 1 ? "1 Termin" : n + " Termine"}).`);
  }
}

async function patchTask(userId: string, taskId: string, patch: Record<string, unknown>) {
  const { data: cur } = await db.from("planner_tasks").select("google_event_id").eq("id", taskId).eq("user_id", userId).maybeSingle();
  if (!cur) return null;
  const { data } = await db.from("planner_tasks").update({ ...patch, google_dirty: !!cur.google_event_id })
    .eq("id", taskId).eq("user_id", userId).select("title,kind,area,due_date,due_time,duration_min,all_day").maybeSingle();
  return data;
}

async function filePart(fileId: string, mime: string) {
  const info = await tg("getFile", { file_id: fileId });
  const path = info?.result?.file_path;
  if (!path) throw new Error("Datei nicht gefunden");
  const buf = new Uint8Array(await (await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${path}`)).arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { inline_data: { mime_type: mime, data: btoa(bin) } };
}

function fmtDate(d: string | null) {
  if (!d) return "";
  if (d === todayBerlin()) return "heute";
  if (d === todayBerlin(1)) return "morgen";
  const [_y, m, day] = d.split("-");
  return `${Number(day)}.${Number(m)}.`;
}
function line(t: { title: string; kind: string; area: string; due_date: string | null; due_time: string | null; duration_min?: number | null; all_day?: boolean }) {
  let time = t.due_time ? t.due_time.slice(0, 5) : (t.all_day ? "ganztägig" : "");
  if ((t as any).repeat_until && (t as any).repeat === "daily") time = `bis ${fmtDate((t as any).repeat_until)}`;
  if (t.due_time && t.duration_min && t.due_date) time += "–" + plusMinutes(t.due_date, t.due_time.slice(0, 5), t.duration_min).slice(11, 16);
  const when = [fmtDate(t.due_date), time].filter(Boolean).join(" ");
  return `${t.kind === "event" ? "📅" : "•"} ${t.title}${when ? ` (${when})` : ""} · ${t.area === "arbeit" ? "Arbeit" : "Privat"}`;
}

async function listToday(chatId: number, userId: string) {
  const today = todayBerlin();
  const { data } = await db.from("planner_tasks").select("id,title,kind,area,due_date,due_time,duration_min")
    .eq("user_id", userId).eq("status", "open").or(`due_date.eq.${today},and(kind.eq.task,due_date.lte.${today}),and(kind.eq.task,due_date.is.null)`)
    .order("due_time", { ascending: true, nullsFirst: false }).limit(20);
  if (!data?.length) return say(chatId, "Für heute ist nichts offen. 🐱");
  return say(chatId, "Heute offen:\n" + data.map(line).join("\n"), {
    reply_markup: { inline_keyboard: data.map((t) => [{ text: `✓ ${t.title}`.slice(0, 60), callback_data: `done:${t.id}` }]) },
  });
}

// Kitty-Themen (Essen, Wasser, Gewicht, Laufband, Stimmung, Ort, Darts). Gibt true zurück, wenn erledigt.
async function lifeMessage(userId: string, chatId: number, parts: unknown[], reply: (s: string, extra?: Record<string, unknown>) => Promise<unknown>): Promise<boolean> {
  let r: any;
  try { r = await gemini([{ text: ROUTE_PROMPT }, ...parts], ROUTE_SCHEMA); } catch (e) { console.error("route", e); return false; }
  if (!r?.type || r.type === "planner") return false;
  try {
    if (r.type === "food" && r.food?.length) { const s = await kitty(db, "food", { items: r.food }); await reply(foodReply(r.food, s)); return true; }
    if (r.type === "water" && r.water_ml) { const s = await kitty(db, "water", { amount: r.water_ml }); await reply(waterLine(s), { reply_markup: waterKeyboard }); return true; }
    if (r.type === "weight" && r.kg) { await kitty(db, "weight", { kg: r.kg }); await reply(`⚖️ ${String(r.kg).replace(".", ",")} kg eingetragen. Danke fürs Wiegen!`); return true; }
    if (r.type === "treadmill" && r.minutes) {
      const s = await kitty(db, "treadmill", { amount: r.minutes }); const m = s.treadmill_min ?? 0;
      await reply(m >= 30 ? `🏃‍♀️ ${m} Min heute. Bonus geschafft, wow! 🌟` : m >= 10 ? `🏃‍♀️ ${m} Min heute. Ziel geschafft! Noch ${30 - m} Min bis zum Bonus.` : `🏃‍♀️ ${m} Min heute. Noch ${10 - m} Min bis zum Ziel.`); return true;
    }
    if (r.type === "mood" && r.mood) { await kitty(db, "day", { mood: Math.max(1, Math.min(5, r.mood)), mood_note: r.mood_note }); await reply(moodReply(r.mood)); return true; }
    if (r.type === "place" && r.place) {
      await kitty(db, "day", { place: r.place }); await db.from("planner_settings").update({ last_place: todayB() }).eq("user_id", userId);
      await reply(r.place === "office" ? "Bürotag, alles klar. Pascal sucht dir heute keine Haushaltsaufgaben aus. 🏢" : "Homeoffice! Dann bleib ich heute in deiner Nähe. 🏠"); return true;
    }
    if (r.type === "darts" && r.darts !== null) {
      await db.from("planner_settings").update({ last_darts: todayB() }).eq("user_id", userId);
      if (r.darts) { const t = await addDarts(db, userId); await reply(`🎯 Darts heute um ${t} ist eingetragen!\nZur Darts-App: ${DARTS_URL}`); await syncEvents(userId); }
      else { await kitty(db, "day", { darts: false }); await reply("Okay, heute kein Darts. Ich frag heute nicht mehr. 🐾"); }
      return true;
    }
    if (r.type === "exception" && r.exception !== null) {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(r.exception_date || "") ? r.exception_date : todayB();
      await kitty(db, "exception", { on: r.exception, date: d });
      const when = d === todayB() ? "Heute" : `Der ${d.slice(8)}.${d.slice(5, 7)}.`;
      await reply(r.exception ? `🎉 ${when} ist ein Ausnahmetag. Genieß es, Kalorien zählen da nicht.` : `${when} ist wieder ein normaler Tag.`); return true;
    }
    if (r.type === "measure" && r.measure) {
      const m = Object.fromEntries(Object.entries(r.measure).filter(([, v]) => typeof v === "number" && v > 0)) as Record<string, number>;
      if (Object.keys(m).length) { await kitty(db, "measure", m); await reply(measureReply(m)); return true; }
    }
    if (r.type === "status") { const s = await kitty(db, "summary"); await reply(`${kcalLine(s)}\n${waterLine(s)}\n🏃‍♀️ Laufband: ${s.treadmill_min ?? 0} Min (Ziel ab 10)`); return true; }
  } catch (e) { console.error("life", e); await reply("Das wollte ich eintragen, aber es hat nicht geklappt. Magst du es nochmal schicken?"); return true; }
  return false;
}

async function processMessage(userId: string, chatId: number | null, parts: unknown[], text: string, kind: "text" | "voice", pending: Pending, reply: (s: string) => Promise<unknown>) {
  const { data: known } = await db.from("planner_tasks").select("id,title,kind,due_date,due_time")
    .eq("user_id", userId).eq("status", "open").or(`due_date.gte.${todayBerlin(-7)},due_date.is.null`)
    .order("created_at", { ascending: false }).limit(40);

  let plan: Plan;
  try {
    plan = await understand(parts, known ?? [], pending);
  } catch (e) {
    await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: kind, raw_text: text || null, error: String(e) });
    await reply("Da hat beim Verstehen was nicht geklappt. Magst du es nochmal schicken?");
    return;
  }
  const knownById = new Map((known ?? []).map((k) => [k.id, k]));

  if ((plan.intent === "answer" || plan.intent === "update") && plan.task_id && knownById.has(plan.task_id)) {
    const cur = knownById.get(plan.task_id)!;
    let patch: Record<string, unknown> = { ...(text ? localValues(text) : {}), ...patchFromPlan(plan) };
    if (!Object.keys(patch).length) {
      try { patch = patchFromPlan(await extractValues(parts, cur.title, cur)); } catch (e) { console.error("extract", e); }
    }
    await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: kind, raw_text: text || null, parsed: { ...plan, applied: patch } });
    if (!Object.keys(patch).length) { await reply("Was genau soll ich ändern? Schreib mir den richtigen Tag oder die richtige Uhrzeit."); return; }
    const t = await patchTask(userId, plan.task_id, patch);
    if (t) await reply(`${plan.intent === "update" ? "Geändert" : "Alles klar"}:\n${line(t)}`);
    await finish(chatId, userId, reply);
    return;
  }
  await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: kind, raw_text: text || null, parsed: plan });
  if (plan.intent === "delete" && plan.task_id && knownById.has(plan.task_id)) {
    const { data: t } = await db.from("planner_tasks").select("title,google_event_id").eq("id", plan.task_id).eq("user_id", userId).maybeSingle();
    if (t?.google_event_id) await googleDelete(userId, t.google_event_id);
    await db.from("planner_tasks").delete().eq("id", plan.task_id).eq("user_id", userId);
    await reply(`Gelöscht: ${t?.title ?? "Eintrag"}`);
    await finish(chatId, userId, reply);
    return;
  }
  if (plan.intent === "skip" && pending) {
    await db.from("planner_tasks").update({ kind: "task" }).eq("id", pending.task_id).eq("user_id", userId);
    await reply("Okay, ich lasse es als Aufgabe ohne Kalendereintrag stehen.");
    await finish(chatId, userId, reply);
    return;
  }
  if (plan.intent === "new") {
    const items = cleanItems(plan.items);
    if (items.length) {
      const rows = items.map((i) => ({ user_id: userId, title: i.title, kind: i.kind, area: i.area, due_date: i.due_date, due_time: i.end_date ? null : i.due_time, duration_min: i.end_date ? null : i.duration_min, all_day: !!i.all_day || !!i.end_date, ...(i.end_date ? { repeat: "daily", repeat_until: i.end_date } : {}), source: chatId === null ? "app" : "telegram" }));
      const { error } = await db.from("planner_tasks").insert(rows);
      if (error) throw error;
      await reply(`Hab ich notiert:\n${rows.map(line).join("\n")}`);
      await finish(chatId, userId, reply);
      return;
    }
  }
  await reply(pending
    ? "Das hab ich nicht ganz verstanden. Sag mir den richtigen Wert, z. B. „Freitag“, „14:30“ oder „2 Std“."
    : "Das hab ich nicht ganz verstanden. Sag mir am besten, welcher Termin und was sich ändert, z. B. „Nageltermin ist um 10 bis 12 Uhr“.");
}

async function handleApp(req: Request): Promise<Response> {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return json({ error: "nicht angemeldet" }, 401);
  const userId = u.user.id;
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text) return json({ messages: [] });
  const { data: s } = await db.from("planner_settings").select("telegram_chat_id").eq("user_id", userId).maybeSingle();
  const chatId = s?.telegram_chat_id ?? null;
  const messages: string[] = [];
  const reply = async (m: string) => { messages.push(m); };
  await processMessage(userId, null, [{ text: `Nachricht der Nutzerin: ${text}` }], text, "text", null, reply);
  if (chatId) {
    const asked = await askNext(chatId, userId);
    if (asked) messages.push("Bei einem Termin fehlt noch was. Kitty fragt dich in Telegram.");
  }
  return json({ messages });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  if (req.headers.get("x-planner-app") === "1") {
    try { return await handleApp(req); }
    catch (e) { console.error(e); return new Response(JSON.stringify({ messages: ["Ups, da ist gerade was schiefgelaufen."] }), { status: 200, headers: { ...CORS, "content-type": "application/json" } }); }
  }
  if (!WEBHOOK_SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) {
    return new Response("forbidden", { status: 403 });
  }
  const update = await req.json();

  try {
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const data = String(cq.data ?? "");
      const reply = (m: string) => say(chatId, m);
      const { data: s } = await db.from("planner_settings").select("user_id,pending_task_id,pending_field").eq("telegram_chat_id", chatId).maybeSingle();
      if (!s) { await tg("answerCallbackQuery", { callback_query_id: cq.id }); return new Response("ok"); }
      const clearButtons = () => tg("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message?.message_id, reply_markup: { inline_keyboard: [] } });
      if (/^(place|darts|mood|water):/.test(data)) {
        await tg("answerCallbackQuery", { callback_query_id: cq.id });
        const [k, v] = data.split(":");
        if (k !== "water") await clearButtons();
        if (k === "place") {
          await kitty(db, "day", { place: v }); await db.from("planner_settings").update({ last_place: todayB() }).eq("user_id", s.user_id);
          await reply(v === "office" ? "Bürotag, alles klar. Heute keine Haushaltsaufgaben für dich. 🏢" : "Homeoffice! Pascal sucht dir bis 9 Uhr zwei Haushaltsaufgaben aus. 🏠");
        } else if (k === "darts") {
          await db.from("planner_settings").update({ last_darts: todayB() }).eq("user_id", s.user_id);
          if (v === "yes") { const t = await addDarts(db, s.user_id); await reply(`🎯 Darts heute um ${t} ist eingetragen!\nZur Darts-App: ${DARTS_URL}`); await syncEvents(s.user_id); }
          else { await kitty(db, "day", { darts: false }); await reply("Okay, heute nicht. Ich frag heute nicht mehr. 🐾"); }
        } else if (k === "mood") {
          await kitty(db, "day", { mood: +v }); await db.from("planner_settings").update({ last_mood: todayB() }).eq("user_id", s.user_id);
          await reply(moodReply(+v) + (+v <= 2 ? "\nMagst du erzählen, was los war? Schreib's mir einfach." : ""));
        } else if (k === "water") {
          const sm = await kitty(db, "water", { amount: +v }); await reply(waterLine(sm));
        }
        return new Response("ok");
      }
      if (data.startsWith("done:")) {
        const id = data.slice(5);
        const { data: cur } = await db.from("planner_tasks").select("repeat,done_dates").eq("id", id).eq("user_id", s.user_id).maybeSingle();
        const upd = cur?.repeat
          ? { done_dates: Array.from(new Set([...(cur.done_dates ?? []), todayBerlin()])) }
          : { status: "done", done_at: new Date().toISOString() };
        const { data: t } = await db.from("planner_tasks").update(upd)
          .eq("id", id).eq("user_id", s.user_id).select("title").maybeSingle();
        await tg("answerCallbackQuery", { callback_query_id: cq.id, text: t ? `Erledigt: ${t.title}` : "Nicht gefunden" });
        return new Response("ok");
      }
      if (data === "draft:ok" || data === "draft:no") {
        await tg("answerCallbackQuery", { callback_query_id: cq.id });
        await clearButtons();
        if (data === "draft:no") {
          await db.from("planner_tasks").delete().eq("user_id", s.user_id).eq("status", "draft");
          await reply("Okay, verworfen. Nichts übernommen.");
        } else {
          const { data: moved } = await db.from("planner_tasks").update({ status: "open" }).eq("user_id", s.user_id).eq("status", "draft").select("id");
          await reply(`Übernommen: ${moved?.length ?? 0} ${moved?.length === 1 ? "Eintrag" : "Einträge"}.`);
          await finish(chatId, s.user_id, reply);
        }
        return new Response("ok");
      }
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      if (!s.pending_task_id) return new Response("ok");
      if (data === "allday" && s.pending_field === "time") await patchTask(s.user_id, s.pending_task_id, { all_day: true });
      else if (data.startsWith("dur:") && s.pending_field === "duration") await patchTask(s.user_id, s.pending_task_id, { duration_min: Number(data.slice(4)) });
      else return new Response("ok");
      await clearButtons();
      await finish(chatId, s.user_id, reply);
      return new Response("ok");
    }

    const msg = update.message;
    if (!msg?.chat?.id) return new Response("ok");
    const chatId: number = msg.chat.id;
    const text: string = msg.text ?? "";
    const reply = (m: string, extra: Record<string, unknown> = {}) => say(chatId, m, extra);

    if (text.startsWith("/start")) {
      const code = text.split(/\s+/)[1];
      if (code) {
        const { data: s } = await db.from("planner_settings").update({ telegram_chat_id: chatId, link_code: null })
          .eq("link_code", code).select("user_id").maybeSingle();
        await reply(s ? "Miau! Wir sind verbunden. Schick mir einfach alles, was ansteht, per Text oder Sprachnachricht." : "Der Code passt leider nicht.");
        return new Response("ok");
      }
    }

    const { data: settings } = await db.from("planner_settings").select("user_id,pending_task_id,pending_field").eq("telegram_chat_id", chatId).maybeSingle();
    if (!settings) {
      await reply("Ich kenne dich noch nicht. Verbinde mich bitte zuerst mit /start und deinem Code.");
      return new Response("ok");
    }
    const userId = settings.user_id;

    if (text.startsWith("/start")) { await reply("Wir kennen uns schon. Schick mir einfach, was ansteht. 🐱"); return new Response("ok"); }
    if (text.startsWith("/heute")) { await listToday(chatId, userId); return new Response("ok"); }
    if (text.startsWith("/wasser")) { const s = await kitty(db, "summary"); await reply(waterLine(s), { reply_markup: waterKeyboard }); return new Response("ok"); }
    if (text.startsWith("/sync")) {
      const asked = await askNext(chatId, userId);
      if (!asked) {
        const n = await syncEvents(userId);
        await reply(n ? `📅 Kalender aktualisiert (${n === 1 ? "1 Termin" : n + " Termine"}).` : "Alles schon im Kalender.");
      }
      return new Response("ok");
    }

    const photo = Array.isArray(msg.photo) && msg.photo.length ? msg.photo[msg.photo.length - 1] : null;
    const imgDoc = msg.document && String(msg.document.mime_type ?? "").startsWith("image/") ? msg.document : null;
    if (photo || imgDoc) {
      await tg("sendChatAction", { chat_id: chatId, action: "typing" });
      const image = await filePart(photo ? photo.file_id : imgDoc.file_id, photo ? "image/jpeg" : imgDoc.mime_type);
      // Erst schauen, was es ist: Health-Screenshot (Apple/Samsung), Essen oder Termine
      let what: any = { type: "calendar" };
      try { what = await gemini([{ text: imagePrompt(msg.caption ?? "") }, image], IMAGE_SCHEMA); } catch (e) { console.error("image", e); }
      if (what.type === "health" && what.health) {
        const h = Object.fromEntries(Object.entries(what.health).filter(([, v]) => v !== null && v !== ""));
        if (h.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(h.date))) delete h.date;
        try { const s = await kitty(db, "health", h); await reply(healthReply(h, s)); }
        catch (e) { console.error(e); await reply("Die Werte hab ich gesehen, aber das Speichern hat nicht geklappt. Magst du es nochmal schicken?"); }
        await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: "text", raw_text: "[Gesundheit] " + (msg.caption ?? ""), parsed: h });
        return new Response("ok");
      }
      if (what.type === "food" && what.food?.length) {
        try { const s = await kitty(db, "food", { items: what.food }); await reply(foodReply(what.food, s) + "\n\nWenn ich mich verschätzt habe, sag mir einfach die richtige Menge."); }
        catch (e) { console.error(e); await reply("Das Essen hab ich erkannt, aber das Speichern hat nicht geklappt."); }
        return new Response("ok");
      }
      let items: Item[] = [];
      try { items = await readScreenshot(image, msg.caption ?? ""); }
      catch (e) {
        await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: "text", raw_text: "[Bild] " + (msg.caption ?? ""), error: String(e) });
        await reply("Ich konnte das Bild gerade nicht lesen. Magst du es nochmal schicken?");
        return new Response("ok");
      }
      await db.from("planner_inbox").insert({ user_id: userId, telegram_chat_id: chatId, message_kind: "text", raw_text: "[Bild] " + (msg.caption ?? ""), parsed: items });
      if (!items.length) { await reply("Auf dem Bild hab ich nichts gefunden, das ich eintragen kann."); return new Response("ok"); }
      await db.from("planner_tasks").delete().eq("user_id", userId).eq("status", "draft");
      const rows = items.map((i) => ({ user_id: userId, title: i.title, kind: i.kind, area: i.area, due_date: i.due_date, due_time: i.due_time, duration_min: i.duration_min, all_day: !!i.all_day, status: "draft", source: "screenshot" }));
      const { error } = await db.from("planner_tasks").insert(rows);
      if (error) throw error;
      await say(chatId, `Das hab ich auf dem Bild gefunden (${rows.length}):\n${rows.map(line).join("\n")}\n\nSoll ich alles übernehmen?`, {
        reply_markup: { inline_keyboard: [[{ text: "✅ Alle übernehmen", callback_data: "draft:ok" }, { text: "✖ Verwerfen", callback_data: "draft:no" }]] },
      });
      return new Response("ok");
    }

    let pending: Pending = null;
    if (settings.pending_task_id && settings.pending_field) {
      const { data: t } = await db.from("planner_tasks").select("title").eq("id", settings.pending_task_id).maybeSingle();
      if (t) pending = { task_id: settings.pending_task_id, title: t.title, field: settings.pending_field };
    }

    if (pending && text.trim()) {
      const qa = quickAnswer(pending.field, text);
      if (qa === "skip") {
        await db.from("planner_tasks").update({ kind: "task" }).eq("id", pending.task_id).eq("user_id", userId);
        await reply("Okay, ich lasse es als Aufgabe ohne Kalendereintrag stehen.");
        await finish(chatId, userId, reply);
        return new Response("ok");
      }
      if (qa) { await patchTask(userId, pending.task_id, qa); await finish(chatId, userId, reply); return new Response("ok"); }
    }

    let parts: unknown[] = [];
    let kind: "text" | "voice" = "text";
    if (msg.voice?.file_id) { kind = "voice"; parts = [await filePart(msg.voice.file_id, "audio/ogg")]; }
    else if (text.trim()) parts = [{ text: `Nachricht der Nutzerin: ${text}` }];
    else return new Response("ok");

    await tg("sendChatAction", { chat_id: chatId, action: "typing" });
    if (!pending && await lifeMessage(userId, chatId, parts, reply)) return new Response("ok");
    await processMessage(userId, chatId, parts, text, kind, pending, reply);
  } catch (e) {
    console.error(e);
    const chatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
    if (chatId) await say(chatId, "Ups, da ist gerade was schiefgelaufen.");
  }
  return new Response("ok");
});
