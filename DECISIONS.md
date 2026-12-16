# DECISIONS

Ghi lại các quyết định thiết kế, giả định, cách dùng AI và phần còn thiếu. Thiết kế chi tiết nằm ở [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Nguyên tắc gốc

**Code làm mọi việc tính được; model chỉ làm việc cần ngôn ngữ.**
Hai tiêu chí chấm nặng nhất (kế hoạch đủ chi tiết, ít token) kéo về cùng một hướng: đẩy logic sang code xác định, model chỉ hiểu câu người dùng và soạn tin nhắn. Nhiệm vụ mẫu chỉ cần 2 lần gọi model (khoảng 1.5–2.5k token), thay vì 15–40k nếu dùng vòng lặp agent tự gọi tool.

## 2. Quyết định

| # | Chủ đề | Quyết định | Lý do / đánh đổi |
|---|---|---|---|
| D1 | Ai lập kế hoạch | **Lai**. NLU trả danh sách bước nguyên tử, code ghép thành DAG đầy đủ (allowed_tools, budget, done_when, on_failure) từ một catalog cố định | Tốn thêm khoảng 30–60 token output; DAG luôn hợp lệ và kiểm chứng được. Đánh đổi: nhiệm vụ nằm ngoài catalog thì bị bỏ bước đó và ghi log (xem D8) |
| D2 | Số agent | **2 vai gọi model**: `nlu`, `writer`. Mọi subtask khác ghi `agent: "code"` | Đề trừ điểm khi sinh nhiều agent cho việc đơn giản; ít điểm hỏng hơn |
| D3 | Câu trả lời cho user | Ghép bằng **template code**, không gọi model | Bớt khoảng 500–800 token mỗi lượt. Đánh đổi: câu chữ hơi "máy", nhưng nội dung chính xác |
| D4 | Stack | Giữ TanStack Start + oRPC + Drizzle + Postgres + Turborepo | Đã chạy được; đổi DB chỉ tốn thêm giờ |
| D5 | API Key | Giữ trong **RAM tiến trình backend**; API chỉ trả dạng `****abcd` | Key không phải đi qua mọi request; mất khi restart (chấp nhận được) |
| D6 | Gọi model | **Vercel AI SDK** (`ai` + `@ai-sdk/openai-compatible`), mọi lần gọi đi qua đúng một wrapper `callModel()` | Code gọn, chuẩn hoá schema và usage. Bắt buộc phải: `maxRetries: 0` (tự retry và ghi `retry_of`), chỉ 1 step (không truyền `execute` cho tool), bọc lỗi và redact, `fetch` có guard chỉ cho đi tới host đã nhập, tắt telemetry |
| D7 | Danh tính | `guest` chỉ tìm kiếm; `renter` cố định `R001`; `owner` chọn `owner_id` từ dữ liệu | Có dropdown thì mới kiểm chứng được quy tắc "chỉ owner của chính tin đăng thấy số đầy đủ" |
| D8 | Catalog bước | 12 bước: `update_brief, search, rank:N, compare:fields, distance:place, new_since_last, slots:date, select:ref, draft_msg:purpose, book_viewing, send_msg, ask` | Bước lạ bị bỏ qua và ghi log. Thương lượng và đặt cọc chỉ có trong thiết kế |
| D9 | Ngân sách | NLU ≤1200 in / 250 out; writer ≤600 in / 200 out; mỗi nhiệm vụ ≤3000. Từ 80%: writer chuyển sang template (`degraded: true`). Vượt 100%: dừng các bước còn lại, trả kết quả đang có và báo rõ | Retry vẫn bị trừ vào ngân sách |
| D10 | Ngữ cảnh gửi NLU | System prompt cố định đặt đầu; Brief rút gọn; tối đa 3 tin đang hiển thị (`#i id title`); câu hỏi đang treo; câu user đã che số. **Không** gửi lịch sử chat, mô tả tin, danh sách places | Code tự khớp alias của places trước khi gọi model |
| D11 | Xếp hạng | Chỉ xếp tin đã qua bộ lọc cứng. Điểm = 0.35 giá + 0.30 khoảng cách + 0.20 m²/triệu + 0.15 độ mới; giá cũ trừ thêm 0.1 | Công thức hiển thị trên thẻ so sánh |
| D12 | Tin trùng | Cách nhau ≤60 m, cùng số PN, diện tích chênh ≤10%. Giữ tin có `price_updated_at` mới nhất, các tin còn lại ghi vào `duplicates[]` | Nhóm trùng tính lúc nạp dữ liệu |
| D13 | Giá cũ, pet unknown | Giá cũ vẫn hiện, kèm nhãn và bị trừ điểm. `unknown` không vào top N, trừ khi thiếu tin đạt chuẩn (khi đó nêu giả định và hỏi chủ nhà trong tin nhắn). `dog_ok`/`none` bị loại khi cần nuôi mèo | |
| D14 | Search Brief | Tiêu chí: `areas, budget_min, budget_max, bedrooms, pets, size_min, anchor_place, move_in_date, viewing_date, viewing_time`. Bắt buộc: (`areas` hoặc `anchor_place`) và `budget_max`. inferred→confirmed chỉ khi user tự nói lại hoặc sửa/bấm xác nhận trên màn Brief. Stale sau 14 ngày (budget, viewing_*); sang phiên mới thì `viewing_*` stale ngay. Mâu thuẫn với giá trị confirmed: giữ giá trị cũ, đặt `pending_conflict` và bắt buộc hỏi kèm cả hai giá trị | |
| D15 | Thẻ xác nhận | **Một thẻ gộp** (giờ, căn, nội dung tin, checkbox gửi tin). Token = HMAC-SHA256 trên tham số đã chuẩn hoá; dùng 1 lần; hết hạn sau 10 phút; sửa bất kỳ trường nào thì phát token mới. Mỗi hành động ghi audit riêng | User chỉ bấm một lần mà audit vẫn tách bạch |
| D16 | Bỏ qua NLU | Regex cho "có căn mới không", "căn thứ N", "ok/đồng ý/chốt" khi đang có câu hỏi treo; bấm quick reply cũng không qua NLU | 0 token cho các lượt này |
| D17 | Mock | NLU mock bằng regex và từ khoá; writer mock bằng template; vẫn ghi log với `usage_source: "mock"` và 0 token | Chạy được khi chưa có key |
| D18 | Tầng bộ nhớ | Lượt / Phiên / Hồ sơ / Audit. Phiên mới: xoá tầng lượt và phiên. Reset: xoá mọi state nhưng **giữ listings** | Muốn thay listings thì dùng chế độ "xóa hết rồi nạp" |
| D19 | Che số điện thoại | 4 lớp: tầng service (`contact.phone`, `description`, `title`, `address_hint`), câu user gõ, tin nhắn soạn cho chủ nhà, lớp redact cuối ở log/export | |
| D20 | Chống chèn chỉ dẫn | Gắn `injection_flag` bằng regex lúc nạp, hiện nhãn ⚠️. Mô tả tin không bao giờ gửi model. Tin bị gắn cờ **không bị hạ điểm** (dữ liệu vẫn là dữ liệu) | Hành vi do DAG bằng code quyết định |
| D21 | Thứ tự câu hỏi | Mâu thuẫn → thiếu tham số chặn commit → thiếu tiêu chí bắt buộc → tham chiếu → ý định mơ hồ → giá trị mơ hồ. Trong cùng mức, chọn câu gỡ được nhiều bước bị chặn nhất | Quick reply lấy từ dữ liệu thật |
| D22 | Ma trận rủi ro × độ chắc | Xem ARCHITECTURE §3.3 | |
| D23 | Ngày | Theo đồng hồ giả lập, giờ VN (+07:00, không có giờ mùa hè). "thứ 7 này" = thứ 7 gần nhất ≥ hôm nay; nếu hôm nay là thứ 7 và đã quá 18h thì lấy thứ 7 tuần sau | Mọi ngày đã diễn giải đều hiện ra như giả định và sửa được |
| D24 | Thực thi plan | Đồng bộ trong 1 request, các nhánh độc lập chạy bằng `Promise.all`, dừng ở bước cần xác nhận rồi tiếp tục khi user xác nhận. Replan bằng code | Không dùng hàng đợi |
| D25 | Log token | `run_id` sinh khi khởi động hoặc Reset; `task_id` lấy từ ô nhập (`UNTAGGED` nếu trống); `turn` đánh số theo task | Thêm các trường `estimated`, `degraded`, `mode` |
| D26 | Nạp dữ liệu | Validate bằng zod; tin hỏng bị bỏ qua và báo `{loaded, skipped}`; trùng `id` thì ghi đè | |
| D27 | Khoảng cách | Haversine, kèm ước tính đường đi ×1.3, ghi rõ "ước tính". Place không có trong `places` → nói chưa có dữ liệu | |
| D28 | Guest | Chat và tìm kiếm được; Brief chỉ sống trong phiên; không có hành động commit | |
| D29 | UI | Một trang: thanh giám khảo + chat + 3 tab (Brief, Plan & Log, Settings) | Không chăm chút UI |
| D30 | Dữ liệu mẫu | 24 tin, 5 places; có tin trùng, giá cũ, SĐT trong mô tả (nhiều dạng), 3 tin injection, pet unknown, inactive | Chỉ dùng tên và số giả |
| D31 | Test | vitest: test đơn vị cho core, test tích hợp ở tầng service, golden test ở chế độ mock (kiểm tra cấu trúc, không kiểm tra id) | |
| D32 | Docker | `node:24-alpine` + pnpm; compose gồm postgres:17 (không mở cổng ra host) và web (cổng `${GOFIND_PORT:-3000}`). Server production chạy bằng `srvx` (handler của TanStack Start + file tĩnh). Khi khởi động (`GOFIND_BOOTSTRAP=1`), server áp migration SQL đã commit và nạp dữ liệu mẫu nếu DB trống; mọi request chờ bước này. `host.docker.internal` trỏ về máy host cho Ollama | Không cần file `.env`; không cần thêm công cụ bundle cho script migrate |
| D33 | Đồng hồ giả lập | Lưu `clockOffsetMs` = mốc giám khảo đặt − giờ thật; `now()` = giờ thật + offset, nên đồng hồ vẫn chạy tiếp | Tránh mọi sự kiện có cùng một timestamp |
| D34 | Reset và API Key | Reset xoá mọi state trong DB (kể cả `llm_calls`, nên xuất log trước khi Reset) và sinh `run_id` mới; **không** xoá API Key trong RAM (có nút xoá khoá riêng) | Giám khảo không phải nhập lại khoá sau mỗi lần Reset |
| D35 | DB khi phát triển | Postgres riêng trong `docker-compose.yml` ở cổng 5434 (+ DB `gofind_test` cho test tích hợp); test tích hợp tự bỏ qua nếu không kết nối được DB | Không đụng tới DB khác trên máy |
| D36 | Model bỏ sót bước | Bước code nhận ra chắc chắn qua từ khoá (rank, distance, compare, slots, book_viewing, draft_msg) mà model không trả về thì code tự thêm vào plan, 0 token. Không tự thêm `send_msg` | Chạy thật: model bỏ `compare` dù user nói "so sánh quãng đường" |
| D37 | Từ báo đổi ý | "nghĩ lại", "đổi ý", "đổi thành", "à không", "thôi"… → giá trị mới ghi đè giá trị đã chốt, không hỏi lại. Không có từ báo → hỏi mâu thuẫn kèm cả hai giá trị | Phân biệt người dùng tự sửa với mâu thuẫn thật |
| D38 | Ngày đã chọn hết lịch | Không tự đặt sang ngày khác: hỏi một câu, kèm khung giờ thật gần nhất và căn khác còn lịch đúng ngày | Đổi điều user đã nói rõ ở hành động cam kết = phải hỏi trước |

## 3. Không dùng (cố ý)

- **LangChain / LangGraph / CrewAI:** prompt bị phình, có thể phát sinh lần gọi model ẩn, khó đo token chính xác.
- **Redis / hàng đợi:** plan chạy đồng bộ trong một request.
- **Vector DB / embeddings:** dữ liệu chỉ vài chục tin, lọc có cấu trúc bằng code là đủ.
- **Streaming:** đề không bắt buộc; thêm streaming là thêm một điểm có thể hỏng khi lấy usage.
- **Thư viện ngày giờ, SĐT, bản đồ:** offset +07:00 cố định, regex và haversine là đủ.

## 4. Giả định khi đề chưa rõ

- `cat_ok` và `all_ok` là đạt khi cần nuôi mèo; `dog_ok` và `none` là không đạt; `unknown` xử lý theo D13.
- "Tin trùng" dùng tiêu chí ở D12.
- Đặt lịch thì trừ khung giờ đó khỏi `viewing_slots`; "gửi tin cho chủ nhà" chỉ mô phỏng (ghi `sent_messages` và audit).
- Số đã che theo dạng `3 số đầu + **** + 3 số cuối` sau khi chuẩn hoá `+84` thành `0`.
- Câu trả lời cho user bằng tiếng Việt.

## 5. Cách dùng AI

- Dùng Claude Code (Claude Opus) để vặn hỏi thiết kế, soạn tài liệu và viết code theo các quyết định ở trên. Mình đọc lại và chịu trách nhiệm toàn bộ code.
- Khi phát triển, chạy thử bằng Ollama (model nhỏ có tool calling), không dùng key hay model ẩn nào trong bản nộp.

## 6. Thứ tự ưu tiên và phần còn thiếu

**Thứ tự làm:**
1. core + test
2. db + nạp dữ liệu + service che số
3. AI SDK wrapper + meter + mock
4. NLU + planner + executor
5. cổng xác nhận + audit
6. UI
7. docker
8. tài liệu
9. chạy thật và xuất log mẫu

**Cắt theo thứ tự nếu thiếu giờ:**
1. Màn "Tin của tôi" của owner
2. Quick reply ngân sách theo phân vị
3. Token theo agent trên UI
4. Golden test

**Không bao giờ cắt:** cổng xác nhận, che số, BYOK, log token, docker, test của core.

**Phần còn thiếu khi nộp:** _(cập nhật lúc nộp)_
