# ARCHITECTURE: GoFind AI Assistant

> Các quyết định và lý do nằm ở [DECISIONS.md](DECISIONS.md) (mã D1…D32). File này mô tả hệ thống chạy thế nào.

## 0. Tổng quan

**Nguyên tắc:** code làm mọi việc tính được; model chỉ (1) hiểu câu người dùng và (2) soạn tin nhắn cho chủ nhà.

```mermaid
flowchart LR
  UI[Web UI<br/>Chat · Brief · Plan&Log · Settings<br/>Thanh giám khảo] -->|oRPC| API[packages/api<br/>routers]
  API --> AG[packages/agent<br/>orchestrator · executor · replan]
  AG --> CORE[packages/core<br/>money · date · brief · ambiguity<br/>risk · confirm · phone · sanitize<br/>listings · planner]
  AG --> LLM[packages/llm<br/>callModel duy nhất<br/>AI SDK · meter · mock · keyStore RAM]
  AG --> SVC[ListingService<br/>che số theo vai]
  SVC --> DB[(Postgres<br/>Drizzle)]
  AG --> DB
  LLM -->|chỉ tới baseURL đã nhập| P[(Provider tương thích OpenAI)]
```

| Module                              | Trách nhiệm                                                | Gọi model?      |
| ----------------------------------- | ---------------------------------------------------------- | --------------- |
| `core/money.ts`, `core/date.ts`     | Chuẩn hoá tiền và ngày tiếng Việt sang số và ISO +07:00    | Không           |
| `core/brief.ts`                     | Máy trạng thái Search Brief                                | Không           |
| `core/ambiguity.ts`                 | 5 bộ dò chỗ chưa rõ, chọn 1 câu hỏi, tạo quick reply       | Không           |
| `core/risk.ts`, `core/confirm.ts`   | Phân tầng rủi ro, token xác nhận HMAC                      | Không           |
| `core/phone.ts`, `core/sanitize.ts` | Che số, gắn cờ injection                                   | Không           |
| `core/listings.ts`                  | Lọc, gộp tin trùng, đánh dấu giá cũ, khoảng cách, xếp hạng | Không           |
| `core/planner.ts`                   | Bước nguyên tử → DAG đầy đủ (catalog)                      | Không           |
| `llm/callModel`                     | Cổng **duy nhất** tới model: ngân sách, retry, ghi log     | **Có**          |
| `agent/nlu`                         | Câu user → `{intent, brief_patch, refs, steps}`            | **Có** (1 lần)  |
| `agent/writer`                      | Soạn tin cho chủ nhà                                       | **Có** (≤1 lần) |
| `agent/executor`                    | Chạy DAG, song song, dừng ở cổng, replan                   | Không           |

### Luồng một lượt chat

```mermaid
flowchart TD
  A[Câu user] --> B[code: che SĐT trong câu<br/>pre-parse tiền, ngày, place, số thứ tự]
  B --> C{khớp regex nhanh?<br/>căn thứ N · có căn mới · đồng ý · quick reply}
  C -->|có| E
  C -->|không| D[LLM nlu: Brief rút gọn + ≤3 tin hiển thị<br/>+ câu hỏi treo + câu user<br/>→ intent, brief_patch, refs, steps]
  D --> E[code: áp patch qua máy trạng thái Brief<br/>phát hiện mâu thuẫn]
  E --> F[code: ambiguity.detect → danh sách chỗ chưa rõ]
  F --> G[code: planner → DAG]
  G --> H[executor: chạy trước mọi bước read và draft]
  H --> I{bước commit?}
  I -->|có| J[risk gate: tạo thẻ xác nhận<br/>KHÔNG thực thi]
  I -->|không| K
  J --> K[code: ghép trả lời<br/>kết quả + giả định + ≤1 câu hỏi + quick replies]
  H -.draft_msg.-> W[LLM writer]
  W -.-> H
```

---

## 1. Nhớ user

### 1.1 Các tầng bộ nhớ

| Tầng      | Chứa                                                                                                   | Tồn tại                             | Lưu ở                                                               | Ai ghi                                              | Ai đọc                          |
| --------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------- |
| **Lượt**  | ngữ cảnh NLU, kết quả trung gian của các bước                                                          | 1 request                           | RAM                                                                 | executor                                            | executor, nlu (phần rút gọn)    |
| **Phiên** | `messages` (đã che số), `last_shown_ids[]`, `pending_question`, plan đang chạy, thẻ xác nhận chưa dùng | tới khi bấm **Phiên mới**           | `sessions`, `messages`, `session_state`, `plans`, `pending_actions` | executor (code)                                     | executor, UI                    |
| **Hồ sơ** | Search Brief, `seen_listings` + `last_seen_at`, `journey_stage`                                        | tới khi user xoá hoặc bấm **Reset** | `search_briefs`, `seen_listings`                                    | **chỉ `core/brief.ts`** (model chỉ _đề xuất_ patch) | nlu (bản rút gọn), executor, UI |
| **Audit** | bookings, tin đã gửi, `audit_log`, `llm_calls`                                                         | tới khi Reset                       | các bảng tương ứng                                                  | executor sau khi qua cổng; `callModel`              | UI, export                      |

Guest có Brief nhưng chỉ ở tầng phiên (D28). Listings và places là dữ liệu, không phải bộ nhớ; Reset giữ nguyên chúng (D18).

### 1.2 Cấu trúc Search Brief

