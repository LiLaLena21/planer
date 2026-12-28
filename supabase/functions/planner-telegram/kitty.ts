// Kitty: Gesundheit, Essen, Wasser, Stimmung, Arbeitsort und Darts.
// Schreibt über die Funktion kitty_api ins Weight-Projekt (Food Tracker, Weight Tracker, Planer-Gesundheit).
import { createClient } from "npm:@supabase/supabase-js@2";

const W_URL = "https://kpxsnjrdrawjmsdcefxz.supabase.co";
const W_ANON = "sb_publishable_0GkNPLFsZ3rN3UeBEC2lRA_2zS5UYgx";
export const DARTS_URL = "https://lilalena21.github.io/Darts/";
const TZ = "Europe/Berlin";
const wdb = createClient(W_URL, W_ANON, { auth: { persistSession: false } });
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
export const todayB = (off = 0) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(Date.now() + off * 86400000));

let TOKEN = "";
export async function kitty(db: any, action: string, data: Record<string, unknown> = {}) {
  if (!TOKEN) { const { data: c } = await db.from("planner_cron").select("kitty_token").eq("id", 1).maybeSingle(); TOKEN = c?.kitty_token ?? ""; }
  const { data: r, error } = await wdb.rpc("kitty_api", { p_token: TOKEN, p_action: action, p_data: data });
  if (error) throw new Error("kitty_api " + error.message);
  return r as Summary;
}
export type Summary = { date: string; kcal: number; kcal_goal: number; water_ml: number | null; treadmill_min: number | null; sleep_min: number | null; steps: number | null; kg: number | null; cycle_day: number | null; place: string | null; darts: boolean | null; mood: number | null };

