# TASKS

Mỗi task dự kiến khoảng 15–40 phút, có tiêu chí "xong" kiểm tra được. `→` là phụ thuộc. ⚡ là có thể làm song song với task liền trước. ✂️ là cắt được khi thiếu giờ (theo DECISIONS §6).

## P1. Core (`packages/core`) — 1h45 ✅ (180 test)

| #    | Task                                                                                              | Xong khi                 | Trạng thái |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------ | ---------- |
| 1.1  | Scaffold package + vitest                                                                         | `tsc -b` chạy            | ✅         |
| 1.2  | `time.ts`, `text.ts` (giờ VN, bỏ dấu, regex cụm từ)                                               | type-check               | ✅         |
| 1.3  | `money.ts`                                                                                        | type-check               | ✅         |
| 1.4  | `date.ts`                                                                                         | type-check               | ✅         |
| 1.5  | `phone.ts`                                                                                        | type-check               | ✅         |
| 1.6  | `confirm.ts` (HMAC, 1 lần, hết hạn, revise)                                                       | type-check               | ✅         |
| 1.7  | `brief.ts` (máy trạng thái)                                                                       | type-check               | ✅         |
| 1.8  | `listings.ts` (khoảng cách, trùng, lọc, xếp hạng, slots, che số theo vai)                         | type-check               | ✅         |
| 1.9  | `sanitize.ts`, `risk.ts`, `schema.ts`                                                             | type-check               | ✅         |
| 1.10 | Test money: củ, tỏi, tr5, k, 12.000.000, tối đa/từ/tầm/khoảng, không ăn nhầm "2 phòng"            | `vitest` xanh            | ✅         |
| 1.11 | Test date: thứ 7 này/tuần sau, mai/mốt, cuối tuần, dd/mm, 9h sáng/3 giờ chiều, biên thứ 7 sau 18h | xanh                     | ✅         |
| 1.12 | Test phone + `viewListing`: mọi dạng số, 3 vai, owner khác id                                     | xanh                     | ✅         |
| 1.13 | Test confirm: đúng params, sai params, dùng lại, hết hạn, sai user, sau revise token cũ chết      | xanh                     | ✅         |
| 1.14 | Test brief: inferred không tự lên confirmed, xung đột, correction, stale 14 ngày / phiên mới      | xanh                     | ✅         |
| 1.15 | Test listings: gộp tin trùng, lọc pet, xếp hạng, lấp chỗ bằng tin pet unknown, slotsOn, newSince  | xanh                     | ✅         |
| 1.16 | `ambiguity.ts` (5 bộ dò, chọn 1 câu hỏi, quick reply) + test                                      | xanh                     | ✅         |
| 1.17 | `planner.ts` (catalog 12 bước → DAG, kiểm tra không chu trình, bỏ bước lạ) + test                 | xanh                     | ✅         |
| 1.18 | Task `test` trong turbo + script `pnpm test` ở root                                               | `pnpm test` chạy từ root | ✅         |

## P2. Dữ liệu (`packages/db`) — 1h → P1 ✅ (14 test tích hợp)

| #      | Task                                                                                                               | Xong khi                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| 2.1 ⚡ | `data/sample-listings.json`: 24 tin, 5 places (trùng, giá cũ, SĐT trong mô tả, 3 injection, pet unknown, inactive) | parse qua `parseDataFile` không có tin bị skip |
| 2.2    | Drizzle schema cho mọi bảng ở ARCHITECTURE §7                                                                      | `db:push` chạy được                            |
| 2.3    | `loadData(mode: append \| replace)` → `markDuplicates` + `injection_flag`                                          | trả `LoadReport`                               |
| 2.4    | `ListingService` (mọi lần đọc đi qua `viewListing`)                                                                | test: API trả cho guest không chứa số đầy đủ   |
| 2.5    | `app_settings`: đồng hồ giả lập, task_id, run_id; tiện ích `now()`                                                 | đổi clock thì `now()` đổi theo                 |
| 2.6    | Thao tác Phiên mới / Reset (D18)                                                                                   | Reset giữ listings, xoá state                  |

