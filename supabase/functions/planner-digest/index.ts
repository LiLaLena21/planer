import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { kitty, morningHealth, placeKeyboard, dartsKeyboard, moodKeyboard } from "./kitty.ts";

// Morgen-Check-in, Darts-Frage, Stimmungsfrage und Abend-Rueckblick. Wird alle 15 Minuten per pg_cron aufgerufen
// und schickt nur, wenn die passende Uhrzeit (Europe/Berlin) erreicht ist.
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const TZ = "Europe/Berlin";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const say = (chat_id: number, text: string, extra: Record<string, unknown> = {}) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id, text, ...extra }),
  });
const today = (off = 0) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(Date.now() + off * 86400000));
const nowMin = () => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":"); return (+h % 24) * 60 + +m; };
const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const area = (a: string) => (a === "arbeit" ? "Arbeit" : "Privat");
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

function occursOn(x: { due_date: string | null; repeat?: string | null; repeat_until?: string | null }, d: string) {
  if (!x.due_date) return false;
  if (!x.repeat) return x.due_date === d;
  if (d < x.due_date || (x.repeat_until && d > x.repeat_until)) return false;
  const diff = Math.round((Date.parse(d) - Date.parse(x.due_date)) / 86400000);
  const wd = new Date(d + "T12:00:00Z").getUTCDay();
  if (x.repeat === "daily") return true;
  if (x.repeat === "weekly") return diff % 7 === 0;
  if (x.repeat === "biweekly") return diff % 14 === 0;
  if (x.repeat === "monthly") return d.slice(8) === x.due_date.slice(8);
  if (x.repeat === "weekdays") return wd >= 1 && wd <= 5;
  return false;
}
type T = { repeat?: string | null; repeat_until?: string | null; done_dates?: string[]; id: string; title: string; kind: string; area: string; due_date: string | null; due_time: string | null; duration_min: number | null; all_day: boolean; status: string; done_at: string | null };

function evLine(t: T) {
  if (t.all_day || !t.due_time) return `📅 ${t.title} (ganztägig)`;
  const s = toMin(t.due_time);
  return `📅 ${t.due_time.slice(0, 5)}${t.duration_min ? "–" + hm(s + t.duration_min) : ""} ${t.title} · ${area(t.area)}`;
}
const buttons = (list: T[]) => ({ inline_keyboard: list.slice(0, 10).map((t) => [{ text: `✓ ${t.title}`.slice(0, 60), callback_data: `done:${t.id}` }]) });

// Feiertage (Baden-Württemberg) und Urlaub aus dem Kalender: dann keine Büro-Frage
function easter(y: number) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return Date.UTC(y, mo - 1, da); }
async function freeDay(userId: string, d: string) {
  const off = Math.round((Date.parse(d + "T00:00:00Z") - easter(+d.slice(0, 4))) / 86400000);
  if (["01-01", "01-06", "05-01", "10-03", "11-01", "12-25", "12-26"].includes(d.slice(5)) || [-2, 1, 39, 50, 60].includes(off)) return true;
  const { data } = await db.from("planner_tasks").select("due_date,repeat,repeat_until").eq("user_id", userId).eq("kind", "event").neq("status", "draft").ilike("title", "%urlaub%").lte("due_date", d).limit(50);
  return (data ?? []).some((x) => occursOn(x, d));
}

async function morning(chatId: number, userId: string) {
  const t = today();
  const { data } = await db.from("planner_tasks").select("*").eq("user_id", userId).eq("status", "open")
    .or(`due_date.eq.${t},and(kind.eq.task,due_date.lt.${t}),and(kind.eq.task,due_date.is.null),and(repeat.not.is.null,due_date.lte.${t})`).limit(60);
  const all = ((data ?? []) as T[]).filter((x) => !x.repeat || (occursOn(x, t) && !(x.done_dates ?? []).includes(t)));
  const events = all.filter((x) => x.kind === "event" && occursOn(x, t)).sort((a, b) => (a.due_time ?? "").localeCompare(b.due_time ?? ""));
  const tasks = all.filter((x) => x.kind === "task");
  const overdue = tasks.filter((x) => !x.repeat && x.due_date && x.due_date < t);
  const todays = tasks.filter((x) => occursOn(x, t));
  const loose = tasks.filter((x) => !x.due_date);
  let msg = "Guten Morgen! ☀️\n";
  try { msg += "\n" + morningHealth(await kitty(db, "summary")) + "\n"; } catch (e) { console.error("summary", e); }
  if (!events.length && !todays.length && !overdue.length) msg += "\nHeute steht nichts Festes an.";
  if (events.length) msg += `\nTermine:\n${events.map(evLine).join("\n")}\n`;
  const focus = [...overdue, ...todays];
  if (focus.length) msg += `\nFür heute:\n${focus.map((x) => `• ${x.title}${x.due_date && x.due_date < t ? " (überfällig)" : ""}`).join("\n")}\n`;
  if (loose.length) msg += `\nOhne Datum offen: ${loose.length}`;
  msg += "\n\nKommt heute noch was dazu? Schick's mir einfach. Screenshots aus Samsung Health nehm ich auch!";
  await say(chatId, msg, focus.length ? { reply_markup: buttons(focus) } : {});
}

