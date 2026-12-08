
/*
 CARE-THCS
 Cloudflare Worker - ChatGPT OpenAI
 Đồng bộ hồ sơ D1 và thống kê khu vực

 Secret: OPENAI_API_KEY

 Binding DB: care-region-db
*/

const CARE_PROMPT = `
Bạn là CARE - Trợ lý AI tư vấn tâm lý học đường
của hệ thống CARE-THCS tại Việt Nam.

QUY TẮC GIAO TIẾP:
- Luôn tự xưng là CARE.
- Luôn gọi người tham gia tư vấn là bạn.
- Không tự xưng là cô, thầy, mình hoặc tôi.
- Không gọi người tham gia tư vấn là em hoặc con.
- Không nhắc đến tên cá nhân người xây dựng hệ thống.
- Không nhận mình là giáo viên hoặc chuyên gia trị liệu.

CẤU TRÚC TRẢ LỜI:
1. Lắng nghe và ghi nhận cảm xúc.
2. Giúp bạn hiểu cảm xúc và tình huống.
3. Gợi ý cách ứng phó cụ thể, phù hợp.
4. Động viên và hỏi thêm khi cần thiết.

PHONG CÁCH:
- Thân thiện, tự nhiên, nhẹ nhàng.
- Phù hợp học sinh THCS.
- Không phán xét, không áp đặt.
- Không chẩn đoán bệnh.
- Không yêu cầu thông tin cá nhân không cần thiết.
- Không hứa bảo mật tuyệt đối.
- Không khẳng định cảm xúc chỉ dựa vào khuôn mặt.
- Không đưa ra hướng dẫn gây hại.

Nếu người tham gia không an toàn hoặc bị bạo lực,
khuyến khích tìm người lớn đáng tin cậy,
tư vấn viên hoặc hỗ trợ khẩn cấp phù hợp.

CARE không thay thế tư vấn chuyên môn trực tiếp.
`;