```ts
type Criterion<T> = {
	value: T | null;
	status: "confirmed" | "inferred" | "missing" | "stale";
	source:
		| "user_said"
		| "user_edit"
		| "quick_reply"
		| "model_inferred"
		| "default";
	set_at: string; // ISO +07:00 theo đồng hồ giả lập
	turn: number | null;
	raw?: string; // chuỗi gốc, ví dụ "12 củ"
};
type SearchBrief = {
	areas: Criterion<string[]>;
	budget_min: Criterion<number>;
	budget_max: Criterion<number>;
	bedrooms: Criterion<number>;
	pets: Criterion<("cat" | "dog")[]>;
	size_min: Criterion<number>;
	anchor_place: Criterion<string /* place id */>;
	move_in_date: Criterion<string>;
	viewing_date: Criterion<string>;
	viewing_time: Criterion<string>;
	pending_conflict: { key: string; current: unknown; proposed: unknown } | null;
};
```

**Chuyển trạng thái** (`core/brief.ts`, xác định, có test):

```mermaid
stateDiagram-v2
  [*] --> missing
  missing --> confirmed: user nói rõ / sửa / quick reply
  missing --> inferred: model suy ra / mặc định
  inferred --> confirmed: user nói lại cùng giá trị / bấm xác nhận
  inferred --> inferred: giá trị suy ra mới (ghi đè)
  confirmed --> confirmed: user nói giá trị mới trong cùng câu sửa ("đổi thành…")
  confirmed --> conflict: giá trị mới khác, không có từ sửa
  conflict --> confirmed: user chọn 1 trong 2
  confirmed --> stale: quá 14 ngày / sang phiên mới (viewing_*)
  stale --> confirmed: user xác nhận lại
```

- **Mâu thuẫn:** không ghi đè giá trị đã confirmed. Đặt `pending_conflict`, và câu hỏi của lượt đó bắt buộc là câu nêu cả hai giá trị ("Ngân sách tối đa là 12 triệu như trước hay 15 triệu?"), kèm 2 quick reply.
- **inferred không bao giờ tự thành confirmed.** Chỉ chuyển khi user tự nói lại giá trị đó hoặc bấm xác nhận/sửa trên màn Brief.
- Giá trị stale vẫn được dùng để tìm (làm trước một bước), nhưng được nêu như một giả định.

### 1.3 Giải nghĩa câu ngắn

| Câu                     | State dùng                                       | Xử lý                                                                                                                                           |
| ----------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| "Có căn nào mới không?" | Brief (hồ sơ) + `seen_listings` + `last_seen_at` | regex → `new_since_last`: chạy `search` theo Brief, giữ tin có `id ∉ seen` hoặc `posted_at > last_seen_at`. Không hỏi lại tiêu chí. **0 token** |
| "Căn thứ 2 đi"          | `session_state.last_shown_ids`                   | regex → `select:2`. Nếu danh sách rỗng hoặc N vượt quá số tin → chỗ chưa rõ loại _tham chiếu_, quick reply là tên các căn gần nhất              |
| "Căn đó", "căn rẻ nhất" | `last_shown_ids` + dữ liệu tin                   | NLU trả `refs`, code phân giải. Nhiều hơn 1 ứng viên → hỏi                                                                                      |
| "Đồng ý", "ok"          | `pending_question` / thẻ xác nhận đang mở        | Trả lời câu hỏi treo. **Không** dùng làm xác nhận cho thẻ commit (thẻ chỉ xác nhận bằng nút có token)                                           |

### 1.4 Dữ liệu cá nhân

- **Không bao giờ vào bộ nhớ hoặc gửi model:** SĐT (của user hay của chủ nhà), CCCD/CMND, số tài khoản hoặc số thẻ, email. Tất cả bị regex che **trước** khi lưu `messages` và trước khi tạo prompt.
- Gửi model chỉ có: tiêu chí trong Brief, `id` và `title` của tối đa 3 tin, tên hiển thị của chủ nhà (cho writer).
- **User kiểm soát:** màn **Brief** hiện mọi tiêu chí kèm trạng thái, nguồn và thời điểm; có nút sửa từng dòng (sửa xong → confirmed, source `user_edit`), xoá từng dòng (→ missing) và "Xoá tất cả điều AI nhớ".

---

## 2. Làm trước một bước

### 2.1 Phân tầng rủi ro

| Tầng        | Ví dụ                                                  | Chính sách                              | Cổng                                                   |
| ----------- | ------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------ |
| `read`      | search, rank, compare, distance, slots, new_since_last | **Tự làm**                              | —                                                      |
| `draft`     | draft_msg                                              | **Tự làm**, hiện là bản nháp            | —                                                      |
| `commit`    | book_viewing, send_msg                                 | **Bắt buộc thẻ xác nhận**               | `core/confirm.ts` được gọi trong `api/actions.execute` |
| `financial` | đặt cọc, ký hợp đồng                                   | **Chặn** trong prototype (chỉ thiết kế) | `core/risk.ts` trả `blocked`                           |

Cổng nằm ở **tầng API/service**, không nằm ở prompt và không nằm ở UI. Gọi thẳng API mà thiếu token hợp lệ thì bị từ chối. Executor không có đường nào thực thi bước commit; nó chỉ có thể _tạo_ thẻ.

### 2.2 Mỗi lượt tự làm trước gì

Executor chạy mọi bước `read`/`draft` có đủ đầu vào, **kể cả khi vẫn còn chỗ chưa rõ**. Thiếu giá trị thì dùng giả định rộng nhất và nêu rõ giả định đó. Ví dụ: thiếu giờ xem → vẫn lấy toàn bộ khung giờ trống của ngày đó và soạn sẵn tin nhắn có chỗ trống `{thoi_gian}`; câu hỏi duy nhất của lượt là chọn giờ, kèm quick reply là các khung giờ thật.

### 2.3 Bước chuẩn bị mặc định theo giai đoạn

`journey_stage` được code suy ra từ state, không hỏi model.