async function evening(chatId: number, userId: string) {
  const t = today(), t1 = today(1);
  const { data } = await db.from("planner_tasks").select("*").eq("user_id", userId).neq("status", "draft")
    .or(`due_date.lte.${t1},due_date.is.null,done_at.gte.${new Date(Date.now() - 86400000).toISOString()}`).limit(120);
  const raw = (data ?? []) as T[];
  const all = raw.filter((x) => !x.repeat);
  const doneToday = all.filter((x) => x.status === "done" && x.done_at && new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(x.done_at)) === t);
  const reps = raw.filter((x) => x.repeat && x.status === "open");
  const repDone = reps.filter((x) => (x.done_dates ?? []).includes(t)).length;
  const openToday = [...all.filter((x) => x.status === "open" && x.kind === "task" && x.due_date && x.due_date <= t),
    ...reps.filter((x) => x.kind === "task" && occursOn(x, t) && !(x.done_dates ?? []).includes(t))];
  const tomorrow = [...all, ...reps].filter((x) => x.status === "open" && x.kind === "event" && occursOn(x, t1)).sort((a, b) => (a.due_time ?? "").localeCompare(b.due_time ?? ""));
  const tomorrowTasks = [...all, ...reps].filter((x) => x.status === "open" && x.kind === "task" && occursOn(x, t1));
  const nDone = doneToday.length + repDone;
  let msg = "Feierabend-Check 🌙\n";
  msg += nDone ? `\nHeute geschafft: ${nDone} ${nDone === 1 ? "Sache" : "Sachen"} 🐱\n` : "\n";
  if (openToday.length) msg += `\nNoch offen von heute:\n${openToday.map((x) => `• ${x.title}`).join("\n")}\nWas erledigt ist, kannst du unten abhaken. Der Rest wandert einfach mit.\n`;
  else msg += "\nVon heute ist nichts mehr offen.\n";
  if (tomorrow.length || tomorrowTasks.length) {
    msg += `\nMorgen:\n${[...tomorrow.map(evLine), ...tomorrowTasks.map((x) => `• ${x.title}`)].join("\n")}\n`;
  }
  msg += "\nKommt für morgen noch was dazu?";
  await say(chatId, msg, openToday.length ? { reply_markup: buttons(openToday) } : {});
}

Deno.serve(async (req) => {
  const { data: c } = await db.from("planner_cron").select("secret").eq("id", 1).maybeSingle();
  if (!c?.secret || req.headers.get("x-cron-secret") !== c.secret) return new Response("forbidden", { status: 403 });
  const force = new URL(req.url).searchParams.get("force");
  const t = today(), n = nowMin(), wd = new Date(t + "T12:00:00Z").getUTCDay(), weekend = wd === 0 || wd === 6;
  const { data: rows } = await db.from("planner_settings").select("user_id,telegram_chat_id,morning_time,evening_time,last_morning,last_evening,last_darts,last_mood,last_place").not("telegram_chat_id", "is", null);
  let sent = 0;
  for (const s of rows ?? []) {
    const due = (time: string, last: string | null) => last !== t && n >= toMin(time) && n < toMin(time) + 60;
    if (force === "morning" || due(s.morning_time, s.last_morning)) {
      await morning(s.telegram_chat_id, s.user_id);
      await db.from("planner_settings").update({ last_morning: t }).eq("user_id", s.user_id); sent++;
      // Unter der Woche: Büro oder Homeoffice?
      if (!weekend && s.last_place !== t && !(await freeDay(s.user_id, t))) {
        await say(s.telegram_chat_id, pick(["Wo arbeitest du heute?", "Büro oder Homeoffice heute?", "Bleibst du heute bei mir oder fährst du ins Büro?"]), { reply_markup: placeKeyboard });
        await db.from("planner_settings").update({ last_place: t }).eq("user_id", s.user_id);
      }
    }
    // Darts: Wochenende mittags (12 Uhr), unter der Woche abends (18 Uhr)
    const free = weekend || await freeDay(s.user_id, t);
    const dartsAt = free ? 12 * 60 : 18 * 60;
    if (force === "darts" || (s.last_darts !== t && n >= dartsAt && n < dartsAt + 60)) {
      let decided = false;
      try { const sm = await kitty(db, "summary"); decided = sm.darts !== null; } catch (e) { console.error(e); }
      await db.from("planner_settings").update({ last_darts: t }).eq("user_id", s.user_id);
      if (!decided || force === "darts") {
        await say(s.telegram_chat_id, pick(["Lust auf eine Runde Darts mit Pascal? 🎯", "Wie wär's heute mit Darts? Ich halte die Pfeile. 🎯", "Darts-Zeit? Pascal wartet bestimmt schon. 🎯"]), { reply_markup: dartsKeyboard(free) });
        sent++;
      }
    }
    if (force === "evening" || due(s.evening_time, s.last_evening)) {
      await evening(s.telegram_chat_id, s.user_id);
      await db.from("planner_settings").update({ last_evening: t }).eq("user_id", s.user_id); sent++;
    }
    // Stimmung: eine Stunde nach dem Abend-Rückblick
    const moodAt = toMin(s.evening_time) + 60;
    if (force === "mood" || (s.last_mood !== t && n >= moodAt && n < moodAt + 60)) {
      await db.from("planner_settings").update({ last_mood: t }).eq("user_id", s.user_id);
      await say(s.telegram_chat_id, pick(["Wie war dein Tag heute?", "Bevor ich mich einrolle: Wie geht's dir heute?", "Wie fühlst du dich heute Abend?"]), { reply_markup: moodKeyboard });
      sent++;
    }
  }
  return new Response(JSON.stringify({ sent }), { headers: { "content-type": "application/json" } });
});
