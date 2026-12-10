# Photobook Studio

Làm photobook ngay trong trình duyệt, về bất cứ chủ đề nào. Bạn chọn một thư mục ảnh trên máy, sách được dàn sẵn, rồi bạn chỉnh tuỳ ý, lật xem như sách thật và xuất PDF để in.

**Ảnh không rời khỏi máy bạn.** Trang web này không có máy chủ và không có tài khoản. GitHub chỉ chứa mã của chương trình.

## Dùng thế nào

1. Mở trang web, bấm **Tạo photobook**, chọn thư mục ảnh. Mỗi thư mục con có thể thành một chương.
2. Đặt tên sách, chọn khổ (hoặc tự nhập) và phong cách, rồi bấm **Tạo sách**.
3. Chỉnh sửa:
   - Kéo ảnh từ cột trái vào trang. Thả lên một ảnh đang có để thay.
   - Nhấp đúp vào ảnh để dời và phóng ảnh trong khung. Nhấp đúp vào chữ để sửa.
   - Tab **Bố cục** xếp lại ảnh của trang. Tab **Sách** đổi phong cách, khổ sách cho cả cuốn.
   - Ctrl/⌘ + Z hoàn tác, Ctrl/⌘ + C và V chép sang trang khác.
4. Bấm **Sách 3D** để lật xem, **PDF** để xuất bản in.

Sách tự lưu sau mỗi thay đổi. Lần sau mở lại trang là thấy.

## Dữ liệu nằm ở đâu

| Thứ gì | Ở đâu |
| --- | --- |
| Ảnh gốc | Nguyên trong thư mục của bạn, chỉ đọc, không bao giờ bị sửa |
| Sách, bản ảnh thu nhỏ | Bộ nhớ của trình duyệt trên máy bạn (IndexedDB) |
| Trên GitHub | Chỉ mã chương trình |

Trang được khoá bằng [Content Security Policy](vite.config.ts): chính trình duyệt sẽ chặn nếu có đoạn mã nào định gửi dữ liệu sang nơi khác.

Vì sách nằm trong trình duyệt nên **xoá dữ liệu duyệt web là mất sách**. Thỉnh thoảng hãy vào tab **Sách**, bấm **Xuất gói kèm ảnh gốc** để cất một bản `.photobook`. Tệp này mở lại được trên máy khác bằng nút **Mở gói đã xuất**.

## Trình duyệt

| | Chrome, Edge (máy tính) | Safari, Firefox, điện thoại |
| --- | --- | --- |
| Chọn thư mục | Nhớ thư mục, có nút **Quét lại** để lấy ảnh mới | Phải chọn lại mỗi lần muốn thêm ảnh |
| Ảnh gốc | Đọc thẳng từ thư mục | Chép một bản vào bộ nhớ trình duyệt, tốn chỗ hơn |

Nên dùng Chrome hoặc Edge trên máy tính. Ảnh HEIC của iPhone dùng được.

## Chạy trên máy

```bash
npm install
npm run dev
```

## Đưa lên GitHub Pages

Đẩy mã lên nhánh `main`. Trong **Settings → Pages**, chọn nguồn là **GitHub Actions**. Từ đó mỗi lần đẩy mã, web tự cập nhật.

## Giấy phép của phần dùng lại

- Cảnh lật sách 3D dựa trên `create-photo-flipbook-ui` (MIT) và three.js (MIT): xem [docs/third_party](docs/third_party).
- Giải mã HEIC: [heic-to](https://github.com/hoppergee/heic-to) (LGPL-3.0), dùng nguyên bản, không sửa.
- Phông chữ: các bộ Fontsource, giấy phép SIL Open Font License 1.1.
- Vân giấy trong `public/paper` do `scripts/make-paper.py` của dự án này tạo ra.

## Chia sẻ cuốn sách

Nút **Chia sẻ** có hai cách:

- **Gửi một tệp**: một tệp HTML chứa cả cuốn, mở bằng trình duyệt trên máy tính, không cần mạng.
- **Đưa lên web**: một thư mục để đặt lên GitHub Pages. Trên Mac, nhấp đúp `Dang sach len GitHub.command` (cần `gh auth login` một lần): chọn thư mục, chọn repo có sẵn hoặc tạo mới, rồi nhận link. Khoá (nếu có) chỉ nằm trong link, không lên GitHub.

Cả hai cách đều chọn được **Có khoá** (mã hoá, chỉ ai có khoá mới xem) hoặc **Không khoá** (ai có link hay tệp cũng xem được ảnh).
