# GoFind AI Assistant

Trợ lý AI giúp người thuê nhà: nhớ nhu cầu qua nhiều phiên, tự tìm, so sánh và chuẩn bị trước, chỉ hỏi khi còn thiếu hoặc mâu thuẫn, và chỉ thực hiện việc cam kết (đặt lịch xem, gửi tin cho chủ nhà) sau khi người dùng bấm xác nhận.

- Thiết kế: [ARCHITECTURE.md](ARCHITECTURE.md). Quyết định và giả định: [DECISIONS.md](DECISIONS.md).
- Nhật ký token mẫu (chạy thật): [docs/sample-run.json](docs/sample-run.json).

## Chạy (chỉ cần Docker)

```bash
docker compose up --build
```

Mở <http://localhost:3000>. Lần chạy đầu mất vài phút để build image. Khi khởi động, server tự tạo bảng và nạp 200 tin mẫu (`data/listings-200.json`) nếu cơ sở dữ liệu còn trống. Đã chạy bản cũ (24 tin) thì chạy `docker compose down -v` trước, hoặc nạp file bằng **Xoá hết rồi nạp**.

Nếu cổng 3000 đang bận: `GOFIND_PORT=3100 docker compose up --build`, rồi mở <http://localhost:3100>. Postgres chỉ mở trên `127.0.0.1:5434`; nếu cổng này bận: `GOFIND_DB_PORT=5544`.

Dừng: `docker compose down`. Xoá cả dữ liệu: `docker compose down -v`.

## Nhập API Key và model

Tab **Cài đặt model** ở bên phải màn hình:

1. **Base URL**: endpoint tương thích OpenAI Chat Completions, ví dụ `https://api.openai.com/v1`.
2. **Tên model**: model có function calling, ví dụ `gpt-4o-mini`.
3. **API Key**, rồi bấm **Lưu**, sau đó **Kiểm tra kết nối**.

Về khoá:

- Khoá chỉ nằm trong bộ nhớ của tiến trình backend. Không ghi vào cơ sở dữ liệu, file, log hay nhật ký xuất ra, và luôn hiển thị dạng che (`****abcd`).
- Khoá chỉ được gửi tới đúng base URL đã nhập cùng nó. Đổi base URL mà không nhập lại khoá thì khoá cũ bị bỏ.
- **Khởi động lại container thì phải nhập lại khoá.** Nút **Reset toàn bộ** không xoá khoá; nút **Xoá khoá** thì có.
- Chưa có khoá thì ứng dụng chạy **chế độ mock** (hiểu yêu cầu bằng luật, soạn tin bằng mẫu) để xem được luồng.
- Công tắc **Trả lời tự nhiên bằng model** (mặc định tắt): bật lên thì mỗi lượt gọi model thêm một lần để viết lại câu chữ cho tự nhiên, tốn thêm token. Để tắt khi chấm điểm token.

Muốn dùng model chạy trên chính máy chấm (ví dụ Ollama), nhập base URL `http://host.docker.internal:11434/v1`.

## Công cụ cho giám khảo

Thanh trên cùng của màn hình:

| Công cụ             | Tác dụng                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vai đang dùng       | `renter`, `guest` hoặc `owner`. Chọn owner thì chọn thêm `owner_id`; chỉ owner của chính tin đăng mới thấy số điện thoại đầy đủ. Đổi vai sẽ mở phiên mới                         |
| Bây giờ (giờ VN)    | Đặt thời điểm hiện tại theo giờ Việt Nam. Đồng hồ chạy tiếp từ mốc đó. "Giờ thật" để trở về giờ máy                                                                              |
| Mã nhiệm vụ         | Ví dụ `T1`. Mọi lần gọi model sau đó gắn với mã này cho tới khi đổi mã                                                                                                           |
| Nạp tin đăng (JSON) | Chọn **Nạp thêm** hoặc **Xoá hết rồi nạp**, rồi **Chọn file**. File theo định dạng của đề; tin lỗi bị bỏ qua kèm lý do                                                           |
| Dữ liệu thêm để thử | `data/extra-listings.json`: 8 tin, gồm nhóm cao cấp 65–350 triệu/tháng (biệt thự, nguyên tòa, shophouse, penthouse) và tin ở Quận 10, gồm tin trùng, giá cũ, SĐT trong mô tả và chỉ dẫn lạ. Nạp bằng **Nạp thêm** |
| Dữ liệu nạp sẵn     | `data/listings-200.json` (nạp khi khởi động): 24 tin mẫu + 176 tin sinh có seed trên 12 quận (giá 4–33 triệu), kèm 6 cặp tin trùng, giá cũ, SĐT trong mô tả, chỉ dẫn lạ, tin đã cho thuê. Sinh lại: `node scripts/gen-listings.mjs`. Bộ nhỏ 24 tin: `data/sample-listings.json` |
| Xuất nhật ký JSON   | Tải nhật ký đánh giá của lần chạy hiện tại, đúng định dạng đề (được thêm trường, không bớt)                                                                                      |
| Phiên mới           | Bắt đầu phiên chat mới, **giữ** bộ nhớ người dùng (Search Brief, các tin đã xem)                                                                                                 |
| Reset toàn bộ       | Bấm 2 lần. Xoá mọi state, kể cả nhật ký token, và giữ tin đăng. **Xuất nhật ký trước khi Reset**                                                                                 |