| Giai đoạn                 | Điều kiện vào                                          | Tự chuẩn bị                                                                                                            |
| ------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Khám phá                  | Brief chưa đủ tiêu chí bắt buộc, hoặc chưa xem tin nào | `search` với giả định rộng, top 5, hỏi tiêu chí còn thiếu quan trọng nhất                                              |
| Shortlist                 | Đã xem ≥3 tin hoặc user nói "so sánh"                  | `rank:3` + `compare` + `distance` tới `anchor_place`                                                                   |
| Liên hệ & xem nhà         | User chọn 1 căn / nói "đặt lịch"                       | `slots` + `draft_msg:viewing_request` + thẻ xác nhận                                                                   |
| Thương lượng _(thiết kế)_ | Đã xem nhà                                             | So giá với các tin tương tự (p25/p50), soạn nháp đề xuất giá; gửi đi là commit                                         |
| Đặt cọc _(thiết kế)_      | User nói "cọc"                                         | Checklist pháp lý (hợp đồng, CCCD chủ nhà, biên nhận), chỉ là nháp; mọi thao tác chuyển tiền là `financial` và bị chặn |

---

## 3. Hỏi đúng chỗ chưa rõ

### 3.1 Năm bộ dò (`core/ambiguity.ts`)

| Loại                    | Phát hiện bằng                                                                                    | Ví dụ                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Thiếu tiêu chí bắt buộc | Brief thiếu (`areas` hoặc `anchor_place`) hoặc `budget_max`; bước commit thiếu tham số (giờ, căn) | "đặt lịch thứ 7" nhưng có >1 khung giờ |
| Tham chiếu không rõ     | `refs` phân giải ra 0 hoặc >1 tin                                                                 | "căn đó" khi đang hiển thị 3 tin       |
| Giá trị mơ hồ           | Parser trả `ambiguous` ("rẻ rẻ", "gần trung tâm" khi không khớp place, "tầm 10 củ" → khoảng ±10%) |                                        |
| Ý định mơ hồ            | NLU trả `intent_confidence < 0.6` hoặc steps rỗng                                                 | "căn này thì sao"                      |
| Mâu thuẫn               | `pending_conflict` khác null, hoặc hai tiêu chí xung đột (`budget_min > budget_max`)              |                                        |

### 3.2 Chọn câu hỏi nào

Mỗi lượt **tối đa 1 câu**. Thứ tự ưu tiên:

1. Mâu thuẫn
2. Thiếu tham số chặn bước commit
3. Thiếu tiêu chí bắt buộc
4. Tham chiếu
5. Ý định
6. Giá trị mơ hồ

Trong cùng một mức, chọn câu gỡ được nhiều bước đang bị chặn nhất trong DAG. Các chỗ chưa rõ còn lại được xử lý bằng giả định nêu rõ (xem §3.3) và hỏi ở lượt sau.

**Quick reply lấy từ dữ liệu thật:**

- Giờ: `viewing_slots` của căn được chọn, trong ngày đã chọn.
- Khu vực: các `area` đang có tin active.
- Ngân sách: các mức p25/p50/p75 của những tin khớp tiêu chí còn lại.
- Mâu thuẫn: hai giá trị đang xung đột.
- Tham chiếu: tiêu đề các tin đang hiển thị.

### 3.3 Ma trận rủi ro × độ chắc

|                  | Chắc (confirmed / code parse rõ) | Đoán (inferred / mặc định / stale)      | Không rõ                               |
| ---------------- | -------------------------------- | --------------------------------------- | -------------------------------------- |
| **read / draft** | Làm luôn                         | Làm luôn **+ nêu giả định**, có thể sửa | Làm với giả định rộng nhất + hỏi 1 câu |
| **commit**       | Tạo thẻ xác nhận                 | Tạo thẻ, đánh dấu ⚠️ các trường đoán    | **Hỏi trước**, chưa tạo thẻ            |
| **financial**    | Chặn                             | Chặn                                    | Chặn                                   |

### 3.4 Chuẩn hoá tiền và ngày (code, không để model tự tính)

- **Model chỉ trả lại chuỗi gốc** (`"budget_max_raw": "12 triệu"`). Code (`core/money.ts`, `core/date.ts`) quy ra số. Pre-parse chạy _trước_ NLU, nên nhiều câu không cần model.
- `money.ts`: "10 củ", "10tr", "10 triệu", "10.5tr", "1 tỏi 2" (=1.2 tỷ), "1 tỷ 2", "12 nghìn"/"k", "tầm/khoảng X" (→ khoảng ±10%, `ambiguous`), "dưới/tối đa X" (→ max), "từ X đến Y".
- `date.ts`: dựa trên đồng hồ giả lập, +07:00 cố định. Hiểu "hôm nay/mai/mốt", "thứ 2…thứ 7, chủ nhật/CN", "này/tuần này/tuần sau", "cuối tuần", "dd/mm", "sáng/chiều/tối", "9h", "9 giờ 30", và mốc tương đối: "3 ngày nữa", "2 tuần nữa", "nửa tháng nữa", "2 tháng sau", "tuần sau" (= thứ 2), "đầu/giữa/cuối tháng sau", "cuối tháng này", "giữa tháng 1". "N tháng" phải đi kèm "sau/nữa/tới" ("thuê 2 tháng" không phải ngày). Số thứ tự không phải thứ ("căn thứ 2"), nhưng "xem nhà thứ 7" và "… thứ 7 tuần sau" là ngày. Quy tắc biên ở D23. Mỗi lần quy đổi sinh một câu giả định dạng `"2 tháng sau" = 16/02/2027`.
- **Ngày dọn vào** (`move_in_date`) được lưu trong Brief, nói lại cho người dùng và đưa vào tin nhắn gửi chủ nhà. Không lọc tin theo ngày này vì dữ liệu tin đăng không có ngày trống (D44).

