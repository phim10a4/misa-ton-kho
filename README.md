# MISA Tồn Kho

Xem nhanh **tồn tối thiểu** từng mặt hàng từ MISA AMIS Kế toán, khi mã hàng bên mua và bên bán không khớp nhau và công ty chưa kiểm kê định kỳ.

**Công thức:** Còn ít nhất = (Mua − trả NCC) từ ngày mốc − (Bán − khách trả) từ ngày mốc.
Ngày mốc mặc định là **lần mua lớn gần nhất** (SL ≥ 1,5 × trung vị các lần mua). Nếu không có lần mua nào đủ lớn thì lấy lần mua gần nhất. Có thể bấm chọn mốc khác trên web app.

```
MISA (trình duyệt đã đăng nhập)
   │  Chrome extension gọi API báo cáo: Sổ chi tiết mua hàng + Sổ chi tiết bán hàng
   ▼
Apps Script + Google Sheet  (DATA: dữ liệu gộp theo ngày · QUYDOI: bảng gộp tên · LOG)
   ▼
Web app (docs/index.html, GitHub Pages; hoặc link Apps Script …/exec): tìm hàng, xem tồn, chọn mốc, gộp tên lệch
```

## Cài đặt

### 1. Google Sheet + Apps Script
1. Tạo một Google Sheet mới, ví dụ "MISA Tồn Kho".
2. Vào **Tiện ích mở rộng → Apps Script**, dán nội dung `apps-script/Code.gs`. Trong cài đặt dự án, bật hiện tệp `appsscript.json` rồi dán nội dung tương ứng.
3. Chọn hàm `setup` rồi bấm **Chạy** và cấp quyền. Mở **Nhật ký thực thi** để lấy **Mã truy cập**.
4. Bấm **Triển khai → Tùy chọn triển khai mới → Ứng dụng web**: thực thi với tư cách *Tôi*, quyền truy cập *Bất kỳ ai*. Copy URL `…/exec`.

### 2. Chrome extension
1. Mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển**, bấm **Tải tiện ích đã giải nén** rồi chọn thư mục `extension/`.
2. Bấm vào biểu tượng extension, mở **Cài đặt**, dán URL `…/exec`, Mã truy cập và link web app.
3. Trên MISA, mở **Sổ chi tiết mua hàng** và **Sổ chi tiết bán hàng**, mỗi báo cáo một lần. Extension sẽ ghi nhớ mẫu báo cáo (popup hiện ✓ là xong).
4. Bấm **Đồng bộ ngay**. Nếu muốn tự động, đặt số phút ở mục "Tự đồng bộ" (tối thiểu 15 phút; chỉ chạy khi có tab MISA đang mở).

### 3. Web app
**Cách chính: GitHub Pages** — https://phim10a4.github.io/misa-ton-kho/
- Mở link (máy tính hoặc điện thoại), nhập **URL Apps Script `…/exec`** và **Mã truy cập** một lần (trình duyệt sẽ nhớ).
- Sửa `docs/index.html` rồi push lên `main` là trang tự cập nhật sau khoảng 1 phút.
- Trong repo không chứa URL hay mã truy cập nào; hai giá trị này chỉ lưu trong trình duyệt của người dùng.

**Cách phụ: chạy ngay trong Apps Script** — link `…/exec`
1. Trong dự án Apps Script, bấm **+ → HTML**, đặt tên `index`, dán toàn bộ nội dung `docs/index.html`.
2. **Triển khai → Quản lý các bản triển khai → ✏️ → Phiên bản: Phiên bản mới → Triển khai** (giữ nguyên link `…/exec`).
3. Mỗi lần sửa `Code.gs` hoặc `index.html` thì dán lại và lặp lại bước 2.

Lưu ý: `Code.gs` vẫn phải dán lại vào Apps Script và triển khai phiên bản mới mỗi khi sửa, dù dùng cách nào.

## Ghi chú kỹ thuật
- API báo cáo: `POST /g2/api/report/v1/report/dynamic/v2/paging_filter`. Request đầu (`isOnlyData:false`, `p_is_refresh:true`) yêu cầu MISA tính lại báo cáo; sau đó gọi `isOnlyData:true` để đọc dữ liệu theo trang. `pageSize` tối đa là 100.
- Dòng hàng được ghép theo **tên trên chứng từ (`description`) + ĐVT chính**, đã chuẩn hóa (chữ thường, bỏ khoảng trắng thừa). Mã hàng chỉ dùng để tham khảo, vì đây chính là chỗ hai bên bị lệch.
- Mã bắt đầu bằng `DV` (dịch vụ) được bỏ qua. Có thể chỉnh trong `CONFIG.EXCLUDE_CODE_PREFIX` của `inject.js`.
- Mốc chọn tay được lưu theo từng trình duyệt (localStorage). Bảng gộp tên lưu ở sheet QUYDOI nên dùng chung cho mọi người.