const hmin = (m: number) => `${Math.floor(m / 60)} Std ${m % 60 ? (m % 60) + " Min" : ""}`.trim();
const liters = (ml: number) => (ml / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " l";

export function waterLine(s: Summary) {
  const w = s.water_ml ?? 0, left = 2000 - w;
  if (left <= 0) return pick([`${liters(w)} heute. Ziel geschafft, ich bin stolz auf dich! 💧`, `Zwei Liter voll! ${liters(w)} heute. Schnurr. 💧`]);
  return pick([`${liters(w)} heute, noch ${liters(left)} bis zum Ziel. 💧`, `Gluck gluck! Jetzt ${liters(w)}. Noch ${liters(left)}.`, `Brav getrunken. ${liters(w)} von 2 l.`]);
}
export function kcalLine(s: Summary) {
  const left = s.kcal_goal - Math.round(s.kcal);
  return left >= 0 ? `Heute ${Math.round(s.kcal)} kcal, noch ${left} frei.` : `Heute ${Math.round(s.kcal)} kcal, ${-left} über deinem Ziel. Morgen ist ein neuer Tag.`;
}
export function morningHealth(s: Summary) {
  const p: string[] = [];
  if (s.sleep_min) p.push(`Du hast ${hmin(s.sleep_min)} geschlafen${s.sleep_min < 390 ? ", etwas wenig. Mach heute langsam." : "."}`);
  if (s.cycle_day && s.cycle_day <= 3) p.push(`Zyklustag ${s.cycle_day}. Heute nur, was geht. Wärmflasche und Tee sind erlaubt. 🫖`);
  p.push(`Kalorienziel: ${s.kcal_goal} kcal. Trinkziel: 2 l. Laufband: ab 10 Min, 30 Min sind Bonus.`);
  return p.join("\n");
}

const MOODS = ["😣", "😕", "😐", "🙂", "😄"];
export const moodKeyboard = { inline_keyboard: [MOODS.map((e, i) => ({ text: e, callback_data: `mood:${i + 1}` }))] };
export const placeKeyboard = { inline_keyboard: [[{ text: "🏠 Homeoffice", callback_data: "place:home" }, { text: "🏢 Büro", callback_data: "place:office" }]] };
export const dartsKeyboard = (weekend: boolean) => ({ inline_keyboard: [[{ text: weekend ? "🎯 Ja, 16 Uhr" : "🎯 Ja, 19 Uhr", callback_data: "darts:yes" }, { text: "Heute nicht", callback_data: "darts:no" }]] });
export const waterKeyboard = { inline_keyboard: [[{ text: "+250 ml", callback_data: "water:250" }, { text: "+500 ml", callback_data: "water:500" }]] };

export function moodReply(m: number) {
  return m <= 2 ? pick(["Oh nein. Komm her, ich kuschel mich zu dir. Morgen wird besser. 🤍", "Das klingt nach einem schweren Tag. Sei heute lieb zu dir."]) : m === 3 ? pick(["Ein ganz normaler Tag. Auch die braucht man.", "Okay-Tage zählen auch. Schnurr."]) : pick(["Wie schön! Das freut mich. 😺", "Juhu, ein guter Tag! Ich mach einen Purzelbaum."]);
}

// Darts-Termin im Planer anlegen (Google-Sync läuft danach über syncEvents)
function easter(y: number) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return Date.UTC(y, mo - 1, da); }
// Freier Tag: Wochenende, Feiertag (BW) oder Urlaub im Kalender
export async function freeDay(db: any, userId: string, d: string) {
  const wd = new Date(d + "T12:00:00Z").getUTCDay(); if (wd === 0 || wd === 6) return true;
  const off = Math.round((Date.parse(d + "T00:00:00Z") - easter(+d.slice(0, 4))) / 86400000);
  if (["01-01", "01-06", "05-01", "10-03", "11-01", "12-25", "12-26"].includes(d.slice(5)) || [-2, 1, 39, 50, 60].includes(off)) return true;
  const { data } = await db.from("planner_tasks").select("due_date,repeat,repeat_until").eq("user_id", userId).eq("kind", "event").ilike("title", "%urlaub%").lte("due_date", d).limit(50);
  return (data ?? []).some((x: any) => x.due_date === d || (x.repeat === "daily" && x.repeat_until && d <= x.repeat_until));
}
export async function addDarts(db: any, userId: string) {
  const t = todayB(), weekend = await freeDay(db, userId, t);
  const { data: ex } = await db.from("planner_tasks").select("id").eq("user_id", userId).eq("due_date", t).ilike("title", "%darts%").limit(1);
  if (!ex?.length) await db.from("planner_tasks").insert({ user_id: userId, title: "Darts mit Pascal", kind: "event", area: "privat", due_date: t, due_time: weekend ? "16:00" : "19:00", duration_min: 90, all_day: false, source: "telegram" });
  await kitty(db, "day", { darts: true });
  return weekend ? "16:00" : "19:00";
}

export const MEASURES: [string, string][] = [["shoulder", "Schultern"], ["bust", "Brust"], ["underbust", "Unterbrust"], ["waist", "Taille"], ["belly", "Bauch"], ["hip", "Hüfte"], ["thigh", "Oberschenkel"], ["knee", "Knie"], ["calf", "Wade"], ["arm", "Oberarm"]];
export function measureReply(m: Record<string, number>) {
  const l = MEASURES.filter(([k]) => m[k]).map(([k, n]) => `• ${n}: ${String(m[k]).replace(".", ",")} cm`);
  return `📏 Maße eingetragen:\n${l.join("\n")}\n\n${pick(["Danke! Jetzt sehen wir, wie sich alles verändert.", "Notiert. Maße sagen oft mehr als die Waage. 🐾"])}`;
}