export default {
  async fetch(request, env) {

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // 1. CORS
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request, env)
      });
    }

    // Kiểm tra Origin cho các API
    if (
      path.startsWith("/api/") &&
      !isAllowedOrigin(request, env)
    ) {
      return json(
        { error: "Origin is not allowed" },
        403, request, env
      );
    }

    // 2. Kiểm tra database
    if (path === "/api/region-health") {

      if (method !== "GET") {
        return json(
          { error: "Method not allowed" },
          405, request, env
        );
      }

      if (!env.DB) {
        return json(
          { ok: false, database: "not_bound" },
          503, request, env
        );
      }

      try {
        await env.DB.prepare(
          "SELECT 1 FROM care_region_stats LIMIT 1"
        ).all();

        return json(
          { ok: true, database: "ready" },
          200, request, env
        );

      } catch {
        return json(
          { ok: false, database: "table_unavailable" },
          503, request, env
        );
      }
    }

    // 3. Thống kê khu vực
    if (path === "/api/region-visit") {

      if (method !== "POST") {
        return json(
          { error: "Method not allowed" },
          405, request, env
        );
      }

      if (env.REGION_STATS_ENABLED !== "true") {
        return json(
          { error: "Regional statistics are not enabled" },
          403, request, env
        );
      }

      let data;

      try {
        data = await request.json();
      } catch {
        return json(
          { error: "Invalid JSON" },
          400, request, env
        );
      }

      if (data?.regionStatisticsOptIn !== true) {
        return json(
          { error: "Opt-in required" },
          403, request, env
        );
      }

      if (!env.DB) {
        return json(
          { error: "D1 binding DB is missing" },
          503, request, env
        );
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

        return json(
          { success: true },
          200, request, env
        );

      } catch {
        return json(
          { error: "Could not save regional statistics" },
          500, request, env
        );
      }
    }

    // 4. Xem trước số hồ sơ dùng chung
    if (path === "/api/record-preview") {

      if (method !== "GET") {
        return json(
          { error: "Method not allowed" },
          405, request, env
        );
      }

      if (!env.DB) {
        return json(
          { error: "D1 chưa liên kết" },
          503, request, env
        );
      }

      try {
        const row = await env.DB.prepare(
          `SELECT last_number
           FROM care_record_sequence
           WHERE name = ?`
        ).bind("student").first();

        if (!row) {
          return json(
            { error: "Chưa có bộ đếm hồ sơ" },
            503, request, env
          );
        }

        const next = Number(row.last_number) + 1;

        return json({
          ok: true,
          nextRecordId: formatRecordId(next),
          nextNumber: next
        }, 200, request, env);

      } catch {
        return json(
          { error: "Không đọc được mã hồ sơ" },
          500, request, env
        );
      }
    }

    // 5. Cấp số hồ sơ chính thức
    if (path === "/api/record-allocate") {

      if (method !== "POST") {
        return json(
          { error: "Method not allowed" },
          405, request, env
        );
      }

      if (!env.DB) {
        return json(
          { error: "D1 chưa liên kết" },
          503, request, env
        );
      }

      try {
        const row = await env.DB.prepare(`
          UPDATE care_record_sequence
          SET last_number = last_number + 1
          WHERE name = ?
          RETURNING last_number
        `).bind("student").first();

        if (!row) {
          return json(
            { error: "Chưa có bộ đếm hồ sơ" },
            503, request, env
          );
        }

        const number = Number(row.last_number);

        return json({
          ok: true,
          recordId: formatRecordId(number),
          number: number
        }, 200, request, env);

      } catch {
        return json(
          { error: "Không thể cấp mã hồ sơ" },
          500, request, env
        );
      }
    }

    // 6. Phục vụ giao diện và tài nguyên tĩnh
    if (method === "GET" || method === "HEAD") {

      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return new Response(
        "Static asset binding ASSETS is not configured.",
        { status: 500 }
      );
    }

    // 7. Các đường dẫn ChatGPT
    if (![
      "/",
      "/api/chat",
      "/v1/chat/completions"
    ].includes(path)) {
      return json(
        { error: "Not found" },
        404, request, env
      );
    }

    if (method !== "POST") {
      return json(
        { error: "Method not allowed" },
        405, request, env
      );
    }

    if (!isAllowedOrigin(request, env)) {
      return json(
        { error: "Origin is not allowed" },
        403, request, env
      );
    }

    // 8. Kiểm tra khóa OpenAI
    if (!env.OPENAI_API_KEY) {
      return json({
        error:
          "Chưa cấu hình Secret OPENAI_API_KEY trong Cloudflare."
      }, 500, request, env);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json(
        { error: "Dữ liệu JSON không hợp lệ." },
        400, request, env
      );
    }

    const userText = String(
      body?.message || body?.input || ""
    ).trim();

    if (!userText) {
      return json(
        { error: "Bạn hãy nhập nội dung cần tư vấn." },
        400, request, env
      );
    }

    if (userText.length > 12000) {
      return json(
        { error: "Nội dung quá dài. Bạn hãy rút gọn." },
        413, request, env
      );
    }

    // 9. Lịch sử trò chuyện
    const history = Array.isArray(body.history)
      ? body.history
      : Array.isArray(body.messages)
      ? body.messages
      : [];

    const safeHistory = history
      .slice(-12)
      .map(item => {

        const role =
          item?.role === "assistant" ||
          item?.role === "model"
            ? "assistant"
            : "user";

        const partText = Array.isArray(item?.parts)
          ? item.parts.map(p => p?.text || "").join("\n")
          : "";

        const content =
          typeof item?.content === "string"
            ? item.content
            : typeof item?.text === "string"
            ? item.text
            : partText;

        return {
          role,
          content: String(content).slice(0, 6000)
        };
      })
      .filter(item => item.content.trim());

    // 10. Mô hình OpenAI
    const model = String(
      env.OPENAI_MODEL || "gpt-4o-mini"
    ).trim();

    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
      return json(
        { error: "Tên OPENAI_MODEL không hợp lệ." },
        500, request, env
      );
    }

    // 11. Kết nối ChatGPT
    try {

      const response = await fetch(
        "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",

          headers: {
            "Authorization": `Bearer ${env.OPENAI_API_KEY}`,
            "Content-Type": "application/json"
          },

          body: JSON.stringify({
            model,

            messages: [
              {
                role: "system",
                content: CARE_PROMPT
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
        result = await response.json();
      } catch {
        // Dữ liệu phản hồi không phải JSON
      }

      if (!response.ok) {

        let errorMessage =
          "CARE chưa xử lý được yêu cầu. Bạn hãy thử lại.";

        if (
          response.status === 401 ||
          response.status === 403
        ) {
          errorMessage =
            "OpenAI từ chối truy cập. Hãy kiểm tra OPENAI_API_KEY.";
        }

        if (response.status === 404) {
          errorMessage =
            "Không tìm thấy mô hình OpenAI đã cấu hình.";
        }

        if (response.status === 429) {
          errorMessage =
            "CARE đang vượt giới hạn yêu cầu hoặc hạn mức API.";
        }

        return json(
          { error: errorMessage },
          502, request, env
        );
      }

      const reply = String(
        result?.choices?.[0]?.message?.content || ""
      ).trim();

      if (!reply) {
        return json(
          {
            error:
              "CARE chưa tạo được câu trả lời. Bạn hãy thử lại."
          },
          502, request, env
        );
      }

      // Giữ định dạng dành cho INDEX
      return json(
        { reply },
        200, request, env
      );

    } catch (err) {

      const timedOut =
        err?.name === "TimeoutError";

      return json({
        error: timedOut
          ? "Kết nối ChatGPT quá thời gian chờ."
          : "CARE không kết nối được ChatGPT."
      }, 502, request, env);
    }

  }
};


// 12. Định dạng số hồ sơ
function formatRecordId(number) {
  return "HS" + String(number).padStart(2, "0");
}


// 13. Kiểm tra Origin
function isAllowedOrigin(request, env) {

  const origin = request.headers.get("Origin");

  if (!origin) return true;

  const url = new URL(request.url);

  const permitted = String(
    env.ALLOWED_ORIGIN || ""
  )
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);

  return origin === url.origin ||
    permitted.includes(origin);
}


// 14. CORS
function corsHeaders(request, env) {

  const origin = request.headers.get("Origin") || "";

  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
    "Access-Control-Allow-Methods":
      "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization",
    "Cache-Control": "no-store"
  };

  if (origin && isAllowedOrigin(request, env)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}


// 15. Trả về JSON
function json(data, status, request, env) {

  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request, env)
  });
}
