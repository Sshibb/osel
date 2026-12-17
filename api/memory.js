// Vercel API: долгосрочная память ишака в Supabase.
const clip = (v, n) => String(v || "").slice(0, n);
const json = (res, status, data) => res.status(status).json(data);

async function getUser(token, url, anon) {
  const r = await fetch(url + "/auth/v1/user", {
    headers: { apikey: anon, Authorization: "Bearer " + token }
  });
  if (!r.ok) return null;
  return await r.json().catch(() => null);
}
async function dbRequest(url, service, userId, method, body) {
  const endpoint = url + "/rest/v1/osel_memory?user_id=eq." + encodeURIComponent(userId);
  const headers = {
    apikey: service,
    Authorization: "Bearer " + service,
    "content-type": "application/json"
  };
  if (method === "POST") {
    headers.Prefer = "resolution=merge-duplicates,return=minimal";
    return fetch(url + "/rest/v1/osel_memory?on_conflict=user_id", {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(body)
    });
  }
  return fetch(endpoint + "&select=memory", { headers });
}
async function updateWithGemini(apiKey, model, oldMemory, history) {
  const prompt = [
    "Обнови долгосрочную память о пользователе для персонального ИИ-питомца по истории разговора.",
    "Сохраняй только полезные для будущих разговоров устойчивые факты: интересы, проекты, предпочтения, цели, важный контекст.",
    "Не сохраняй пароли, ключи, точные адреса, контакты, финансовые реквизиты и другие секреты.",
    "Не делай выводов о чувствительных характеристиках. Не сохраняй сведения о здоровье, психическом состоянии, религии, политике, этничности, сексуальности и другие чувствительные личные данные. Не сохраняй случайные одноразовые вопросы.",
    "Объедини новую информацию с прежней памятью, убери повторы и устаревшие сведения.",
    "Верни только обновлённую память обычным текстом на русском, без вступления. Максимум 3500 символов.",
    "\nПРЕЖНЯЯ ПАМЯТЬ:\n" + clip(oldMemory, 3500),
    "\nПОСЛЕДНИЕ СООБЩЕНИЯ:\n" + JSON.stringify(history).slice(0, 9000)
  ].join("\n");
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 900, temperature: 0.2 }
      })
    }
  );
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message || "Gemini memory error " + r.status);
  return clip((d.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim(), 4000);
}

module.exports = async (req, res) => {
  if (req.method !== "GET" && req.method !== "POST" && req.method !== "DELETE") return json(res, 405, { error: "method" });
  const url = clip(process.env.SUPABASE_URL, 500).replace(/\/+$/, "");
  const anon = clip(process.env.SUPABASE_ANON_KEY, 500);
  const service = clip(process.env.SUPABASE_SERVICE_ROLE_KEY, 1000);
  if (!url || !anon || !service) return json(res, 500, { error: "Не заданы SUPABASE_URL, SUPABASE_ANON_KEY и SUPABASE_SERVICE_ROLE_KEY" });
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return json(res, 401, { error: "Нужна авторизация" });
  const user = await getUser(token, url, anon);
  if (!user?.id) return json(res, 401, { error: "Сессия недействительна" });

  try {
    if (req.method === "DELETE") {
      const r = await fetch(url + "/rest/v1/osel_memory?user_id=eq." + encodeURIComponent(user.id), {
        method: "DELETE",
        headers: { apikey: service, Authorization: "Bearer " + service }
      });
      if (!r.ok) return json(res, 502, { error: "Не удалось очистить память" });
      return json(res, 200, { ok: true });
    }
    if (req.method === "GET") {
      const r = await dbRequest(url, service, user.id, "GET");
      const d = await r.json().catch(() => []);
      if (!r.ok) return json(res, 502, { error: "Не удалось прочитать память" });
      return json(res, 200, { memory: d[0]?.memory || "" });
    }
    const body = req.body || {};
    const history = Array.isArray(body.history) ? body.history.slice(-20) : [];
    if (!history.length) return json(res, 400, { error: "Нет истории для обновления" });
    const geminiKey = clip(process.env.GEMINI_API_KEY, 500);
    if (!geminiKey) return json(res, 500, { error: "Не задан GEMINI_API_KEY" });
    const oldMemory = clip(body.memory, 3500);
    const model = clip(process.env.GEMINI_MODEL, 100).replace(/^models\//, "") || "gemini-2.5-flash";
    const memory = await updateWithGemini(geminiKey, model, oldMemory, history);
    const r = await dbRequest(url, service, user.id, "POST", { user_id: user.id, memory, updated_at: new Date().toISOString() });
    if (!r.ok) {
      const err = await r.text().catch(() => "");
      console.error("Supabase memory save:", err);
      return json(res, 502, { error: "Не удалось сохранить память в Supabase" });
    }
    return json(res, 200, { memory });
  } catch (e) {
    console.error("Memory API:", e);
    return json(res, 502, { error: e.message || "memory error" });
  }
};
