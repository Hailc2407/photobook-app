import { Icon } from "../reader/icons";

const HOW: [string, string][] = [
  ["Thêm ảnh vào trang", "Mở cột Ảnh bên trái, kéo ảnh thả vào trang. Thả lên một ảnh đang có thì ảnh đó được thay."],
  ["Dàn nhiều ảnh một lúc", "Trong cột Ảnh bấm “Chọn nhiều”, chọn ảnh, rồi bấm “Vào trang này” hoặc “Thành trang mới”."],
  ["Đổi bố cục cả trang", "Cột phải, tab Bố cục: bấm một mẫu, ảnh tự xếp lại."],
  ["Dời ảnh trong khung", "Nhấp đúp vào ảnh, kéo để dời, lăn chuột để phóng. Bấm Esc khi xong."],
  ["Đổi chỗ hai ảnh", "Bấm một ảnh, chọn “Đổi chỗ”, rồi bấm ảnh kia. Ảnh kia ở trang khác cũng được."],
  ["Sửa chữ", "Nhấp đúp vào chữ rồi gõ ngay trên trang. Bấm ra ngoài khi xong."],
  ["Chọn nhiều thứ", "Giữ Shift rồi bấm từng thứ, hoặc kéo một khung bao quanh từ chỗ trống."],
  ["Đổi thứ tự trang", "Trong cột Trang, kéo trang tới chỗ mới. Bấm chuột phải để nhân bản, thêm, xoá."],
];
const KEYS: [string, string][] = [
  ["Ctrl/⌘ Z", "Hoàn tác"], ["Shift Ctrl/⌘ Z", "Làm lại"], ["Ctrl/⌘ C, V, X", "Chép, dán, cắt"], ["Ctrl/⌘ D", "Nhân bản"], ["Ctrl/⌘ A", "Chọn hết trang"], ["Delete", "Xoá"],
  ["Mũi tên", "Nhích, hoặc sang trang khi chưa chọn gì"], ["Shift + kéo góc", "Đổi tỉ lệ khung tự do"], ["Alt + kéo", "Không hít vào đường gióng"], ["Ctrl/⌘ + lăn chuột", "Phóng trang"],
];

export function Help({ onClose }: { onClose(): void }) {
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Hướng dẫn" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet help">
        <header><h3>Làm thế nào?</h3><span className="spacer" /><button className="ibtn" autoFocus aria-label="Đóng" onClick={onClose}><Icon n="close" /></button></header>
        <div className="body">
          <dl>{HOW.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
          <h4>Phím tắt</h4>
          <ul>{KEYS.map(([a, b]) => <li key={a}><kbd>{a}</kbd><span>{b}</span></li>)}</ul>
        </div>
      </div>
    </div>
  );
}
