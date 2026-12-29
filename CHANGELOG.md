# Changelog

Lịch sử chỉnh sửa dự án **my-userscript-library**.

## 2026-12-29 11:56

- **Mục tiêu / Yêu cầu**: Sửa lỗi không hiện bảng điều khiển và vẫn chạy clip trên YouTube Music (`YouTube Audio Only` v1.0.1).
- **Danh sách tệp bị ảnh hưởng**:
  - `scripts/youtube-audio-only/youtube-audio-only.user.js`
  - `scripts/youtube-audio-only/CHANGELOG.md`
  - `README.md`
  - `CHANGELOG.md`
- **Chi tiết thay đổi**:
  - Loại bỏ hoàn toàn `innerHTML` trong `createPanel()`, dựng DOM bằng `document.createElement` và `textContent` để tương thích chính sách `TrustedHTML` CSP của YouTube và YouTube Music.
  - Bổ sung tự động chuyển công tắc gốc `ytmusic-av-toggle` của YouTube Music sang chế độ **Song** khi bài hát hỗ trợ (`YT Music Song Mode`).
  - Bổ sung ẩn phần tử `<video>` (`opacity: 0`) + hiển thị thumbnail overlay và rút ngắn thời gian fallback `144p` (`tiny`) khi gặp luồng SABR/UMP.

## 2026-12-29 11:48

- **Mục tiêu / Yêu cầu**: Thêm userscript mới `YouTube Audio Only` để chỉ tải luồng âm thanh (không tải video) trên YouTube (`/watch`) và YouTube Music (`music.youtube.com`).
- **Danh sách tệp bị ảnh hưởng**:
  - `scripts/youtube-audio-only/youtube-audio-only.user.js` (thêm mới)
  - `scripts/youtube-audio-only/README.md` (thêm mới)
  - `scripts/youtube-audio-only/CHANGELOG.md` (thêm mới)
  - `README.md` (cập nhật danh mục script, hướng dẫn cài đặt và cấu trúc thư mục)
  - `CHANGELOG.md` (tạo mới)
- **Chi tiết thay đổi**:
  - Cài đặt hook `fetch` và `XMLHttpRequest` thông qua `unsafeWindow` tại `@run-at document-start` để chặn các request `googlevideo.com/videoplayback` có `mime=video/*` khi đang ở `/watch` hoặc `music.youtube.com`.
  - Bắt URL luồng `mime=audio/*` đã giải mã (kèm fallback đọc từ `playerResponse`), loại bỏ tham số `range`/`rn`/`rbuf`/`ump`/`srfvp`/`alr` và gán trực tiếp vào phần tử `<video>` để tách MediaSource video.
  - Bổ sung cơ chế fallback tự động về chất lượng thấp nhất (`tiny` / `144p`) nếu luồng phát không tương thích trực tiếp.
  - Thêm lớp phủ thumbnail + badge trạng thái codec, bảng điều khiển nổi (lưu cài đặt qua `GM_getValue`/`GM_setValue`), chế độ chống dừng khi chuyển tab/hộp thoại xác nhận và phím tắt `Alt + A`.
