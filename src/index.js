
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request)
      });
    }

    // Giữ nguyên chức năng kiểm tra D1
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

    // Giữ nguyên thống kê khu vực có sự đồng ý
    if (url.pathname === "/api/region-visit") {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed" }, 405, request);
      }

      if (env.REGION_STATS_ENABLED !== "true") {
        return json({
          error: "Regional statistics are not enabled"
        }, 403, request);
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
      const region =
        cf.country === "VN" &&
        typeof cf.region === "string" &&
        cf.region.trim()
          ? cf.region.trim().slice(0, 100)
          : "Không xác định";

      const day = new Date().toISOString().slice(0, 10);

      try {
        await env.DB.prepare(`
          INSERT INTO care_region_stats
          (day, region, visit_count)
          VALUES (?, ?, 1)
          ON CONFLICT(day, region)
          DO UPDATE SET visit_count = visit_count + 1
        `).bind(day, region).run();

        return json({ success: true }, 200, request);
      } catch {
        return json({
          error: "Could not save regional statistics"
        }, 500, request);
      }
    }

    // Phục vụ giao diện WebApp
    if (request.method === "GET" || request.method === "HEAD") {
      if (env.ASSETS) return env.ASSETS.fetch(request);

      return new Response(
        "Static asset binding ASSETS is not configured.",
        { status: 500 }
      );
    }

    if (request.method !== "POST") {
      return json({
        error: "Method not allowed. Use POST for chat."
      }, 405, request);
    }

    // Cấu hình khóa OpenAI
    if (!env.OPENAI_API_KEY) {
      return json({
        error: "Worker chưa cấu hình OPENAI_API_KEY."
      }, 500, request);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({
        error: "Dữ liệu JSON không hợp lệ."
      }, 400, request);
    }

    const userText = String(
      body.message || body.input || ""
    ).trim();

    if (!userText) {
      return json({
        error: "Vui lòng nhập nội dung cần tư vấn."
      }, 400, request);
    }

    if (userText.length > 12000) {
      return json({
        error: "Nội dung quá dài, vui lòng rút gọn."
      }, 413, request);
    }

    // Chuyển lịch sử trò chuyện sang định dạng OpenAI
    const history = Array.isArray(body.history)
      ? body.history
      : Array.isArray(body.messages)
        ? body.messages
        : [];

    const safeHistory = history.slice(-12)
      .map(item => ({
        role:
          item?.role === "assistant" ||
          item?.role === "model"
            ? "assistant"
            : "user",
        content: String(
          item?.content || item?.text || ""
        ).slice(0, 6000)
      }))
      .filter(item => item.content.trim());

    const systemPrompt = [
      "Bạn là CARE AI, trợ lý AI hỗ trợ tâm lý học đường cho học sinh THCS tại Việt Nam.",
      "Bạn là công cụ hỗ trợ, không phải chuyên gia trị liệu hay giáo viên đang trực tiếp trò chuyện.",
      "Hãy xưng cô và gọi học sinh là em, với giọng điệu gần gũi, ấm áp và tôn trọng.",
      "Lắng nghe và công nhận cảm xúc của học sinh trước khi đưa ra gợi ý.",
      "Nếu học sinh chia sẻ bản đồ cảm xúc, hãy xem xét đầy đủ cường độ, nguyên nhân, suy nghĩ, biểu hiện và nhu cầu.",
      "Không chẩn đoán bệnh, không khẳng định chắc chắn trạng thái tâm lý của học sinh.",
      "Đưa ra những lời khuyên thiết thực, phù hợp với lứa tuổi THCS.",
      "Không yêu cầu thông tin nhận dạng cá nhân không cần thiết.",
      "Nếu có dấu hiệu nguy hiểm hoặc cần hỗ trợ khẩn cấp, hãy hướng dẫn học sinh liên hệ ngay người lớn đáng tin cậy, giáo viên tư vấn hoặc dịch vụ khẩn cấp tại địa phương.",
      "Khuyến khích học sinh kết nối giáo viên tư vấn khi cần.",
      String(body.responseGuidance || "").slice(0, 1500)
    ].join("\n\n");

    const model = String(
      env.OPENAI_MODEL || "gpt-4o-mini"
    ).trim();

    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
      return json({
        error: "OPENAI_MODEL không hợp lệ."
      }, 500, request);
    }

    try {
      const aiResponse = await fetch(
        "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${env.OPENAI_API_KEY}`
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemPrompt },
              ...safeHistory,
              { role: "user", content: userText }
            ],
            temperature: 0.5,
            max_tokens: 1100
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
        let errorMessage =
          "CARE AI chưa xử lý được yêu cầu. Em hãy thử lại sau.";

        if (aiResponse.status === 401) {
          errorMessage = "Khóa OpenAI API không hợp lệ.";
        } else if (aiResponse.status === 403) {
          errorMessage = "OpenAI từ chối quyền truy cập.";
        } else if (aiResponse.status === 404) {
          errorMessage = "Không tìm thấy mô hình OpenAI đã cấu hình.";
        } else if (aiResponse.status === 429) {
          errorMessage = "OpenAI đã đạt giới hạn sử dụng hoặc hạn mức.";
        }

        return json({ error: errorMessage }, 502, request);
      }

      const reply = String(
        result.choices?.[0]?.message?.content || ""
      ).trim();

      if (!reply) {
        return json({
          error: "CARE AI chưa tạo được câu trả lời."
        }, 502, request);
      }

      return json({ reply }, 200, request);

    } catch {
      return json({
        error: "Không thể kết nối OpenAI. Em hãy thử lại sau."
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

function json(data, status, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request)
  });
}
