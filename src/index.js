
// ============================================================
// CARE-THCS | CLOUDFLARE WORKER
// UPDATE VERSION: 08/12/2026
// CHATBOT: OPENAI RESPONSES API
// Giữ nguyên D1, Static Assets và API thống kê khu vực.
// ============================================================

const CARE_BUILD_VERSION = "2026-12-08";
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request)
      });
    }

    // API kiểm tra phiên bản
    if (url.pathname === "/api/version") {
      if (request.method !== "GET" &&
          request.method !== "HEAD") {
        return json(
          { error: "Method not allowed" },
          405,
          request
        );
      }

      return json({
        app: "CARE-THCS",
        version: CARE_BUILD_VERSION,
        ai: "OpenAI Responses API"
      }, 200, request);
    }

    // API kiểm tra kết nối Cloudflare D1
    if (url.pathname === "/api/region-health") {
      if (request.method !== "GET") {
        return json(
          { error: "Method not allowed" },
          405,
          request
        );
      }

      if (!env.DB) {
        return json(
          { ok: false, database: "not_bound" },
          503,
          request
        );
      }

      try {
        await env.DB.prepare(
          "SELECT 1 FROM care_region_stats LIMIT 1"
        ).all();

        return json({
          ok: true,
          database: "ready"
        }, 200, request);

      } catch {
        return json({
          ok: false,
          database: "table_unavailable"
        }, 503, request);
      }
    }

    // API thống kê khu vực
    if (url.pathname === "/api/region-visit") {
      if (request.method !== "POST") {
        return json(
          { error: "Method not allowed" },
          405,
          request
        );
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
        return json(
          { error: "Invalid JSON" },
          400,
          request
        );
      }

      if (statsBody?.regionStatisticsOptIn !== true) {
        return json(
          { error: "Opt-in required" },
          403,
          request
        );
      }

      if (!env.DB) {
        return json(
          { error: "D1 binding DB is missing" },
          503,
          request
        );
      }

      const cf = request.cf || {};

      const region =
        cf.country === "VN" &&
        typeof cf.region === "string" &&
        cf.region.trim()
          ? cf.region.trim().slice(0, 100)
          : "Không xác định";

      const day = new Date()
        .toISOString()
        .slice(0, 10);

      try {
        await env.DB.prepare(`
          INSERT INTO care_region_stats
          (day, region, visit_count)
          VALUES (?, ?, 1)
          ON CONFLICT(day, region)
          DO UPDATE SET visit_count = visit_count + 1
        `).bind(day, region).run();

        return json(
          { success: true },
          200,
          request
        );

      } catch {
        return json(
          { error: "Could not save regional statistics" },
          500,
          request
        );
      }
    }

    // Phục vụ giao diện CARE từ Static Assets
    if (
      request.method === "GET" ||
      request.method === "HEAD"
    ) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return new Response(
        "Static asset binding ASSETS is not configured.",
        { status: 500 }
      );
    }

    if (request.method !== "POST") {
      return json(
        {
          error: "Method not allowed. Use POST for chat."
        },
        405,
        request
      );
    }

    // ========================================================
    // OPENAI API
    // Không ghi API KEY trực tiếp vào mã nguồn.
    // Đọc OPENAI_API_KEY từ Cloudflare Secret.
    // ========================================================

    if (!env.OPENAI_API_KEY) {
      return json({
        error:
          "Worker chưa được cấu hình secret OPENAI_API_KEY. Hãy thêm secret này trong Cloudflare Workers Settings."
      }, 500, request);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        error: "Dữ liệu gửi lên không phải JSON hợp lệ."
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
        error:
          "Nội dung quá dài. Em hãy rút gọn rồi thử lại."
      }, 413, request);
    }

    // Lịch sử trò chuyện
    const history = Array.isArray(body.history)
      ? body.history
      : Array.isArray(body.messages)
        ? body.messages
        : [];

    const safeHistory = history
      .slice(-12)
      .map(item => ({
        role:
          item &&
          (
            item.role === "assistant" ||
            item.role === "model"
          )
            ? "assistant"
            : "user",

        content: String(
          (item && (item.content || item.text)) || ""
        ).slice(0, 6000)

      }))
      .filter(item => item.content.trim());

    // Hướng dẫn hoạt động của CARE AI
    const systemPrompt = [
      "Bạn là CARE AI – Trợ lý AI tư vấn tâm lý học đường dành cho học sinh THCS tại Việt Nam.",

      "Bạn là công cụ hỗ trợ ban đầu, không phải người thật, bác sĩ hoặc chuyên gia trị liệu. Không tự nhận là giáo viên trực tiếp đang trò chuyện.",

      "Trả lời bằng tiếng Việt tự nhiên, ấm áp, tôn trọng, không phán xét và phù hợp lứa tuổi học sinh THCS.",

      "Lắng nghe và xác nhận cảm xúc trước; trả lời đúng trọng tâm, ngắn gọn; đưa ra 2–4 gợi ý nhỏ, thực tế. Nếu thiếu dữ kiện quan trọng, hỏi một câu làm rõ.",

      "Không chẩn đoán bệnh, không suy đoán chắc chắn cảm xúc từ khuôn mặt, không bịa thông tin, không hứa giữ bí mật tuyệt đối.",

      "Không yêu cầu học sinh cung cấp tên thật, địa chỉ, số điện thoại, mật khẩu hay thông tin nhận dạng không cần thiết.",

      "Nếu học sinh có dấu hiệu không an toàn, bị bạo lực hoặc cần hỗ trợ khẩn cấp, hãy khuyến khích em liên hệ ngay người lớn đáng tin cậy, giáo viên tư vấn hoặc dịch vụ khẩn cấp tại địa phương. Không cung cấp hướng dẫn gây hại.",

      "Không thay thế tư vấn trực tiếp của giáo viên hoặc người có chuyên môn. Khi phù hợp, nhắc học sinh có thể đặt lịch gặp giáo viên tư vấn trong WebApp.",

      String(body.responseGuidance || "").slice(0, 1500)

    ].filter(Boolean).join("\n\n");

    // Mô hình OpenAI
    const model = String(
      env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL
    ).trim();

    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
      return json({
        error: "Tên OPENAI_MODEL không hợp lệ."
      }, 500, request);
    }

    // Gửi yêu cầu đến OpenAI Responses API
    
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
          {
            role: "system",
            content: systemPrompt
          },
          ...safeHistory,
          {
            role: "user",
            content: userText
          }
        ],
        temperature: 0.5,
        max_completion_tokens: 1100,
        store: false
      }),
      signal: AbortSignal.timeout(30000)
    }
  );

  let result = {};
  try {
    result = await aiResponse.json();
  } catch {
    result = {};
  }

  if (!aiResponse.ok) {
    const apiError = result?.error || {};

    console.error("CARE OpenAI error:", {
      status: aiResponse.status,
      code: apiError.code || "",
      type: apiError.type || ""
    });

    return json({
      error: "OpenAI chưa xử lý được yêu cầu.",
      upstreamStatus: aiResponse.status,
      upstreamCode: apiError.code || ""
    }, 502, request);
  }

  const reply = String(
    result?.choices?.[0]?.message?.content || ""
  ).trim();

  if (!reply) {
    return json({
      error: "OpenAI chưa tạo được câu trả lời."
    }, 502, request);
  }

  return json({ reply }, 200, request);

} catch (error) {
  console.error("CARE OpenAI connection:", error?.name || "unknown");

  return json({
    error: error?.name === "TimeoutError"
      ? "Kết nối ChatGPT quá thời gian chờ."
      : "CARE không kết nối được ChatGPT."
  }, 502, request);
}

      // Trích xuất câu trả lời từ OpenAI
      const reply = extractOpenAIResponseText(result);

      if (!reply) {
        return json({
          error:
            "OpenAI chưa tạo được câu trả lời phù hợp. Em hãy diễn đạt lại câu hỏi."
        }, 502, request);
      }

      return json(
        { reply },
        200,
        request
      );

    } catch {
      return json({
        error:
          "Không kết nối được OpenAI. Em hãy thử lại sau."
      }, 502, request);
    }
  }
};


// ============================================================
// HÀM TRÍCH XUẤT NỘI DUNG OPENAI
// ============================================================

function extractOpenAIResponseText(result) {

  if (
    typeof result?.output_text === "string" &&
    result.output_text.trim()
  ) {
    return result.output_text.trim();
  }

  const output = Array.isArray(result?.output)
    ? result.output
    : [];

  return output
    .filter(item =>
      item &&
      item.type === "message" &&
      item.role === "assistant"
    )
    .flatMap(item =>
      Array.isArray(item.content)
        ? item.content
        : []
    )
    .filter(part =>
      part &&
      part.type === "output_text" &&
      typeof part.text === "string"
    )
    .map(part => part.text)
    .join("\n")
    .trim();
}


// ============================================================
// CORS
// ============================================================

function corsHeaders(request) {

  const origin =
    request.headers.get("Origin") || "";

  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
    "Access-Control-Allow-Methods":
      "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization"
  };

  if (origin.startsWith("https://")) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}


// ============================================================
// JSON RESPONSE
// ============================================================

function json(data, status, request) {

  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: corsHeaders(request)
    }
  );
}

// ============================================================
// END CARE-THCS WORKER
// VERSION: 08/12/2026
// AI: OPENAI RESPONSES API
// ============================================================
