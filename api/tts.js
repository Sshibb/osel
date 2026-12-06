// Озвучка ишака через ElevenLabs. Ключ хранится только на сервере.

const hits = new Map();
const LIMIT = 30, WINDOW = 60000;
function limited(ip) {
  const now = Date.now();
  const a = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  a.push(now); hits.set(ip, a);
  if (hits.size > 5000) hits.clear();
  return a.length > LIMIT;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ error: "slow down" });

  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.ELEVENLABS_VOICE_ID || "uvpiNlIfVenoU2clhFbO"; // Vladik — голос ишака по умолчанию
  if (!key || !voice) return res.status(500).json({ error: "tts not configured" });

  const text = String((req.body || {}).text || "").slice(0, 400).trim(); // лимит длины = защита от трат
  if (!text) return res.status(400).json({ error: "empty" });

  const model = process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2";
  const payload = { text, model_id: model };
  if (/multilingual_v2/.test(model)) payload.voice_settings = { stability: 0.35, similarity_boost: 0.8, style: 0.45, use_speaker_boost: true };
  else if (!/v3/.test(model)) payload.voice_settings = { stability: 0.4, similarity_boost: 0.8 };

  try {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify(payload)
      }
    );
    if (!r.ok) {
      console.error("elevenlabs error", r.status, await r.text());
      return res.status(502).json({ error: "tts failed" });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(buf);
  } catch (e) {
    console.error("tts error", e);
    return res.status(500).json({ error: "server" });
  }
};