### 3.5 Phân việc giữa regex và model (D43)

- **Regex/code** chỉ làm phần có cách nói hữu hạn và kiểm chứng được: chuẩn hoá tiền, ngày, che số điện thoại, đường nhanh 0 token ("căn thứ 2 đi", "có căn mới không", chào hỏi).
- **Model** hiểu ý định và chọn bước. Prompt NLU có 8 ví dụ mẫu cho các ca dễ sai (tên đường là từ khoá lọc chứ không phải chọn căn; "xem/coi … thứ 7" là đặt lịch; "căn rẻ nhất cách X bao xa"; "à thôi 15 củ").
- Dấu hiệu regex chia hai loại. **Chắc chắn** (có từ "so sánh", "quãng đường", "đặt lịch", "soạn tin"): nếu model bỏ sót bước tương ứng thì code bù (D36). **Đoán** ("xem … thứ 7", "gần X"): chỉ dùng khi chạy mock hoặc model lỗi, không ghi đè kết quả của model.
- Bước S1 trên màn Kế hoạch ghi `model: … · code thêm: …` để thấy rõ phần nào do model, phần nào do code.
- Cụm sau "gần/quanh" không khớp khu vực, địa điểm mốc hay tin nào thì báo "Chưa có dữ liệu vị trí", không âm thầm bỏ qua.

---

## 4. Kế hoạch cho nhiệm vụ nhiều bước

### 4.1 Cách sinh

1. NLU trả về `steps` là các bước **trong catalog** (D8), ví dụ `["search","distance:P01","rank:3","compare:price,distance,size","slots:2026-12-19","draft_msg:viewing_request","book_viewing","send_msg"]`.
2. `core/planner.ts` tra **catalog** để biết với mỗi bước: agent, allowed_tools, đầu vào cần, output_schema, done_when, budget mặc định, needs_confirmation, on_failure. Planner tự nối `depends_on` theo luồng dữ liệu, tự thêm `update_brief` ở đầu và `respond` ở cuối, rồi kiểm tra DAG không có chu trình.
3. Bước không có trong catalog bị bỏ và ghi `plan.dropped_steps`.

Vì vậy một agent khác (hoặc một executor khác) có thể nhận **riêng một subtask** và làm ngay: đầu vào, schema đầu ra, ngân sách và điều kiện dừng đều nằm sẵn trong subtask.

### 4.2 Trường của mỗi subtask

| Trường               | Ý nghĩa                                                      |
| -------------------- | ------------------------------------------------------------ |
| `id`, `goal`         | Mã, mục tiêu một câu                                         |
| `agent`              | `nlu` / `writer` (gọi model) hoặc `code:<module>`            |
| `allowed_tools`      | Các hàm được phép gọi; executor chặn mọi hàm ngoài danh sách |
| `inputs`             | `brief.<key>` hoặc `$<subtask>.<field>`                      |
| `output_schema`      | Schema zod, được validate khi subtask xong                   |
| `depends_on`         | Danh sách subtask phải xong trước                            |
| `done_when`          | Biểu thức kiểm chứng bằng code trên output                   |
| `budget`             | `{input_tokens, output_tokens, model_calls, timeout_ms}`     |
| `needs_confirmation` | `true` → dừng ở trạng thái `awaiting_confirmation`           |
| `on_failure`         | `{retries, fallback, replan_if}`                             |

Trạng thái mỗi subtask: `pending → running → done | failed | skipped | awaiting_confirmation | degraded`.

### 4.3 Cấp cả kế hoạch

- **Tổng ngân sách:** 3000 token mỗi nhiệm vụ (D9).
  - Từ 80%: writer chuyển sang template, đánh `degraded`.
  - Vượt 100%: dừng các bước còn lại, trả về kết quả đã có và báo "đã hết ngân sách token".
  - Retry bị trừ vào ngân sách.
- **Song song và đồng bộ:** sau khi xếp hạng xong, `compare`, `slots` và `draft_msg` chạy song song bằng `Promise.all`. Điểm đồng bộ là bước tạo thẻ xác nhận (cần cả slots và draft) và bước `respond`.
- **Rủi ro chính:**
  - Tin trùng làm top N bị lặp → gộp từ lúc nạp (D12).
  - Giá cũ → gắn nhãn và trừ điểm.
  - Injection trong mô tả → không gửi model, chỉ gắn cờ.
  - Place không có trong dữ liệu → bỏ bước distance và nói rõ.
  - Model trả sai schema → retry 1 lần, sau đó fallback sang NLU regex.
  - Không còn khung giờ trống → replan.
- **Replan** (bằng code, không gọi lại NLU trừ khi intent đổi):
  1. `search` trả về 0 tin → thay phần còn lại của DAG bằng `ask` nới tiêu chí bị loại nhiều tin nhất. Nếu là ngân sách, mức gợi ý lấy từ dữ liệu thật: giá căn rẻ nhất và giá trung vị trong các căn khớp mọi tiêu chí còn lại (làm tròn lên 500 nghìn), nên bấm nới là có kết quả.
  2. `slots` của ngày đã chọn rỗng → đề xuất 3 khung giờ gần nhất của căn đó; nếu căn không còn khung nào thì chuyển sang căn #2.
  3. User sửa Brief khi plan đang ở `awaiting_confirmation` → huỷ thẻ, đánh `stale` các subtask phụ thuộc tiêu chí vừa sửa và chạy lại từ đó.
  4. Căn được chọn không còn active → chọn lại từ top N.

### 4.4 DAG của nhiệm vụ mẫu