Các tab bên phải: **Search Brief** (xem, sửa, xoá từng tiêu chí AI đang nhớ), **Kế hoạch & nhật ký** (DAG của kế hoạch, trạng thái từng bước, token đã dùng so với ngân sách, từng lần gọi model), **Cài đặt model**.

## Chạy test

Không cần cài gì thêm ngoài Docker:

```bash
docker compose run --rm --no-deps web sh -c "cd /app && pnpm --filter @hoanghuy-test-mid/core --filter @hoanghuy-test-mid/llm test"
```

Bộ này gồm test chuẩn hoá tiền và ngày tiếng Việt, cổng xác nhận, che số điện thoại, máy trạng thái Search Brief, planner, và lớp gọi model (đo token, retry, không lộ khoá, chặn host lạ).

Test tích hợp cần Postgres (`packages/db`, `packages/agent`: luồng nhiệm vụ mẫu, cổng xác nhận end-to-end, chống chèn chỉ dẫn) chạy trên máy phát triển, xem mục dưới.

Ba tầng kiểm thử: test đơn vị và tích hợp (286 test: core 203, llm 17, db 14, agent 52), smoke test qua HTTP (`scripts/smoke-api.mjs`), và e2e qua giao diện bằng agent-browser (`scripts/e2e.mjs`, 47 bước, chạy được ở mock hoặc `--live` với model thật; thêm `--only='^F'` để chạy một nhóm).

## Phát triển (không bắt buộc cho giám khảo)

Cần Node 24 và pnpm (`corepack enable`).

```bash
pnpm install
docker compose up -d db                                              # Postgres ở 127.0.0.1:5434
docker exec -it $(docker compose ps -q db) psql -U gofind -c "create database gofind_test" -c "create database gofind_test_agent"
for db in gofind gofind_test gofind_test_agent; do (cd packages/db && DATABASE_URL=postgresql://gofind:gofind@localhost:5434/$db npx drizzle-kit push --force); done
DATABASE_URL=postgresql://gofind:gofind@localhost:5434/gofind pnpm dev:web   # http://localhost:3001
pnpm test                                                                   # toàn bộ test
node scripts/smoke-api.mjs data/sample-listings.json http://localhost:3001  # kiểm tra nhanh qua HTTP (sẽ Reset)
node scripts/e2e.mjs http://localhost:3001  # e2e qua giao diện bằng agent-browser, chế độ mock (sẽ Reset; dùng DB riêng)
GOFIND_API_KEY=… GOFIND_BASE_URL=… GOFIND_MODEL=… node scripts/e2e.mjs http://localhost:3001 --live  # như trên, gọi model thật
```

## Cấu trúc

```
apps/web/            Giao diện (TanStack Start + shadcn/ui) và route API /api/rpc
packages/core/       Lõi xác định, không phụ thuộc model: tiền/ngày, Search Brief, cổng xác nhận,
                     che số điện thoại, lọc/xếp hạng/khoảng cách, phát hiện chỗ chưa rõ, planner
packages/llm/        Cổng duy nhất tới model: khoá trong RAM, chặn host lạ, đo token từng lần gọi, mock
packages/agent/      Hiểu yêu cầu, chạy kế hoạch (DAG), soạn tin, ghép trả lời, hành động cam kết
packages/api/        Router oRPC theo feature (routers/<feature>/<feature>.route.ts + .service.ts)
packages/db/         Schema Drizzle, migration SQL, nạp dữ liệu, dịch vụ tin đăng (che số theo vai)
scripts/             gen-listings.mjs (sinh bộ 200 tin), smoke-api.mjs, e2e.mjs
data/                Dữ liệu mẫu (200 tin nạp sẵn, bộ gốc 24 tin, bộ thêm cao cấp; tên và số điện thoại đều giả)
docs/                Nhật ký token mẫu
```
