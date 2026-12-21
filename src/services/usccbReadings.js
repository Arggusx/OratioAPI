// Leituras da Missa em inglês (Estados Unidos), para a versão em inglês do site.
//
// O texto das leituras (Lecionário/NABRE) é © CCD e não tem API: a resposta traz só
// as referências, o link para a página do dia no site da USCCB e o áudio oficial do
// podcast da USCCB, que o site toca a partir do próprio MP3 publicado por eles.
//
// - Referências: API "Liturgical Calendar" (calendário nacional dos EUA).
// - Áudio: feed do podcast "Daily Mass Reading" da USCCB (MP3 no SoundCloud).

const LITCAL_URL = "https://litcal.johnromanodorazio.com/api/dev/calendar/nation/US";
const PODCAST_FEED = "https://feeds.feedburner.com/usccb/zhqs";
const USCCB_READINGS = "https://bible.usccb.org/bible/readings";
const TIME_ZONE = "America/New_York";

const CALENDAR_TTL_MS = 24 * 60 * 60 * 1000;
const FEED_TTL_MS = 3 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10000;

// Graus da API Liturgical Calendar.
const GRADE = { WEEKDAY: 0, MEMORIAL: 3, FEAST: 4 };

const calendars = new Map(); // ano litúrgico -> { at, events }
let feed = { at: 0, episodes: null };

export function todayInUnitedStates() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

async function fetchWithTimeout(url, type) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: type } });
    if (!response.ok) throw new Error(`HTTP ${response.status} em ${url}`);
    return type.includes("json") ? await response.json() : await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Eventos do ano litúrgico (do 1º Domingo do Advento do ano anterior até o sábado antes do Advento). */
async function liturgicalYear(year) {
  const cached = calendars.get(year);
  if (cached && Date.now() - cached.at < CALENDAR_TTL_MS) return cached.events;
  const data = await fetchWithTimeout(`${LITCAL_URL}/${year}?locale=en&return_type=JSON`, "application/json");
  const events = Array.isArray(data?.litcal) ? data.litcal : [];
  calendars.set(year, { at: Date.now(), events });
  return events;
}

async function eventsOn(date) {
  const year = Number(date.slice(0, 4));
  // Dezembro pode já pertencer ao ano litúrgico seguinte (o Advento começa no fim de novembro).
  for (const liturgical of [year, year + 1]) {
    const found = (await liturgicalYear(liturgical)).filter((e) => e.date?.startsWith(date));
    if (found.length) return found;
  }
  return [];
}

/** "A|B" na API são leituras alternativas: "A or B". */
function cite(value) {
  const text = String(value || "").trim();
  return text ? text.split("|").map((s) => s.trim()).filter(Boolean).join(" or ") : null;
}

function normalizeReadings(readings, mass = null) {
  const set = {
    mass,
    firstReading: cite(readings.first_reading),
    psalm: cite(readings.responsorial_psalm),
    secondReading: cite(readings.second_reading),
    acclamation: cite(readings.gospel_acclamation),
    gospel: cite(readings.gospel),
  };
  return set.firstReading || set.gospel ? set : null;
}

/** Uma ou mais Missas (no Natal: noite, aurora e dia). */
function readingSets(readings) {
  if (!readings || typeof readings !== "object") return [];
  if ("first_reading" in readings || "gospel" in readings) {
    return [normalizeReadings(readings)].filter(Boolean);
  }
  return Object.entries(readings)
    .map(([mass, value]) => (value && typeof value === "object" ? normalizeReadings(value, mass) : null))
    .filter(Boolean);
}

/**
 * Celebração do dia e as leituras que a USCCB costuma pôr na página dele.
 * Nas memórias, a página da USCCB traz as leituras do dia de semana; quando a API
 * só tem as leituras próprias da memória, as referências ficam de fora (fica o link).
 */
function pickDay(events) {
  const day = events.filter((e) => !e.is_vigil_mass);
  if (!day.length) return { celebration: null, readings: [] };
  const top = day.reduce((best, e) => (e.grade > best.grade ? e : best));
  const weekday = day.find((e) => e.grade === GRADE.WEEKDAY);
  // Memória facultativa ou comemoração: o dia continua sendo o dia de semana.
  const main = top.grade < GRADE.MEMORIAL && weekday ? weekday : top;

  let readings = [];
  if (main.grade >= GRADE.FEAST) readings = readingSets(main.readings);
  else if (weekday) readings = readingSets(weekday.readings);

  return {
    celebration: {
      name: main.name,
      grade: main.grade,
      rank: main.grade_lcl || null,
      color: Array.isArray(main.color) ? main.color : [],
      season: main.liturgical_season || null,
    },
    readings,
    memorial: top.grade > GRADE.WEEKDAY && top.grade <= GRADE.MEMORIAL ? top.name : null,
  };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function decode(text) {
  return text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Episódios do podcast por data (AAAA-MM-DD). */
async function podcastEpisodes() {
  if (feed.episodes && Date.now() - feed.at < FEED_TTL_MS) return feed.episodes;
  const xml = await fetchWithTimeout(PODCAST_FEED, "application/rss+xml, application/xml");
  const episodes = new Map();
  for (const item of xml.split("<item>").slice(1)) {
    const title = item.match(/<title>([^<]*)<\/title>/)?.[1] || "";
    const when = title.match(/for ([A-Za-z]+) (\d{1,2}), (\d{4})/);
    const enclosure = item.match(/<enclosure[^>]*url="([^"]+)"/)?.[1];
    if (!when || !enclosure) continue;
    const month = MONTHS.indexOf(when[1].toLowerCase());
    if (month < 0) continue;
    const date = `${when[3]}-${String(month + 1).padStart(2, "0")}-${when[2].padStart(2, "0")}`;
    if (episodes.has(date)) continue;
    const url = decode(enclosure);
    if (!url.startsWith("https://")) continue;
    episodes.set(date, {
      url,
      duration: item.match(/<itunes:duration>([^<]*)<\/itunes:duration>/)?.[1] || null,
      title: decode(title),
    });
  }
  feed = { at: Date.now(), episodes };
  return episodes;
}

function usccbPage(date) {
  const [year, month, day] = date.split("-");
  return `${USCCB_READINGS}/${month}${day}${year.slice(2)}.cfm`;
}

export async function getUsccbReadings(date = todayInUnitedStates()) {
  const [calendar, audio] = await Promise.allSettled([eventsOn(date), podcastEpisodes()]);
  const day = calendar.status === "fulfilled" ? pickDay(calendar.value) : { celebration: null, readings: [] };
  if (calendar.status === "rejected") console.error("Liturgical Calendar indisponível:", calendar.reason);
  if (audio.status === "rejected") console.error("Feed do podcast da USCCB indisponível:", audio.reason);

  return {
    date,
    celebration: day.celebration,
    memorial: day.memorial || null,
    readings: day.readings,
    usccbUrl: usccbPage(date),
    audio: audio.status === "fulfilled" ? audio.value.get(date) || null : null,
    sources: {
      citations: "Liturgical Calendar API (litcal.johnromanodorazio.com), calendar of the United States",
      text: "Lectionary for Mass © Confraternity of Christian Doctrine (CCD), at bible.usccb.org",
      audio: "USCCB Daily Mass Reading podcast",
    },
  };
}
