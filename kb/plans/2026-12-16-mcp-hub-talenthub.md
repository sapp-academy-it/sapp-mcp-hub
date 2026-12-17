# Kế hoạch: sapp-mcp-hub và connector đầu tiên (TalentHub)

Trạng thái: **đã thay thế** bởi `2026-12-17-mcp-hub-khung-va-talenthub.md` (đổi sang phương án C: gọi Apps Script API, không đọc Sheet trực tiếp).

## 1. Mục tiêu

`sapp-mcp-hub` là repo trung gian của IT, chạy các MCP server (và MCP App khi client hỗ trợ). Các server này nằm
giữa web/app của phòng ban và **Copilot SAPP** (LibreChat).

- Source của phòng ban **giữ nguyên**. Hub chỉ đọc dữ liệu và trỏ link về đúng màn của web đang chạy.
- Connector đầu tiên: **TalentHub** (web Apps Script của TA). Giai đoạn đầu **chỉ đọc**.
- Có mẫu để thêm connector cho phòng ban khác: `connectors/<tên>/`.

## 2. Kiến trúc

```mermaid
flowchart LR
  U[Nhân viên] --> LC[Copilot SAPP<br/>LibreChat]
  LC -- "MCP streamable-http<br/>+ header danh tính" --> HUB[sapp-mcp-hub<br/>/mcp/talenthub]
  HUB -- "service account<br/>chỉ quyền Xem" --> GS[(Google Sheet<br/>ATS_Data)]
  HUB -. "link mở đúng màn" .-> WEB[Web TalentHub<br/>Apps Script]
  U -- "bấm link, tab mới" --> WEB
```

| Thành phần | Chọn | Lý do |
|---|---|---|
| Ngôn ngữ | TypeScript + Node.js | SDK MCP chính thức và SDK MCP Apps đều có bản TS. Cùng JavaScript với Apps Script, nên chép logic quyền dễ |
| MCP | `@modelcontextprotocol/sdk`, transport streamable-http | LibreChat kết nối được qua URL. Một tiến trình phục vụ nhiều connector theo đường dẫn |
| MCP App (thẻ UI) | `@modelcontextprotocol/ext-apps`, tài nguyên `ui://` | Chỉ làm khi LibreChat bản đang chạy hiện được (mục 6) |
| Dữ liệu TalentHub | Google Sheets API, service account chỉ quyền Xem | Không sửa source phòng ban |
| Chạy | Docker Compose trên VM Proxmox của IT | Theo hạ tầng đã chốt |

Cấu trúc thư mục:

```
connectors/
  talenthub/        # tool, luật quyền, thẻ UI của TalentHub
packages/
  shared/           # đọc danh tính từ header, ghi log, khung server, mẫu thẻ
deploy/             # Dockerfile, compose, mẫu .env (không có giá trị thật)
kb/                 # intent, specs, plans, current-state
```

## 3. Danh tính và phân quyền

- LibreChat gửi danh tính người dùng qua header (`{{LIBRECHAT_USER_*}}` trong `librechat.yaml`) kèm một khoá
  dùng chung (`${ENV}`). Hub chỉ nhận yêu cầu có khoá đúng, đi từ mạng nội bộ.
- Hub áp **đúng luật quyền của web**, chép từ `thayJob_`, `coQuyenJob_`, `suaDuocJob_` và bảng `vai_tro`:
  - Quản trị (TA_LEAD, HRM) thấy mọi job.
  - TA thấy job mình phụ trách (job khác chỉ thấy tên).
  - HM chỉ thấy job có email mình.
  - Không có vai trò thì bị từ chối.
- **Rủi ro lệch luật:** web đổi luật mà hub không đổi theo. Giảm bằng test trên các ca giống `kiemTraB2` K11, và thêm
  một dòng vào `tasks.md` của TalentHub: "đổi luật quyền thì báo IT".
- Sau này: chuyển sang token OIDC (Keycloak) thay cho header + khoá chung.

## 4. Dữ liệu cá nhân

Mọi thứ tool trả về đều đi tới nhà cung cấp mô hình mà LibreChat dùng. Vì vậy:

- **Không trả** email, SĐT, nội dung CV, link CV của ứng viên.
- Chỉ trả mã đơn, mã ứng viên, bước, ngày, và số liệu tổng hợp. Có trả họ tên ứng viên hay không: chờ HR + IT chốt.
- Log của hub không ghi dữ liệu ứng viên, chỉ ghi: ai gọi, tool nào, mã job, thời gian xử lý.