## P3. LLM (`packages/llm`) — 1h → P1 ✅ (17 test, chưa chạy với model thật)

| #      | Task                                                                                            | Xong khi                            |
| ------ | ----------------------------------------------------------------------------------------------- | ----------------------------------- |
| 3.1    | `keyStore` (chỉ RAM, che key) + `guardedFetch`                                                  | test: request tới host khác bị chặn |
| 3.2    | `callModel()` dùng AI SDK: `maxRetries: 0`, 1 step, tool sang fallback json, retry tối đa 1 lần | gọi được Ollama                     |
| 3.3    | Meter: mỗi request ghi đúng 1 dòng `llm_calls` (`usage_source`, cached, `retry_of`)             | test với provider giả               |
| 3.4 ⚡ | Mock provider (`usage_source: "mock"`, 0 token)                                                 | chạy được khi chưa có key           |
| 3.5    | Bọc lỗi và redact                                                                               | test: thông báo lỗi không chứa key  |

## P4. Agent (`packages/agent`) — 1h30 → P1, P2, P3 ✅ (23 test, gồm end-to-end mock + live với provider giả)

| #      | Task                                                                                | Xong khi                                                 |
| ------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 4.1    | Pre-parse (tiền, ngày, place, khu vực, số thứ tự) + đường regex nhanh               | "căn thứ 2", "có căn mới không" chạy với 0 lần gọi model |
| 4.2    | NLU: prompt + schema zod + chuyển `raw` thành `BriefPatch`                          | câu mẫu ra đúng các bước                                 |
| 4.3    | NLU mock bằng regex (dùng lại 4.1)                                                  | nhiệm vụ mẫu chạy được ở chế độ mock                     |
| 4.4    | Executor: chạy DAG, `Promise.all`, ngân sách 80%/100%, trạng thái subtask, lưu plan | plan lưu vào DB, đúng `tokens_used`                      |
| 4.5    | Các bước code: search, distance, rank, compare, slots, select, new_since_last       | mỗi bước đạt `done_when`                                 |
| 4.6    | Writer + template fallback (placeholder `{thoi_gian}`)                              | tin nháp không chứa SĐT                                  |
| 4.7    | Ghép trả lời bằng template + ≤1 câu hỏi + giả định                                  | `question_count ≤ 1`                                     |
| 4.8    | Quy tắc replan (0 kết quả, hết slot, sửa brief, căn không còn active)               | test từng trigger                                        |
| 4.9 ✂️ | Golden test nhiệm vụ mẫu ở chế độ mock                                              | xanh                                                     |

## P5. Cổng xác nhận và hành động — 40' → P1, P2 ✅ (10 test)

| #   | Task                                                                         | Xong khi                                        |
| --- | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| 5.1 | `ConfirmStore` trên Postgres (`markUsed` nguyên tử)                          | test dùng 2 lần song song: chỉ 1 lần thành công |
| 5.2 | API `actions.revise`, `actions.confirm`: thực thi bằng params đã lưu + audit | gọi API trực tiếp không có token thì bị từ chối |
| 5.3 | `book_viewing` (trừ slot) và `send_msg` (mô phỏng)                           | mỗi hành động có 1 dòng audit                   |

## P6. API (oRPC) — 30' → P4, P5 ✅ (routers/<feature>/<feature>.route.ts + <feature>.service.ts; smoke test: scripts/smoke-api.mjs)

| #   | Task                                                                  |
| --- | --------------------------------------------------------------------- |
| 6.1 | `chat.send`, `chat.history`                                           |
| 6.2 | `brief.get / update / confirm / clear / clearAll`                     |
| 6.3 | `plan.current`, `log.byTask`, `log.export` (đúng định dạng đề)        |
| 6.4 | `settings.get / set / test / clearKey` (key không bao giờ đi ra)      |
| 6.5 | `examiner.load / newSession / reset / setRole / setClock / setTaskId` |