// Nachricht verstehen: gehört sie zu Kitty (Essen, Wasser ...) oder zum Planer?
export const ROUTE_SCHEMA = {
  type: "OBJECT",
  properties: {
    type: { type: "STRING", enum: ["planner", "food", "water", "weight", "treadmill", "mood", "place", "darts", "status", "exception", "measure"] },
    exception: { type: "BOOLEAN", nullable: true },
    exception_date: { type: "STRING", nullable: true },
    measure: { type: "OBJECT", nullable: true, properties: Object.fromEntries(MEASURES.map(([k]) => [k, { type: "NUMBER", nullable: true }])) },
    water_ml: { type: "INTEGER", nullable: true },
    kg: { type: "NUMBER", nullable: true },
    minutes: { type: "INTEGER", nullable: true },
    mood: { type: "INTEGER", nullable: true },
    mood_note: { type: "STRING", nullable: true },
    place: { type: "STRING", enum: ["home", "office"], nullable: true },
    darts: { type: "BOOLEAN", nullable: true },
    food: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, amount_g: { type: "NUMBER" }, kcal: { type: "NUMBER" }, carbs: { type: "NUMBER" }, protein: { type: "NUMBER" }, sugar: { type: "NUMBER" } }, required: ["name", "amount_g", "kcal", "carbs", "protein", "sugar"] } },
  },
  required: ["type", "water_ml", "kg", "minutes", "mood", "mood_note", "place", "darts", "food", "exception", "exception_date", "measure"],
};
export const ROUTE_PROMPT = `Du bist Kitty, die Katze in Lenas Planer-App. Ordne ihre Nachricht EINER Art zu (Feld type):
- "food": sie hat etwas gegessen/getrunken mit Kalorien ("Mittag: großer Salat mit Hähnchen", "2 Eier und Speck"). Schätze jede Zutat in food: name (deutsch), amount_g, kcal, carbs, protein, sugar (Gramm). Lena isst ketogen; realistisch schätzen.
- "water": sie hat Wasser/Tee/ungesüßtes getrunken. water_ml (Glas = 250, Flasche = 500, "einen Liter" = 1000). Negative Werte nur, wenn sie sich korrigiert.
- "weight": sie nennt ihr Gewicht. kg.
- "treadmill": Laufband/Gehen auf dem Laufband/Training in Minuten. minutes.
- "mood": wie es ihr geht. mood 1 (sehr schlecht) bis 5 (sehr gut), mood_note kurz in ihren Worten.
- "place": sie sagt, ob sie heute im Büro oder im Homeoffice ist. place.
- "darts": sie will heute Darts spielen (darts true) oder nicht (false).
- "exception": sie will einen Ausnahmetag eintragen (Tag, an dem Kalorien nicht zählen, z. B. Geburtstag, Essen gehen, Feiertag) oder wieder entfernen. exception true/false, exception_date YYYY-MM-DD (heute, wenn nichts genannt; Heute ist ${todayB()}).
- "measure": sie nennt Körpermaße in cm. measure: shoulder (Schultern), bust (Brust), underbust (Unterbrust), waist (Taille), belly (Bauch), hip (Hüfte/Po), thigh (Oberschenkel), knee (Knie), calf (Wade), arm (Oberarm). Nur genannte Werte, sonst null.
- "status": sie fragt nach ihrem Stand (Wasser, Kalorien, wie viel noch).
- "planner": alles andere, vor allem Aufgaben, Termine, Erledigtes, Änderungen an Terminen.
Nicht passende Felder sind null bzw. food eine leere Liste.`;

