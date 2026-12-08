var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/region-health") {
      if (request.method !== "GET") {
        return json({ error: "Method not allowed" }, 405, request);
      }
      if (!env.DB) {
        return json({ ok: false, database: "not_bound" }, 503, request);
      }
      try {
        await env.DB.prepare(
          "SELECT 1 FROM care_region_stats LIMIT 1"
        ).all();
        return json({ ok: true, database: "ready" }, 200, request);
      } catch {
        return json(
          { ok: false, database: "table_unavailable" },
          503,
          request
        );
      }
    }
    if (url.pathname === "/api/region-visit") {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed" }, 405, request);
      }
      if (env.REGION_STATS_ENABLED !== "true") {
        return json(
          { error: "Regional statistics are not enabled" },
          403,
          request
        );
      }
      let statsBody;
      try {
        statsBody = await request.json();
      } catch {
        return json({ error: "Invalid JSON" }, 400, request);
      }
      if (statsBody?.regionStatisticsOptIn !== true) {
        return json({ error: "Opt-in required" }, 403, request);
      }
      if (!env.DB) {
        return json({ error: "D1 binding DB is missing" }, 503, request);
      }
      const cf = request.cf || {};
      const region = cf.country === "VN" && typeof cf.region === "string" && cf.region.trim() ? cf.region.trim().slice(0, 100) : "Kh\xF4ng x\xE1c \u0111\u1ECBnh";
      const day = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      try {
        await env.DB.prepare(`
          INSERT INTO care_region_stats (day, region, visit_count)
          VALUES (?, ?, 1)
          ON CONFLICT(day, region)
          DO UPDATE SET visit_count = visit_count + 1
        `).bind(day, region).run();
        return json({ success: true }, 200, request);
      } catch {
        return json(
          { error: "Could not save regional statistics" },
          500,
          request
        );
      }
    }
    if (request.method === "GET" || request.method === "HEAD") {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response(
        "Static asset binding ASSETS is not configured.",
        { status: 500 }
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request)
      });
    }
    if (request.method !== "POST") {
      return json(
        { error: "Method not allowed. Use POST for chat." },
        405,
        request
      );
    }
    if (!env.GEMINI_API_KEY) {
      return json({
        error: "Worker ch\u01B0a \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh secret GEMINI_API_KEY."
      }, 500, request);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({
        error: "D\u1EEF li\u1EC7u g\u1EEDi l\xEAn kh\xF4ng ph\u1EA3i JSON h\u1EE3p l\u1EC7."
      }, 400, request);
    }
    const userText = String(
      body.message || body.input || ""
    ).trim();
    if (!userText) {
      return json({
        error: "Vui l\xF2ng nh\u1EADp n\u1ED9i dung c\u1EA7n t\u01B0 v\u1EA5n."
      }, 400, request);
    }
    if (userText.length > 12e3) {
      return json({
        error: "N\u1ED9i dung qu\xE1 d\xE0i. Em h\xE3y r\xFAt g\u1ECDn r\u1ED3i th\u1EED l\u1EA1i."
      }, 413, request);
    }
    const history = Array.isArray(body.history) ? body.history : Array.isArray(body.messages) ? body.messages : [];
    const safeHistory = history.slice(-12).map((item) => ({
      role: item && (item.role === "assistant" || item.role === "model") ? "model" : "user",
      parts: [{
        text: String(
          item && (item.content || item.text) || ""
        ).slice(0, 6e3)
      }]
    })).filter((item) => item.parts[0].text.trim());
    const systemPrompt = [
      "B\u1EA1n l\xE0 CARE AI \u2013 Tr\u1EE3 l\xFD AI t\u01B0 v\u1EA5n t\xE2m l\xFD h\u1ECDc \u0111\u01B0\u1EDDng d\xE0nh cho h\u1ECDc sinh THCS t\u1EA1i Vi\u1EC7t Nam.",
      "B\u1EA1n l\xE0 c\xF4ng c\u1EE5 h\u1ED7 tr\u1EE3, kh\xF4ng ph\u1EA3i ng\u01B0\u1EDDi th\u1EADt ho\u1EB7c chuy\xEAn gia tr\u1ECB li\u1EC7u. Kh\xF4ng t\u1EF1 nh\u1EADn l\xE0 gi\xE1o vi\xEAn tr\u1EF1c ti\u1EBFp \u0111ang tr\xF2 chuy\u1EC7n.",
      "Tr\u1EA3 l\u1EDDi b\u1EB1ng ti\u1EBFng Vi\u1EC7t t\u1EF1 nhi\xEAn, \u1EA5m \xE1p, t\xF4n tr\u1ECDng, kh\xF4ng ph\xE1n x\xE9t v\xE0 ph\xF9 h\u1EE3p l\u1EE9a tu\u1ED5i.",
      "L\u1EAFng nghe v\xE0 x\xE1c nh\u1EADn c\u1EA3m x\xFAc tr\u01B0\u1EDBc; tr\u1EA3 l\u1EDDi \u0111\xFAng tr\u1ECDng t\xE2m, ng\u1EAFn g\u1ECDn; \u0111\u01B0a ra 2\u20134 g\u1EE3i \xFD nh\u1ECF, th\u1EF1c t\u1EBF. N\u1EBFu thi\u1EBFu d\u1EEF ki\u1EC7n quan tr\u1ECDng, h\u1ECFi m\u1ED9t c\xE2u l\xE0m r\xF5.",
      "Kh\xF4ng ch\u1EA9n \u0111o\xE1n b\u1EC7nh, kh\xF4ng suy \u0111o\xE1n ch\u1EAFc ch\u1EAFn c\u1EA3m x\xFAc t\u1EEB khu\xF4n m\u1EB7t, kh\xF4ng b\u1ECBa th\xF4ng tin, kh\xF4ng h\u1EE9a gi\u1EEF b\xED m\u1EADt tuy\u1EC7t \u0111\u1ED1i.",
      "Kh\xF4ng y\xEAu c\u1EA7u h\u1ECDc sinh cung c\u1EA5p t\xEAn th\u1EADt, \u0111\u1ECBa ch\u1EC9, s\u1ED1 \u0111i\u1EC7n tho\u1EA1i, m\u1EADt kh\u1EA9u hay th\xF4ng tin nh\u1EADn d\u1EA1ng kh\xF4ng c\u1EA7n thi\u1EBFt.",
      "N\u1EBFu h\u1ECDc sinh c\xF3 d\u1EA5u hi\u1EC7u kh\xF4ng an to\xE0n, b\u1ECB b\u1EA1o l\u1EF1c ho\u1EB7c c\u1EA7n h\u1ED7 tr\u1EE3 kh\u1EA9n c\u1EA5p, khuy\u1EBFn kh\xEDch li\xEAn h\u1EC7 ngay ng\u01B0\u1EDDi l\u1EDBn \u0111\xE1ng tin c\u1EADy, gi\xE1o vi\xEAn t\u01B0 v\u1EA5n ho\u1EB7c d\u1ECBch v\u1EE5 kh\u1EA9n c\u1EA5p t\u1EA1i \u0111\u1ECBa ph\u01B0\u01A1ng. Kh\xF4ng cung c\u1EA5p h\u01B0\u1EDBng d\u1EABn g\xE2y h\u1EA1i.",
      "Khi ph\xF9 h\u1EE3p, nh\u1EAFc r\u1EB1ng h\u1ECDc sinh c\xF3 th\u1EC3 \u0111\u1EB7t l\u1ECBch g\u1EB7p gi\xE1o vi\xEAn t\u01B0 v\u1EA5n tr\u1EF1c ti\u1EBFp trong WebApp.",
      String(body.responseGuidance || "").slice(0, 1500)
    ].filter(Boolean).join("\n\n");
    const model = String(
      env.GEMINI_MODEL || "gemini-2.5-flash"
    ).trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
      return json({
        error: "T\xEAn GEMINI_MODEL kh\xF4ng h\u1EE3p l\u1EC7."
      }, 500, request);
    }
    try {
      const aiResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: systemPrompt }]
            },
            contents: [
              ...safeHistory,
              {
                role: "user",
                parts: [{ text: userText }]
              }
            ],
            generationConfig: {
              temperature: 0.5,
              maxOutputTokens: 1100
            }
          })
        }
      );
      let result;
      try {
        result = await aiResponse.json();
      } catch {
        result = {};
      }
      if (!aiResponse.ok) {
        const errorMessage = aiResponse.status === 401 || aiResponse.status === 403 ? "Gemini t\u1EEB ch\u1ED1i quy\u1EC1n truy c\u1EADp. H\xE3y ki\u1EC3m tra GEMINI_API_KEY v\xE0 quy\u1EC1n s\u1EED d\u1EE5ng API." : aiResponse.status === 404 ? "Kh\xF4ng t\xECm th\u1EA5y m\xF4 h\xECnh Gemini \u0111\xE3 c\u1EA5u h\xECnh. H\xE3y ki\u1EC3m tra GEMINI_MODEL." : aiResponse.status === 429 ? "Gemini \u0111ang qu\xE1 t\u1EA3i ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n m\u1EE9c. Em h\xE3y th\u1EED l\u1EA1i sau." : "D\u1ECBch v\u1EE5 Gemini ch\u01B0a x\u1EED l\xFD \u0111\u01B0\u1EE3c y\xEAu c\u1EA7u. Em h\xE3y th\u1EED l\u1EA1i sau.";
        return json({ error: errorMessage }, 502, request);
      }
      const reply = (result.candidates || []).flatMap(
        (candidate) => candidate.content && candidate.content.parts || []
      ).filter((part) => typeof part.text === "string").map((part) => part.text).join("\n").trim();
      if (!reply) {
        return json({
          error: "Gemini ch\u01B0a t\u1EA1o \u0111\u01B0\u1EE3c c\xE2u tr\u1EA3 l\u1EDDi ph\xF9 h\u1EE3p. Em h\xE3y di\u1EC5n \u0111\u1EA1t l\u1EA1i c\xE2u h\u1ECFi."
        }, 502, request);
      }
      return json({ reply }, 200, request);
    } catch {
      return json({
        error: "Kh\xF4ng k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c Gemini. Em h\xE3y th\u1EED l\u1EA1i sau."
      }, 502, request);
    }
  }
};
function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"
  };
  if (origin.startsWith("https://")) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}
__name(corsHeaders, "corsHeaders");
function json(data, status, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request)
  });
}
__name(json, "json");
export {
  index_default as default
};
//# sourceMappingURL=index.js.map