## P7. UI — 1h15 → P6 ✅ (shadcn/ui; kiểm tra bằng ảnh chụp Chrome headless)

| #      | Task                                                           |
| ------ | -------------------------------------------------------------- |
| 7.1    | Thanh giám khảo                                                |
| 7.2    | Chat + thẻ tin + chip quick reply                              |
| 7.3    | Thẻ xác nhận sửa được (sửa thì gọi revise lấy token mới)       |
| 7.4    | Tab Brief (trạng thái, nguồn, thời điểm, sửa, xoá)             |
| 7.5    | Tab Plan & Log (DAG, trạng thái, token/ngân sách, các lần gọi) |
| 7.6    | Tab Settings (baseURL, model, key che, kiểm tra kết nối, xoá)  |
| 7.7 ✅ | Màn "Tin của tôi" cho owner                                    |

## P8. Docker — 30' → P2 ✅ (build sạch + smoke test + test trong container)

| #   | Task                                                     | Xong khi                                     |
| --- | -------------------------------------------------------- | -------------------------------------------- |
| 8.1 | Dockerfile multi-stage                                   | build được image                             |
| 8.2 | Compose (postgres + web), entrypoint chạy migrate + seed | `docker compose up` trên máy sạch mở được UI |
| 8.3 | `host.docker.internal` cho Ollama                        | gọi được Ollama trên host                    |

## P9. Hoàn tất — 45' → tất cả ✅

| #   | Task                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------- |
| 9.1 | ✅ README (chạy bằng Docker, nhập key, công cụ giám khảo, chạy test)                                                    |
| 9.2 | ✅ Chạy nhiệm vụ mẫu với model thật (chib/deepseek-v4.1-flash), export log → `docs/sample-run.json`, cập nhật Phụ lục B |
| 9.3 | ✅ Grep repo, log và DB: không có key, không có SĐT đầy đủ                                                              |
| 9.4 | ✅ Cập nhật mục "phần còn thiếu" trong DECISIONS                                                                        |

## P10. Thử tay và kiểm thử qua giao diện ✅

| #    | Task                                                                                                   | Xong khi                                              |
| ---- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 10.1 | ✅ Khung chat hết giật (bỏ `content-visibility:auto` và ẩn thanh cuộn khi tự cuộn)                     | đo chiều cao khung chat không còn hụt rồi bung lại    |
| 10.2 | ✅ Phiên mới xoá khung chat (cache lịch sử theo phiên)                                                 | bấm Phiên mới: 0 tin                                  |
| 10.3 | ✅ Chọn giờ không bị hỏi lại, không liệt kê lại danh sách                                              | test tích hợp + e2e F2                                |
| 10.4 | ✅ Bộ 200 tin sinh có seed (`scripts/gen-listings.mjs`), container nạp sẵn                             | 8 nhóm tin trùng đúng thiết kế, không trùng vô tình   |
| 10.5 | ✅ Ngày: "xem nhà thứ 7", "2 tháng sau", "tuần sau", "cuối tháng"; giả định dạng dd/mm/yyyy             | 203 test core                                         |
| 10.6 | ✅ Nói rõ căn được chọn; báo "gần X" chưa có dữ liệu; nới ngân sách bằng giá thật; ngày dọn vào (D44–45) | test tích hợp                                         |
| 10.7 | ✅ Regex chỉ chuẩn hoá, model hiểu ý định + 8 ví dụ mẫu; S1 ghi bước model/code (D43)                  | đo 10 câu khó trước/sau, ghi số vào D43               |
| 10.8 | ✅ E2e qua giao diện `scripts/e2e.mjs` (D46)                                                           | 47/47 bước ở mock và live                             |

## Đường găng

P1 → (P2 ∥ P3) → P4 → P5 → P6 → P7 → P9. P8 có thể làm bất cứ lúc nào sau P2.