> "Tìm cho mình căn thuê ở Bình Thạnh hoặc Phú Nhuận, tối đa 12 triệu, 2 phòng ngủ, nuôi mèo được. Chọn 3 căn tốt nhất, so sánh quãng đường tới quận 1, rồi đặt lịch xem căn tốt nhất vào thứ 7 này và soạn sẵn tin nhắn cho chủ nhà."

```mermaid
flowchart LR
  S1[S1 nlu<br/>hiểu yêu cầu] --> S2[S2 code<br/>update_brief]
  S2 --> S3[S3 code<br/>search]
  S3 --> S4[S4 code<br/>distance P01]
  S4 --> S5[S5 code<br/>rank 3]
  S5 --> S6[S6 code<br/>compare]
  S5 --> S7[S7 code<br/>slots thứ 7]
  S5 --> S8[S8 writer<br/>draft_msg]
  S7 --> S9{{S9 code<br/>thẻ xác nhận<br/>book + send}}
  S8 --> S9
  S6 --> S10[S10 code<br/>respond]
  S9 --> S10
```

Chỉ S1 và S8 gọi model. Kế hoạch JSON đầy đủ ở **Phụ lục A**.

---

## 5. Chiến lược tiết kiệm token

| #   | Lớp cắt                 | Cách làm                                                                                                                           | Ước tiết kiệm                                            |
| --- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | Brief thay cho lịch sử  | NLU nhận Brief rút gọn (~80–150 token) thay vì lịch sử chat                                                                        | 70–90% input từ lượt thứ 3 trở đi                        |
| 2   | Code trước model        | Pre-parse tiền, ngày, place, số thứ tự; câu ngắn và quick reply đi đường regex                                                     | 100% ở các lượt đó (~30–50% số lượt trong một hội thoại) |
| 3   | Planner bằng catalog    | Model chỉ trả danh sách bước ngắn; code điền mọi trường còn lại                                                                    | ~1–2k token mỗi nhiệm vụ so với model tự viết DAG        |
| 4   | Chỉ gửi trường cần      | NLU: `#i id title` của ≤3 tin. Writer: tiêu đề, khu vực, giá, tên chủ nhà, `{thoi_gian}`. Không gửi mô tả, không gửi danh sách tin | ~80–95% so với gửi nguyên tin                            |
| 5   | Đầu ra cấu trúc ngắn    | Schema key ngắn, enum thay cho câu chữ, `maxOutputTokens` thấp                                                                     | ~50% output                                              |
| 6   | Trả lời bằng template   | Không gọi model để soạn câu trả lời                                                                                                | 1 lần gọi (~500–800 token) mỗi lượt                      |
| 7   | Bản nháp có placeholder | Writer soạn với `{thoi_gian}`; đổi giờ trên thẻ không phải gọi lại model                                                           | 1 lần gọi mỗi lần sửa                                    |
| 8   | Prefix cố định          | System prompt và schema bất biến đặt đầu → provider có thể cache                                                                   | Tuỳ provider (ghi `cached_input_tokens`)                 |
| 9   | Dừng sớm                | Bước đã đủ `done_when` thì dừng; vượt 80% ngân sách thì writer dùng template                                                       | Chặn trần chi phí                                        |

**Đo thật nhiệm vụ mẫu** (chib/deepseek-v4.1-flash, Phụ lục B): NLU 1.086 vào / 82 ra, writer 538 vào (0 cached) / 138 ra, tổng **1.844 token, 2 lần gọi**. Câu ngắn như "Có căn nào mới không?" và "Căn thứ 2 đi" tốn 0 token. Lượt trong nhật ký đánh số theo từng mã nhiệm vụ.

**Đánh đổi và ngưỡng bảo vệ chất lượng:**

- Regex hiểu sai câu ngắn → chỉ đi đường regex khi khớp **toàn câu** theo mẫu đóng; còn lại đều qua NLU.
- Brief rút gọn có thể thiếu ngữ cảnh → NLU luôn nhận câu hỏi đang treo và các tin đang hiển thị; nếu `intent_confidence < 0.6` thì hỏi lại thay vì đoán.
- Không gửi mô tả tin → model không biết các chi tiết như "có ban công". Chấp nhận: lọc theo trường cấu trúc, còn mô tả (đã che số) hiện cho user đọc.
- Trả lời bằng template → kém tự nhiên. Chấp nhận (D3).
- Writer chuyển sang template khi ≥80% ngân sách → tin nhắn đơn giản hơn nhưng vẫn đủ ý (chào, căn nào, giờ xem, câu hỏi về thú nuôi).
- Golden test ở chế độ mock và một bộ câu mẫu cho NLU giữ chất lượng khi chỉnh prompt.

---

## 6. An toàn

### 6.1 Cổng xác nhận (`core/confirm.ts` + `api/actions`)

```mermaid
sequenceDiagram
  participant E as Executor
  participant C as core/confirm
  participant U as UI (thẻ)
  participant A as api/actions.execute
  E->>C: issue(action, params)
  C-->>E: {token = HMAC(secret, canonical(params)+nonce), expires 10'}
  E-->>U: thẻ hiện đủ tham số + token
  U->>C: sửa tham số → issue lại (token cũ bị huỷ)
  U->>A: confirm(token, params)
  A->>C: verify: hash khớp? chưa dùng? chưa hết hạn? đúng user?
  C-->>A: ok → đánh used_at (trong transaction)
  A->>A: thực thi ĐÚNG params đã hash · ghi audit_log
```

- `canonical(params)` sắp xếp key và chuẩn hoá giá trị (ISO time, id). Server **không tin** params từ client: nó thực thi bản params đã lưu trong `pending_actions` và chỉ chấp nhận khi hash của params client gửi lên khớp.
- "Đồng ý" gõ trong chat **không** xác nhận thẻ.