## 5. Các bước (mỗi dòng một PR)

| # | Việc | Kết quả nghiệm thu | Phụ thuộc |
|---|---|---|---|
| P0 | **Kiểm tiền đề**, không code (mục 6) | Có câu trả lời cho 6 điểm mở | — |
| P1 | **Khung repo**: README, `kb/`, khung server TS, tool `ping`, Dockerfile + compose, test | `docker compose up` xong, MCP Inspector gọi được `ping` | P0 (điểm 1, 3) |
| P2 | **TalentHub chỉ đọc**: đọc `ATS_Data`, áp luật quyền, các tool ở bảng dưới | Test quyền: quản trị / TA / HM / không vai trò đúng như web. Gọi được qua Inspector | P1, P0 (điểm 4) |
| P3 | **Đưa lên VM + gắn vào LibreChat**: khai báo trong `librechat.yaml`, thử với tài khoản thật trên dữ liệu thử | Trong Copilot SAPP hỏi "job nào sắp quá hạn" ra đúng theo quyền người hỏi | P2, P0 (điểm 2, 5) |
| P4 | **Thẻ UI** (MCP App) cho tổng quan job, có nút "Mở trong TalentHub" | Thẻ hiện trong khung chat, bấm mở đúng web | P3, LibreChat hỗ trợ MCP Apps |
| P5 | **Link đúng màn**: nút mở thẳng màn Kanban / ứng viên | Bấm link vào đúng màn, đúng job | Agent TalentHub thêm route `?man=…` (ghi vào `tasks.md` của họ) |

Chưa làm ở kế hoạch này: tool ghi (chuyển bước, duyệt), connector phòng ban thứ hai, CI.

Tool TalentHub dự kiến (P2):

| Tool | Trả về | Ghi chú |
|---|---|---|
| `talenthub_list_jobs` | Job người hỏi được thấy: mã, vị trí, khối, trạng thái, hạn tuyển, link mở | Lọc theo trạng thái, khối |
| `talenthub_job_overview` | Một job: số đơn theo từng bước, số ngày còn lại so với SLA, link mở | Trả số liệu, không trả danh sách ứng viên |
| `talenthub_overdue` | Job quá hạn hoặc sắp quá hạn trong N ngày | Theo quyền người hỏi |
| `talenthub_pending_approvals` | Việc chờ người hỏi duyệt (tab duyệt) | Chỉ của chính người hỏi |
| `talenthub_open` | Link mở web (P5 thì mở đúng màn) | Không đọc dữ liệu |

## 6. Điểm mở cần chốt trước P1/P2

| # | Câu hỏi | Ai trả lời | Ảnh hưởng |
|---|---|---|---|
| 1 | LibreChat của Copilot SAPP là bản nào? Có hiện được MCP App (`ui://`) không? | Người quản lý Copilot SAPP | Có làm P4 hay không |
| 2 | Header danh tính có lấy được **email** người dùng không (`{{LIBRECHAT_USER_EMAIL}}`)? Copilot đăng nhập bằng gì (Keycloak / Google)? | Người quản lý Copilot SAPP | Cách hub biết ai đang hỏi |
| 3 | Hub chạy trên VM Proxmox nào? LibreChat gọi tới được VM đó không (mạng, tên miền, HTTPS)? | IT hạ tầng | P1, P3 |
| 4 | Ai tạo service account Google, và chị Ngà chia sẻ quyền Xem `ATS_Data` cho nó? | Quản trị Workspace + TA Lead | P2 |
| 5 | Ai được dùng connector TalentHub trong Copilot (mọi người hay nhóm HR)? | TA Lead | P3 |
| 6 | Trả họ tên ứng viên qua Copilot được không? | TA Lead + IT | Dữ liệu tool trả |

## 7. Quy ước repo

- Commit theo Conventional Commits tiếng Anh, scope là tên connector hoặc mã Jira (`feat(talenthub): …`).
- Không đưa vào repo: khoá service account, `.env`, khoá dùng chung, dữ liệu ứng viên thật.
- Luồng làm việc: chờ chốt (nhánh + PR theo vibemaestro, hay đẩy thẳng `main`).
