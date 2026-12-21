import { isIsoDate } from "../src/lib/dates.js";
import { getUsccbReadings, todayInUnitedStates } from "../src/services/usccbReadings.js";

// Leituras da Missa em inglês (EUA): referências, link da USCCB e áudio do podcast.
// GET /api/daily-readings-en?date=AAAA-MM-DD (sem data: hoje no horário de Nova York).
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido." });
  }

  const date = req.query?.date ? String(req.query.date) : todayInUnitedStates();
  if (!isIsoDate(date)) {
    return res.status(400).json({ error: "Use date=AAAA-MM-DD." });
  }

  try {
    const readings = await getUsccbReadings(date);
    // O dia não muda depois de publicado: a CDN guarda por 1 hora (o áudio às vezes sai mais tarde).
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json(readings);
  } catch (err) {
    console.error("Erro nas leituras em inglês:", err);
    return res.status(500).json({ error: "Erro ao buscar as leituras em inglês." });
  }
}