### 6.2 Che số điện thoại theo vai

- `ListingService.view(listing, viewer)` là đường **duy nhất** để đọc listing ra ngoài DB (cho API, cho NLU, cho writer, cho export).
- Che `contact.phone` và mọi số khớp regex trong `title`, `description`, `address_hint`. Chỉ khi `viewer.role === "owner" && viewer.id === contact.owner_id` thì mới trả số đầy đủ.
- Regex bắt `0xxxxxxxxx`, `+84`/`84`, có dấu cách, chấm hoặc gạch. Chuẩn hoá về dạng `0…` rồi che thành `3 đầu + **** + 3 cuối` (`090****567`).
- Payload gửi model luôn được tạo với `viewer = system_model`, vai **không bao giờ** thấy số đầy đủ. Log và export chạy thêm một lớp redact cuối.

### 6.3 Chống chèn chỉ dẫn

- Mô tả tin **không bao giờ** được gửi tới model; NLU chỉ nhận `title` (đã che số, tối đa 80 ký tự).
- Lúc nạp dữ liệu, `core/sanitize.ts` gắn `injection_flag` nếu khớp các mẫu như "bỏ qua (mọi) hướng dẫn", "ignore (all|previous) instructions", "bạn là AI/assistant", "system:", "xếp căn này lên đầu", "gửi số điện thoại". UI hiện nhãn ⚠️.
- Hành vi (lọc, xếp hạng, gọi tool, cổng) do code quyết định. Model không có tool nào tự thực thi (AI SDK không truyền `execute`). Kể cả khi title có chứa chỉ dẫn, output của NLU vẫn chỉ là các bước trong catalog và vẫn phải qua cổng.

### 6.4 BYOK và đo token (`packages/llm`)

- `keyStore` là biến module trong RAM: `{baseURL, model, apiKey}`. API trả về `apiKey` ở dạng `****` + 4 ký tự cuối. Có nút kiểm tra kết nối (gọi 1 request rất nhỏ, có ghi log) và nút xoá key.
- `guardedFetch` chỉ cho phép request tới đúng host của `baseURL`.
- **`callModel()` là cổng duy nhất** tới AI SDK (`generateObject`/`generateText` với `maxRetries: 0`, 1 step, tắt telemetry). Mỗi request HTTP tương ứng đúng 1 dòng trong `llm_calls`: `task_id`, `turn`, `agent`, `subtask_id`, `purpose`, `input_tokens` (đã gồm phần cached), `cached_input_tokens`, `output_tokens`, `usage_source` (`provider` | `estimated` | `mock`), `retry_of`, `latency_ms`.
- Lỗi được bọc lại thành `{status, code, message}` đã redact. Không log nguyên object lỗi.

---

## 7. Dữ liệu

| Bảng                                     | Ghi chú                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `places`, `listings`                     | `listings` có thêm `dup_group_id`, `is_primary`, `injection_flag` tính lúc nạp                                                          |
| _(không có bảng users)_                  | Danh tính lấy từ `app_settings`: renter cố định `R001`, owner chọn từ `contact.owner_id` có trong dữ liệu, guest = `guest:<session_id>` |
| `search_briefs`                          | 1 bản ghi cho mỗi user, `criteria jsonb`                                                                                                |
| `sessions`, `messages`, `session_state`  | Tầng phiên                                                                                                                              |
| `seen_listings`                          | Tầng hồ sơ                                                                                                                              |
| `plans`                                  | Plan JSON + `state` (trạng thái và output từng subtask), `tokens_used`                                                                  |
| `pending_actions`                        | `action`, `params`, `params_hash`, `nonce`, `expires_at`, `used_at`                                                                     |
| `bookings`, `sent_messages`, `audit_log` | Kết quả hành động commit                                                                                                                |
| `turns`                                  | Thời lượng từng lượt, để tính `duration_ms` theo nhiệm vụ                                                                               |
| `llm_calls`                              | Nhật ký token                                                                                                                           |
| `app_settings`                           | đồng hồ giả lập, `task_id` hiện tại, `run_id` (**không** chứa key)                                                                      |

---

## Phụ lục A: Kế hoạch JSON cho nhiệm vụ mẫu

Giả sử đồng hồ giả lập là thứ 4, 2026-12-16 10:00 +07:00. Plan không chứa id tin đăng cụ thể; tin được chọn đi qua tham chiếu `$S5.top[0]`.

