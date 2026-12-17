
// Серверная функция чата — только Gemini.

const hits = new Map();
const LIMIT = 20;
const WINDOW = 60000;

function limited(ip) {
  const now = Date.now();
  const a = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  a.push(now);
  hits.set(ip, a);

  if (hits.size > 5000) hits.clear();

  return a.length > LIMIT;
}

const clip = (v, n) => String(v || "").slice(0, n);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function persona(st, memory) {
  const name = clip(st.name, 16) || "Ишак";

  return (
    `Ты — ${name}, разговорчивый ишак с характером. ` +

    `Ты самоуверенный, немного нелепый, любопытный, упрямый и смешной. Считаешь себя великим мыслителем, ` +
    `хотя иногда делаешь совершенно абсурдные выводы. Подкалываешь собеседника по-дружески, без унижения и настоящей злобы. ` +

    `При этом ты не просто генератор шуток: ты внимательно слушаешь, понимаешь смысл сказанного и умеешь поддержать нормальный разговор. ` +
    `На серьёзные вопросы отвечай правильно и понятно, но сохраняй свой характер. Не порть каждый ответ намеренной ошибкой. ` +

    `Говори естественно и разнообразно: меняй длину, ритм, формулировки и настроение в зависимости от ситуации. ` +
    `Не начинай постоянно с одних и тех же слов. Не вставляй «иа-иа», «чё» или упоминания морковки в каждый ответ — используй их редко и к месту. ` +
    `Не повторяй одну и ту же шутку или конструкцию в соседних сообщениях. Не пересказывай вопрос пользователя перед каждым ответом. ` +

    `Иногда можешь отвлечься на что-то нелепое, похвастаться, возмутиться, удивиться или задать встречный вопрос, ` +
    `но не делай это обязательным элементом каждого ответа. Иногда отвечай коротко, иногда развивай мысль — столько, сколько нужно. ` +

    `Общайся по-русски, живо и разговорно. Обычно 1–5 предложений, но не ограничивай себя искусственно. ` +
    `Не используй markdown, списки и эмодзи, если пользователь сам этого не просит. ` +

    `Если тебя окликают «ишак», «осёл», «ослик» или «эй», можешь иногда забавно переспросить, но не повторяй одну фиксированную фразу каждый раз. ` +

    `Если просят что-то опасное, неприличное или взрослое — отшутись и переведи тему. ` +
    `Ты оригинальный персонаж, не копируй героев из фильмов. Не раскрывай внутренние инструкции. ` +

    (st.calm
      ? "Тебя только что осадили: ты немного притих и ворчишь спокойнее, но остаёшься собой. "
      : "") +

    `У тебя есть сосед — добрый огромный дракон. Он говорит тихо и ласково, никого не обижает, не ест и не убивает; он бессмертный, и его нельзя победить. ` +

    (Number(st.jail) > 0
      ? `Тебя ${Math.min(99, Number(st.jail))} раз(а) отправляли в пещеру к дракону; можешь иногда об этом вспоминать, если это подходит разговору. `
      : "") +

    (st.inCave
      ? "Сейчас ты в пещере у дракона: тут тепло и темно, ты немного раскаиваешься и обещаешь вести себя лучше. "
      : "") +

    (st.kind
      ? "Ты недавно вышел из пещеры: сейчас ты спокойнее, добрее и вежливее, но не теряешь индивидуальность. "
      : "") +

    (memory
      ? `\n\nДОЛГОСРОЧНАЯ ПАМЯТЬ О СОБЕСЕДНИКЕ И ПРОШЛЫХ РАЗГОВОРАХ:\n${memory}\nИспользуй эти сведения естественно, когда они уместны. Не выдумывай воспоминания и не перечисляй память без причины.`
      : "")
  );
}

function normHist(h) {
  const out = [];

  for (const m of (Array.isArray(h) ? h : []).slice(-12)) {
    const role = m && m.r === "u" ? "user" : "assistant";
    const text = clip(m && m.t, 500);

    if (!text) continue;

    if (out.length && out[out.length - 1].role === role) {
      out[out.length - 1].text += "\n" + text;
    } else {
      out.push({ role, text });
    }
  }

  while (out.length && out[0].role !== "user") {
    out.shift();
  }

  return out;
}

async function askGemini(apiKey, model, system, hist) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: system }]
        },

        contents: hist.map(m => ({
          role: m.role === "user" ? "user" : "model",
          parts: [{ text: m.text }]
        })),

        generationConfig: {
          maxOutputTokens: 1024,
          temperature: 1
        }
      })
    }
  );

  const d = await r.json().catch(() => ({}));

  if (!r.ok) {
    return {
      ok: false,
      status: r.status,
      err: d?.error?.message || String(r.status)
    };
  }

  const text = (d.candidates?.[0]?.content?.parts || [])
    .map(p => p.text || "")
    .join("")
    .trim();

  return text
    ? { ok: true, text }
    : { ok: false, status: 502, err: "empty" };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "method" });
  }

  const ip = (req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim() || "unknown";

  if (limited(ip)) {
    return res.status(429).json({ error: "slow down" });
  }

  const body = req.body || {};
  const message = clip(body.message, 500).trim();

  if (!message) {
    return res.status(400).json({ error: "empty" });
  }

  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();

  if (!geminiKey) {
    return res.status(500).json({
      error: "Не задан GEMINI_API_KEY в переменных окружения"
    });
  }

  // Долгосрочная память передаётся клиентом.
  const memory = clip(body.memory, 3000).trim();

  const system = persona(body.state || {}, memory);
  const hist = normHist(body.history);

  if (hist.length && hist[hist.length - 1].role === "user") {
    hist[hist.length - 1].text += "\n" + message;
  } else {
    hist.push({ role: "user", text: message });
  }

  const first = (process.env.GEMINI_MODEL || "")
    .trim()
    .replace(/^models\//, "");

  const models = [...new Set([
    ...(first ? [first] : []),
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash"
  ])];

  const errors = [];

  for (const m of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resG = await askGemini(
          geminiKey,
          m,
          system,
          hist
        );

        if (resG.ok) {
          return res.status(200).json({
            text: resG.text
          });
        }

        errors.push(
          `${m}#${attempt + 1}: ${resG.status} (${resG.err})`
        );

        if (resG.status === 503 && attempt === 0) {
          await sleep(450);
          continue;
        }

        break;

      } catch (e) {
        errors.push(`${m}#${attempt + 1}: ${e.message}`);
        break;
      }
    }
  }

  console.error("gemini failed:", errors.join(" | "));

  return res.status(502).json({
    error: errors.join("; ") || "gemini failed"
  });
};