export const IMAGE_SCHEMA = {
  type: "OBJECT",
  properties: {
    type: { type: "STRING", enum: ["calendar", "health", "food", "other"] },
    health: {
      type: "OBJECT", nullable: true,
      properties: Object.fromEntries(["date", "steps", "active_kcal", "total_kcal", "sleep_min", "sleep_start", "sleep_end", "sleep_deep_min", "sleep_rem_min", "sleep_light_min", "sleep_awake_min", "resting_hr", "hr_min", "hr_max", "hr_avg", "spo2", "exercise_min", "kg", "body_fat"].map((k) => [k, { type: k === "date" || k === "sleep_start" || k === "sleep_end" ? "STRING" : "NUMBER", nullable: true }])),
    },
    food: ROUTE_SCHEMA.properties.food,
  },
  required: ["type", "health", "food"],
};
export const imagePrompt = (caption: string) => `Heute ist ${todayB()} (Europe/Berlin). Was zeigt das Bild? (Feld type)
- "health": ein Screenshot aus Apple Health (iPhone, auch Fitness-App oder Renpho), Samsung Health oder einer ähnlichen Gesundheits-App (Schlaf, Schritte, Herzfrequenz, Gewicht, Körperfett, Training, Kalorienverbrauch). Auch Übersichten wie Apples „Alle Daten“/„Übersicht“ mit mehreren Karten (Schritte, Ruheenergie, Aktive Energie, Herzfrequenz …) sind "health". Lies ALLE sichtbaren Werte in health aus. date: der Tag, zu dem die Werte gehören (YYYY-MM-DD; Schlaf gehört zum Tag des Aufwachens; "Heute" = ${todayB()}, "Gestern" = ${todayB(-1)}; bei Apple steht oft nur Wochentag oder Datum über dem Wert). sleep_min = TATSÄCHLICHE Schlafzeit in Minuten, ohne Wachzeit; NICHT die Zeit im Bett und nicht der Zeitraum vom Einschlafen bis Aufwachen. Samsung: "Tatsächliche Schlafzeit". Apple: "Schlafend"/"Geschlafen" bzw. Summe aus Kern + Tief + REM (NICHT "Im Bett"); Apple-Phasen: Tief → sleep_deep_min, REM → sleep_rem_min, Kern → sleep_light_min, Wach → sleep_awake_min. Apple-Energie: "Aktive Energie"/"Bewegen" → active_kcal; wenn auch "Ruheenergie" zu sehen ist, total_kcal = Aktive Energie + Ruheenergie (nur wenn beide zu sehen sind). Zahlen mit Punkt als Tausendertrenner (z. B. 8.432) sind ganze Zahlen. sleep_start/sleep_end als ISO-Zeit mit +01:00. Nur Werte, die wirklich zu sehen sind, sonst null.
- "food": ein Foto von Essen oder einer Verpackung/Nährwerttabelle. Schätze in food jede Zutat (name deutsch, amount_g, kcal, carbs, protein, sugar).
- "calendar": Termine, Kalender, Dienstplan, Terminbestätigung.
- "other": nichts davon.
${caption ? `Lena schreibt dazu: "${caption}"` : ""}`;

export function healthReply(h: Record<string, any>, s: Summary) {
  const p: string[] = [];
  if (h.sleep_min) p.push(`😴 Schlaf: ${hmin(h.sleep_min)}${h.sleep_deep_min ? ` (Tiefschlaf ${h.sleep_deep_min} Min)` : ""}`);
  if (h.steps) p.push(`👣 Schritte: ${Number(h.steps).toLocaleString("de-DE")}`);
  if (h.resting_hr || h.hr_avg) p.push(`❤️ Puls: ${h.resting_hr ? "Ruhe " + h.resting_hr : ""}${h.resting_hr && h.hr_avg ? ", " : ""}${h.hr_avg ? "Ø " + h.hr_avg : ""}`);
  if (h.kg) p.push(`⚖️ Gewicht: ${String(h.kg).replace(".", ",")} kg`);
  if (h.body_fat) p.push(`Körperfett: ${String(h.body_fat).replace(".", ",")} %`);
  if (h.active_kcal) p.push(`🔥 Aktive Kalorien: ${Math.round(h.active_kcal)}`);
  if (h.exercise_min) p.push(`🏃 Training: ${h.exercise_min} Min`);
  if (h.spo2) p.push(`SpO₂: ${h.spo2} %`);
  const day = h.date && h.date !== s.date ? ` für den ${h.date.slice(8)}.${h.date.slice(5, 7)}.` : "";
  return `Eingetragen${day}:\n${p.join("\n") || "(nichts Lesbares gefunden)"}\n\n${pick(["Danke! Jetzt weiß ich Bescheid. 🐾", "Schnurr, alles notiert.", "Gespeichert, du fleißige Datensammlerin."])}`;
}
export function foodReply(items: { name: string; kcal: number }[], s: Summary & { items?: { name: string; amount_g: number; kcal: number; db: boolean }[] }) {
  const list = s.items?.length ? s.items : items.map((i) => ({ ...i, amount_g: 0, db: false }));
  const total = Math.round(list.reduce((a, i) => a + Number(i.kcal || 0), 0));
  const lines = list.map((i) => `• ${i.name}${i.amount_g ? ` ${Math.round(i.amount_g)} g` : ""}: ${Math.round(i.kcal)} kcal${i.db ? "" : " (geschätzt)"}`).join("\n");
  return `Als eine Mahlzeit eingetragen (${total} kcal):\n${lines}\n\n${kcalLine(s)}`;
}