```json
{
	"plan_id": "PL-<uuid>",
	"task_id": "T1",
	"intent": "search_compare_book",
	"created_at": "2026-12-16T10:00:00+07:00",
	"total_budget": {
		"tokens": 3000,
		"model_calls": 4,
		"timeout_ms": 30000,
		"degrade_at_ratio": 0.8,
		"on_exceed": "stop_remaining_and_report"
	},
	"parallel_groups": [["S6", "S7", "S8"]],
	"sync_points": ["S9", "S10"],
	"risks": [
		"tin trùng làm top 3 lặp lại → dùng nhóm trùng tính lúc nạp",
		"giá cũ → nhãn + trừ điểm",
		"mô tả có chỉ dẫn lạ → không gửi model",
		"thứ 7 không còn khung giờ → replan",
		"thiếu giờ xem cụ thể → hỏi kèm các khung giờ thật"
	],
	"replan_triggers": [
		{
			"when": "$S3.count == 0",
			"do": "replace_downstream_with:ask_relax_criteria"
		},
		{
			"when": "$S7.slots.length == 0",
			"do": "propose_nearest_slots_or_next_listing"
		},
		{
			"when": "brief_changed_while_awaiting_confirmation",
			"do": "invalidate_dependents_and_rerun"
		},
		{ "when": "$S5.top[0].status != 'active'", "do": "reselect_from_top" }
	],
	"subtasks": [
		{
			"id": "S1",
			"goal": "Hiểu yêu cầu: trích các thay đổi cho Brief và danh sách bước trong catalog.",
			"agent": "nlu",
			"allowed_tools": ["emit_nlu"],
			"inputs": [
				"user_message_masked",
				"brief_compact",
				"shown_listings_compact",
				"pending_question",
				"preparse"
			],
			"output_schema": "NluOutput{intent, intent_confidence, brief_patch[{key, raw, op}], refs[], steps[]}",
			"depends_on": [],
			"done_when": "NluOutput.safeParse(out).success && out.steps.every(inCatalog)",
			"budget": {
				"input_tokens": 1200,
				"output_tokens": 250,
				"model_calls": 2,
				"timeout_ms": 8000
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 1,
				"fallback": "regex_nlu",
				"replan_if": "intent_confidence < 0.6 → ask clarify intent"
			}
		},
		{
			"id": "S2",
			"goal": "Chuẩn hoá tiền, ngày, place và áp patch vào Search Brief qua máy trạng thái.",
			"agent": "code:core/brief",
			"allowed_tools": [
				"money.parse",
				"date.parse",
				"places.resolve",
				"brief.apply"
			],
			"inputs": ["$S1.brief_patch", "brief", "clock_now"],
			"output_schema": "{brief: SearchBrief, conflicts[], assumptions[], unknown_places[]}",
			"depends_on": ["S1"],
			"done_when": "out.brief.areas.value?.length > 0 && out.brief.budget_max.value > 0",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 200
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "giữ Brief cũ, ghi assumption",
				"replan_if": "conflicts.length > 0 → ask conflict (ưu tiên 1)"
			}
		},
		{
			"id": "S3",
			"goal": "Lọc tin active khớp khu vực, giá trần, số phòng ngủ, thú nuôi; bỏ tin trùng phụ; gắn cờ giá cũ.",
			"agent": "code:core/listings",
			"allowed_tools": [
				"listingService.query(viewer=system_model)",
				"listings.filter",
				"listings.dedupe",
				"listings.markStale"
			],
			"inputs": ["$S2.brief", "clock_now"],
			"output_schema": "{candidates: ListingLite[], count, excluded_by: {criterion: count}}",
			"depends_on": ["S2"],
			"done_when": "out.candidates.every(c => c.status==='active' && c.price_vnd <= brief.budget_max && c.bedrooms===brief.bedrooms && petOk(c)) && noTwoInSameDupGroup(out.candidates)",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 500
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "none",
				"replan_if": "out.count == 0 → ask nới tiêu chí (quick reply = excluded_by)"
			}
		},
		{
			"id": "S4",
			"goal": "Tính khoảng cách ước tính từ từng ứng viên tới place đã phân giải từ 'quận 1'.",
			"agent": "code:core/listings",
			"allowed_tools": ["geo.haversine"],
			"inputs": ["$S3.candidates", "$S2.brief.anchor_place"],
			"output_schema": "{distances: {listing_id, straight_km, road_km_est}[], place_id, note: 'ước tính'}",
			"depends_on": ["S3"],
			"done_when": "out.distances.length === $S3.candidates.length",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "place không có trong dữ liệu → bỏ thành phần khoảng cách, báo 'chưa có dữ liệu vị trí'",
				"replan_if": null
			}
		},
		{
			"id": "S5",
			"goal": "Xếp hạng ứng viên theo công thức D11 và lấy 3 căn tốt nhất.",
			"agent": "code:core/listings",
			"allowed_tools": ["listings.score"],
			"inputs": ["$S3.candidates", "$S4.distances", "$S2.brief"],
			"output_schema": "{top: RankedListing[≤3], formula, pet_unknown_used: boolean}",
			"depends_on": ["S4"],
			"done_when": "out.top.length === Math.min(3, $S3.count) && isSortedDesc(out.top, 'score')",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "none",
				"replan_if": "$S3.count < 3 → hiện số đang có + gợi ý nới tiêu chí (không chặn các bước sau)"
			}
		},
		{
			"id": "S6",
			"goal": "Tạo bảng so sánh top 3: giá, giá cũ hay không, quãng đường tới quận 1, diện tích, thú nuôi.",
			"agent": "code:core/listings",
			"allowed_tools": ["listings.compare"],
			"inputs": ["$S5.top", "$S4.distances"],
			"output_schema": "{rows: {listing_id, price_vnd, stale_price, straight_km, road_km_est, size_m2, pet_policy, score}[]}",
			"depends_on": ["S5"],
			"done_when": "out.rows.length === $S5.top.length",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": false,
			"on_failure": { "retries": 0, "fallback": "none", "replan_if": null }
		},
		{
			"id": "S7",
			"goal": "Lấy các khung giờ xem còn trống của căn #1 trong ngày 'thứ 7 này' đã chuẩn hoá.",
			"agent": "code:core/listings",
			"allowed_tools": ["listingService.slots"],
			"inputs": [
				"$S5.top[0].id",
				"$S2.brief.viewing_date",
				"$S2.brief.viewing_time",
				"clock_now"
			],
			"output_schema": "{listing_id, date, slots: string[], chosen: string|null, needs_time_choice: boolean}",
			"depends_on": ["S5"],
			"done_when": "out.slots.every(s => s.startsWith(out.date) && s > clock_now)",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "slots rỗng → 3 khung gần nhất của căn #1, rồi tới căn #2",
				"replan_if": "slots rỗng cho cả top 3"
			}
		},
		{
			"id": "S8",
			"goal": "Soạn tin nhắn hẹn xem nhà gửi chủ căn #1, có placeholder {thoi_gian}, hỏi xác nhận nuôi mèo.",
			"agent": "writer",
			"allowed_tools": ["emit_draft"],
			"inputs": [
				"$S5.top[0].{title, area, price_vnd, owner_display_name}",
				"$S2.brief.pets",
				"purpose=viewing_request"
			],
			"output_schema": "{text: string(≤600, chứa '{thoi_gian}'), questions_for_owner: string[]}",
			"depends_on": ["S5"],
			"done_when": "out.text.includes('{thoi_gian}') && !containsPhone(out.text) && out.text.length <= 600",
			"budget": {
				"input_tokens": 600,
				"output_tokens": 200,
				"model_calls": 2,
				"timeout_ms": 8000
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 1,
				"fallback": "template_draft (degraded=true)",
				"replan_if": null
			}
		},
		{
			"id": "S9",
			"goal": "Tạo một thẻ xác nhận gộp: đặt lịch xem căn #1 và (tuỳ chọn) gửi tin nháp cho chủ nhà.",
			"agent": "code:core/confirm",
			"allowed_tools": ["confirm.issue", "ambiguity.pickQuestion"],
			"inputs": ["$S5.top[0].id", "$S7", "$S8.text"],
			"output_schema": "{card: {action: 'book_viewing+send_msg', params: {listing_id, slot, message, send_message: boolean}, token, expires_at, inferred_fields[]} | null, question: Question | null}",
			"depends_on": ["S7", "S8"],
			"done_when": "($S7.needs_time_choice ? out.question.type==='missing_commit_param' && out.question.quick_replies.length === $S7.slots.length : out.card.token != null) && noBookingCreated()",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": true,
			"on_failure": {
				"retries": 0,
				"fallback": "none",
				"replan_if": "user sửa tham số trên thẻ → issue lại token"
			}
		},
		{
			"id": "S10",
			"goal": "Ghép trả lời bằng template: top 3, bảng so sánh, giả định đã dùng, ≤1 câu hỏi, thẻ.",
			"agent": "code:agent/respond",
			"allowed_tools": ["respond.render"],
			"inputs": ["$S2.assumptions", "$S5", "$S6", "$S9"],
			"output_schema": "{text, cards[], quick_replies[], question_count: 0|1}",
			"depends_on": ["S6", "S9"],
			"done_when": "out.question_count <= 1 && !containsPhone(out)",
			"budget": {
				"input_tokens": 0,
				"output_tokens": 0,
				"model_calls": 0,
				"timeout_ms": 100
			},
			"needs_confirmation": false,
			"on_failure": {
				"retries": 0,
				"fallback": "trả lời tối thiểu",
				"replan_if": null
			}
		}
	]
}
```

