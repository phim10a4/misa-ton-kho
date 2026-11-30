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
