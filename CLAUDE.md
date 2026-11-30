# CLAUDE.md — MISA Tồn Kho

Người dùng: Hoàng, kế toán Phúc Xuân Foods (Nha Trang). Làm theo kiểu vibe coding: trả lời tiếng Việt, ngắn gọn, đi thẳng vào vấn đề. Khi sửa thì đưa **file đầy đủ**, không đưa diff. Mỗi file có khối `CONFIG` ở đầu để chỉnh tham số.

## Cấu trúc
- `extension/` — Chrome MV3. `inject.js` chạy ở world MAIN trên actapp.misa.vn: bắt header (Authorization, X-MISA-Context, X-Device) và mẫu body của 2 báo cáo, rồi gọi API phân trang. `content.js` làm cầu nối. `background.js` lưu cấu hình, hẹn giờ và POST sang Apps Script. `popup.*` là giao diện.
- `apps-script/Code.gs` — backend gắn Google Sheet (DATA, QUYDOI, LOG). Gồm `doPost` (sync/map/unmap) và `doGet?action=data`. Xác thực bằng Script Property `ACCESS_KEY`.
- `docs/index.html` — web app một file (GitHub Pages), tính toàn bộ ở phía trình duyệt.

## Báo cáo MISA
- Bán: `report_id` = `SalesBookDetailDefault`. Mua: `PUDetailPurchaseByInventoryItemDynamic`.
- Trường dùng: `posted_date`, `description` (tên trên chứng từ), `inventory_item_code`, `main_unit_name`/`unit_name`, `main_quantity`, `return_main_quantity`/`return_quantity`, `stock_code`.
- Ngày truyền dạng UTC: 17/09 (giờ VN) → `2026-09-16T17:00:00.000Z`.

## Dòng dữ liệu gộp
`[date, key, name, code, unit, qty, ret, stock]`, trong đó `key = norm(description) + '|' + norm(unit)`.

## Việc tiếp theo có thể làm
- Kiểm tra `stock_code` bên bán để lọc tồn theo kho.
- Lưu mốc chọn tay lên sheet để dùng chung.
- Nếu công ty có MISA Open API thì thay extension bằng trigger Apps Script chạy theo giờ.

## Trạng thái bàn giao (30/11/2026, chuyển từ chat claude.ai sang Claude Code)
**Bối cảnh:** trong MISA, chứng từ mua và chứng từ bán có thể dùng mã hàng khác nhau cho cùng một mặt hàng. Công ty **chưa kiểm kê định kỳ**, nên cách xem tồn hiện nay là: lấy lần mua lớn gần nhất trừ đi lượng bán từ đó đến nay, ra được tồn tối thiểu. Trước đây Hoàng làm việc này bằng tay: tải 2 sổ chi tiết ra Excel, lọc theo "tên hàng trên chứng từ" rồi trừ.

**Đã xác minh trực tiếp trên MISA (actapp.misa.vn):**
- Gọi lại `paging_filter` bằng header của trang thì chạy được. Muốn đổi khoảng ngày: gửi `isOnlyData:false` + `p_is_refresh:true`. Lần đầu sẽ trả `Total:0`; poll bằng `isOnlyData:true` + `SessionId` vừa nhận thì lần sau có dữ liệu. Đã thử sổ mua 25–29/11: 381 dòng, gộp còn 330, mất khoảng 3 giây.
- `pageSize` chỉ nhận tối đa 100 (200, 500, 1000 đều không trả data). `Code: 211` vẫn là thành công.
- Response có dạng `Data: { SessionId, isCheckSessionStatus, PageData[], SummaryData, Total, TotalDisplay, TableEmpty }`.
- Sổ bán (17/09–30/11) có khoảng 22.781 dòng, tức khoảng 230 trang.
- Dữ liệu có dòng dịch vụ mã `DV…` (gia công, xe chở). Đã loại qua `EXCLUDE_CODE_PREFIX`.

**Chưa kiểm tra:**
- Chạy trọn vòng extension → Apps Script → web app trên máy thật.
- Sổ bán qua flow mới (cùng API nên nhiều khả năng chạy được).
- Sổ bán có `stock_code` hay không.
- Service worker MV3 có bị tắt giữa chừng khi kéo khoảng 230 trang không (hiện việc kéo chạy trong trang, background chỉ nhận kết quả cuối, nên nhiều khả năng ổn).

**GitHub:** repo `phim10a4/misa-ton-kho` đã tạo, còn trống. Phiên chat cũ không có quyền push, nên cần push từ máy này: `git remote add origin https://github.com/phim10a4/misa-ton-kho.git && git push -u origin main`.

**Bước tiếp theo đề xuất:**
1. Push code lên repo.
2. Hướng dẫn Hoàng tạo Google Sheet + Apps Script (`setup`, deploy web app) và nạp extension.
3. Đồng bộ thử, đối chiếu vài mặt hàng với cách tính tay.
4. Bật GitHub Pages cho `/docs` (repo public, hoặc dùng gói Pro).
5. Tinh chỉnh `BIG_RATIO` và cách chọn mốc theo phản hồi thực tế.