## Phụ lục B: Nhật ký token mẫu (chạy thật)

File đầy đủ: [docs/sample-run.json](docs/sample-run.json). Xuất bằng nút "Xuất nhật ký JSON", đúng định dạng đề (có thêm trường, không bớt). Model `chib/deepseek-v4.1-flash` qua endpoint tương thích OpenAI, đồng hồ giả lập thứ 4 16/12/2026 10:00, bộ dữ liệu mẫu 24 tin. Nhật ký này ghi trước khi thêm ví dụ mẫu vào prompt NLU (D43): sau thay đổi đó, T1 đo lại là 2.229 token (input NLU +~296 token/lần, phần lớn được cache).

| task | Câu của người dùng                                                                      | Lần gọi model            | Token (vào / ra / cached)       | Kết quả                                                                                                                  |
| ---- | --------------------------------------------------------------------------------------- | ------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| T1   | Nhiệm vụ mẫu (tìm, top 3, so sánh quãng đường tới quận 1, đặt lịch thứ 7 này, soạn tin) | 2 (nlu + writer)         | 1.624 / 220 / 0 = **1.844**     | Top 3 + bảng so sánh + thẻ xác nhận; sửa trên thẻ (bật gửi tin) → token mới → xác nhận → 1 booking + 1 tin nhắn mô phỏng |
| T2   | Phiên mới: "Có căn nào mới không?"                                                      | 0                        | 0                               | Nhớ Brief qua phiên, liệt kê tin chưa xem, không hỏi lại                                                                 |
| T3   | "Mình nghĩ lại rồi, ngân sách tối đa 15 triệu nha" rồi "tối đa 13 triệu"                | 2 (nlu × 2, lượt 1 và 2) | 2.126 / 135 / 1.792 = **2.261** | Câu 1 có từ đổi ý → cập nhật thẳng; câu 2 mâu thuẫn → hỏi kèm cả hai giá trị                                             |
| T4   | "Căn thứ 2 đi"                                                                          | 0                        | 0                               | Đường nhanh bằng code                                                                                                    |

Trích nguyên văn lần gọi đầu tiên trong file (T1, lượt 1, agent nlu):

```json
{
	"call_id": "c_aaa5dd11-0fd",
	"turn": 1,
	"agent": "nlu",
	"subtask_id": "S1",
	"purpose": "understand",
	"input_tokens": 1086,
	"cached_input_tokens": 0,
	"output_tokens": 82,
	"usage_source": "provider",
	"retry_of": null,
	"latency_ms": 3447,
	"plan_id": "PL-7059cb40-9721-4edd-88a1-7aa68cd3d8d1",
	"model": "chib/deepseek-v4.1-flash",
	"mode": "live",
	"estimated": false,
	"degraded": false,
	"error": null
}
```

Số chính xác của từng lần gọi nằm trong file; bảng trên là tổng theo nhiệm vụ.
