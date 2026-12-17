# Kế hoạch: khung sapp-mcp-hub và connector TalentHub (phương án C)

Trạng thái: **nháp, chờ duyệt**. Thay thế `2026-12-16-mcp-hub-talenthub.md`.

## 1. Mục tiêu

`sapp-mcp-hub` là MCP server trung gian của IT, nằm giữa **SAPP Copilot** (bản fork LibreChat) và app của các phòng ban.

- Trước mắt: connector **TalentHub** (web Apps Script của HR), có tool MCP và thẻ MCP App.
- Về sau: mỗi phòng ban thêm một connector theo cùng một khuôn, không phải dựng server mới.
- Hub **không chứa luật nghiệp vụ hay luật quyền** của phòng ban. Hub lo: xác thực người dùng, giao thức MCP, giao diện
  MCP App, nhật ký, giới hạn tải. Mọi việc chạm dữ liệu do app của phòng ban làm.

## 2. Quyết định đã chốt

| Quyết định | Nội dung | Nguồn |
|---|---|---|
| Phương án C cho TalentHub | Hub gọi các hàm `mcp_*` của Apps Script qua Apps Script API (`scripts.run`), bằng một tài khoản hệ thống @sapp.edu.vn. Không đọc Sheet trực tiếp | Báo cáo https://claude.ai/artifact/4GLDceWzBrYpYQtRWvwPFm |
| TalentHub giữ hạ tầng | Không chuyển hạ tầng. TalentHub tiếp tục phát triển trên Apps Script và bổ sung phân quyền | Người dùng, 17/12/2026 |
| Không dùng service account cho TalentHub | `scripts.run` không chạy bằng service account | [Google: Execute functions with the Apps Script API](https://developers.google.com/apps-script/api/how-tos/execute) |
| Hàm `mcp_*` là hợp đồng API | Tham số và kết quả JSON rõ ràng, mã lỗi thống nhất, không có gì đặc thù Apps Script. Sau này TalentHub đổi hạ tầng thì hub chỉ thay lớp kết nối | Thảo luận 17/12/2026 |

## 3. Kiến trúc

```mermaid
flowchart LR
  U[Nhân viên] --> LC[SAPP Copilot<br/>LibreChat]
  LC -- "MCP streamable-http<br/>/mcp/talenthub<br/>+ danh tính" --> HUB[sapp-mcp-hub]
  LC -. "/mcp/&lt;phòng ban khác&gt;" .-> HUB
  HUB -- "Apps Script API scripts.run<br/>tài khoản hệ thống" --> GAS[TalentHub Apps Script<br/>hàm mcp_*]
  GAS --> GS[(ATS_Data)]
  HUB -. "adapter khác<br/>(REST, DB, Sheets…)" .-> OTHER[App phòng ban khác]
```

- **Một tiến trình, nhiều connector.** Mỗi connector có đường dẫn riêng `/mcp/<connector>`, nên trong LibreChat mỗi
  connector là một MCP server riêng, bật tắt và cấp cho nhóm người dùng riêng được.
- **Connector = tool + giao diện + adapter.** Adapter là lớp duy nhất biết cách nói chuyện với app phòng ban. TalentHub
  dùng adapter Apps Script API; phòng ban khác có thể dùng REST, Sheets hay DB mà không đụng phần còn lại.

| Thành phần | Chọn | Lý do |
|---|---|---|
| Ngôn ngữ | TypeScript, Node.js LTS | SDK MCP và SDK MCP Apps chính thức có bản TS |
| Quản lý repo | pnpm workspaces | Nhiều gói trong một repo, connector tách gói riêng |
| MCP | `@modelcontextprotocol/sdk`, transport streamable-http, chế độ không giữ phiên | LibreChat kết nối qua URL, dễ chạy nhiều bản |
| MCP App | `@modelcontextprotocol/ext-apps`, tài nguyên `ui://`, mỗi thẻ build thành một file HTML | LibreChat hỗ trợ từ v0.8.9 (`mcpSettings.apps: true`) |
| Kiểm tra dữ liệu vào ra | zod | Schema tool và hợp đồng `mcp_*` viết một lần, dùng cho cả kiểm tra lẫn tài liệu |
| Test | vitest | Nhanh, chạy được trên Windows và CI |
| Chạy | Docker Compose trên VM của IT | Theo hạ tầng IT (điểm mở 3) |

## 4. Cấu trúc thư mục

```
apps/
  hub/                      # tiến trình HTTP: nạp connector, gắn /mcp/<id>, /healthz
packages/
  core/                     # dùng chung cho mọi connector
    identity/               # lấy danh tính: header + khóa chung (bước đầu), OIDC (về sau)
    audit/                  # nhật ký: ai, connector, tool, mã đối tượng, thời gian, kết quả. Không ghi dữ liệu cá nhân
    errors/                 # mã lỗi chung: KHONG_CO_QUYEN, KHONG_TIM_THAY, DU_LIEU_SAI, NGUON_LOI, QUA_TAI
    limits/                 # giới hạn số lệnh đồng thời và lưu tạm kết quả đọc theo người dùng
    connector.ts            # khuôn connector: id, tools, ui, adapter, biến môi trường cần có
  google/                   # client Apps Script API: lấy token tài khoản hệ thống, gọi scripts.run, đổi lỗi
  ui-kit/                   # khung build thẻ MCP App thành một file HTML, style chung, cầu nối gọi tool
connectors/
  example/                  # connector mẫu, chép khi thêm phòng ban mới
  talenthub/
    contract.ts             # hợp đồng các hàm mcp_* (zod): tham số, kết quả, lỗi
    adapter.ts              # gọi mcp_* qua packages/google
    tools/                  # mỗi tool một file, chỉ ánh xạ sang hợp đồng
    ui/                     # thẻ MCP App (mượn style từ UI_Css.html của TalentHub)
    test/                   # test với adapter giả, không cần Google
    README.md               # tool nào, quyền nào, cần gì từ phía TalentHub
deploy/
  Dockerfile
  compose.yaml
  .env.example              # tên biến, không có giá trị thật
  librechat.mcp.example.yaml  # đoạn cấu hình mẫu cho LibreChat
docs/
  adding-a-connector.md         # cách thêm connector cho phòng ban mới
kb/                         # intent, specs, plans, decisions, current-state
```

## 5. Danh tính và phân quyền

- **Bước đầu:** LibreChat gửi email người dùng trong header (placeholder `{{LIBRECHAT_USER_EMAIL}}` trong
  `librechat.yaml`) kèm một khóa chung giữa hai server. Hub chỉ nhận yêu cầu có khóa đúng, từ mạng nội bộ. Cần xác
  nhận ở điểm mở 2.
- **Về sau:** hub tự xác thực người dùng qua OAuth/OIDC (Google hoặc Keycloak). `packages/core/identity` tách sẵn để đổi
  cách lấy danh tính mà không sửa connector.
- **Hub không kiểm quyền nghiệp vụ.** Hub truyền email đã xác thực sang `mcp_*`. Apps Script kiểm bên gọi đúng là tài
  khoản hệ thống, rồi áp `coQuyen_` như web. Phân quyền bổ sung trên TalentHub tự áp dụng cho Copilot.
- Email chỉ lấy từ bước xác thực, **không bao giờ là tham số của tool** (mô hình AI không được điền email).

## 6. Dữ liệu cá nhân

Mọi thứ tool trả về đều đi tới nhà cung cấp mô hình mà LibreChat dùng.

- Giai đoạn đầu không trả email, SĐT, nội dung CV, link CV của ứng viên. Chỉ trả mã, bước, ngày, số liệu tổng hợp.
- Họ tên ứng viên: chờ chốt (điểm mở 6).
- Nhật ký của hub không ghi dữ liệu ứng viên.
- Không đưa vào repo: refresh token, khóa chung, `.env`, dữ liệu ứng viên thật.

## 7. Các bước (mỗi dòng một PR)

| # | Việc | Kết quả nghiệm thu | Phụ thuộc |
|---|---|---|---|
| P0 | **Kiểm tiền đề**, không code | Có câu trả lời cho các điểm mở 1–5 ở mục 9 | — |
| P1 | **Khung repo**: pnpm workspaces, `apps/hub`, `packages/core` (identity bằng header, audit, errors), connector mẫu với tool `ping`, Dockerfile, compose, lint + test chạy trên CI | `docker compose up`; MCP Inspector gọi `/mcp/example` tool `ping` ra kết quả; gọi thiếu khóa chung bị từ chối; test xanh | P0 (điểm 3) |
| P2 | **Connector TalentHub, đọc, với adapter giả**: `contract.ts` cho các hàm `mcp_*` đọc, 4 tool đọc (mục 8), test trên adapter giả | Test: mỗi tool gọi đúng hàm `mcp_*`, truyền email từ danh tính chứ không từ tham số; lỗi `KHONG_CO_QUYEN` từ adapter thành thông báo rõ cho người dùng | P1 |
| P3 | **Adapter Apps Script thật**: `packages/google` (token tài khoản hệ thống, `scripts.run`, đổi lỗi, giới hạn đồng thời, lưu tạm) | Gọi được một hàm `mcp_*` đọc trên **bản sao** dự án TalentHub + bản sao Sheet; đo và ghi thời gian mỗi lần gọi | P2; phía TalentHub có `mcp_*` đọc + deploy API executable (mục 10) |
| P4 | **Lên VM và gắn vào LibreChat** | Trong Copilot, hỏi "tin nào sắp quá hạn" ra đúng theo quyền người hỏi (thử 4 vai trò: quản trị, TA, HM, không vai trò) | P3; điểm mở 2, 3, 5 |
| P5 | **Thẻ MCP App** tổng quan tin tuyển dụng, có nút "Mở trong TalentHub" | Thẻ hiện trong khung chat; bấm nút mở đúng web | P4; điểm mở 1 |
| P6 | **Khuôn connector cho phòng ban mới**: hoàn thiện `connectors/example`, `docs/adding-a-connector.md` | Một người làm theo tài liệu tạo được connector mới chạy `ping` mà không sửa `apps/hub` hay `packages/` | P1 (làm được song song P2–P5) |

Chưa làm trong kế hoạch này (sẽ có kế hoạch riêng): tool ghi của TalentHub (giai đoạn 2 của báo cáo), xác thực OIDC,
connector phòng ban thứ hai.

## 8. Tool TalentHub giai đoạn đầu (chỉ đọc)

| Tool | Hàm `mcp_*` | Trả về |
|---|---|---|
| `talenthub_list_jobs` | `mcp_danhSachTin` | Tin người hỏi được thấy: mã, vị trí, khối, trạng thái, hạn tuyển, link mở. Lọc theo trạng thái, khối |
| `talenthub_job_overview` | `mcp_tongQuanTin` | Một tin: số đơn theo bước, số ngày còn lại so với hạn, link mở. Không trả danh sách ứng viên |
| `talenthub_overdue` | `mcp_tinTreHan` | Tin quá hạn hoặc sắp quá hạn trong N ngày |
| `talenthub_pending_approvals` | `mcp_viecChoDuyet` | Việc đang chờ chính người hỏi duyệt |

Tên hàm `mcp_*` là đề xuất, chốt cùng người phát triển TalentHub ở P2.

## 9. Điểm mở

| # | Câu hỏi | Ai trả lời | Ảnh hưởng |
|---|---|---|---|
| 1 | LibreChat của SAPP Copilot là bản nào? Đã bật được `mcpSettings.apps` chưa? | Người quản lý Copilot | P5 |
| 2 | Header có lấy được email người dùng không (`{{LIBRECHAT_USER_EMAIL}}`)? Copilot đăng nhập bằng gì (Google, Keycloak)? | Người quản lý Copilot | P1, P4 |
| 3 | Hub chạy trên VM nào? LibreChat gọi tới được không (mạng, tên miền, HTTPS)? | IT hạ tầng | P1, P4 |
| 4 | Ai tạo tài khoản hệ thống @sapp.edu.vn, project Google Cloud, OAuth client? | IT + quản trị Workspace | P3 |
| 5 | Ai được dùng connector TalentHub trong Copilot (mọi người hay nhóm HR)? | TA Lead | P4 |
| 6 | Trả họ tên ứng viên qua Copilot được không? | TA Lead + IT | Dữ liệu tool trả |
| 7 | Luồng làm việc của repo: nhánh + PR, hay đẩy thẳng `main`? | IT | Từ P1 |

## 10. Việc phía TalentHub (repo `sapp-talenthub-demo`, không làm ở đây)

Cần có trước P3. Ghi vào `docs/ai/tasks.md` của TalentHub khi kế hoạch được duyệt.

1. Gắn dự án Apps Script vào project Google Cloud chuẩn, bật Apps Script API, thêm bản deploy API executable.
2. Tách phần lõi của các hàm `api*` để nhận email từ ngoài vào, giữ nguyên hành vi web.
3. Thêm các hàm `mcp_*` đọc theo `connectors/talenthub/contract.ts`: kiểm bên gọi là tài khoản hệ thống, kiểm quyền bằng
   `coQuyen_`, ghi nhật ký với nguồn Copilot.
4. Phòng HR chia sẻ `ATS_Data` cho tài khoản hệ thống.

## 11. Quy ước repo

- Commit theo Conventional Commits tiếng Anh, scope là tên connector hoặc gói (`feat(talenthub): …`, `chore(core): …`).
- Mỗi connector có README riêng: tool nào, gọi tới đâu, cần biến môi trường gì, ai là đầu mối phía phòng ban.
- Thêm connector mới không được sửa `apps/hub`; nếu phải sửa `packages/core` thì là PR riêng.
