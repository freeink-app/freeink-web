export const words = {
  pageNumber: ["Page", "Trang"],
  graphics: [
    "Page image. Handwriting and graphics have no transcript.",
    "Ảnh trang. Chữ viết tay và hình vẽ chưa có bản văn bản.",
  ],
  tools: ["Writing tools", "Công cụ viết"],
  scroll: ["Note pages", "Các trang ghi chú"],
  pen: ["Pen", "Bút"],
  highlighter: ["Highlighter", "Bút nhớ"],
  eraser: ["Eraser", "Tẩy"],
  undo: ["Undo", "Hoàn tác"],
  redo: ["Redo", "Làm lại"],
  create: ["+ New note", "+ Ghi chú mới"],
  append: ["+ Page", "+ Trang"],
  name: ["Note title", "Tên ghi chú"],
  offline: [
    "Cannot save. Writing paused. Keep this tab open or unsaved changes will be lost.",
    "Không lưu được. Đã dừng viết. Đừng đóng thẻ, bạn sẽ mất phần chưa lưu.",
  ],
  expired: [
    "Your session ended. Sign in to the same account to save. Keep this tab open.",
    "Phiên đã hết hạn. Đăng nhập lại cùng tài khoản để lưu. Đừng đóng thẻ.",
  ],
  wrong: [
    "Sign-in failed. Use the original account and keep this tab open.",
    "Đăng nhập thất bại. Hãy dùng tài khoản cũ và giữ thẻ này mở.",
  ],
  retry: ["Retry", "Thử lại"],
  readonly: [
    "Read only. Close the other writing tab and sign in again to write.",
    "Chỉ đọc. Đóng thẻ đang viết rồi đăng nhập lại để viết.",
  ],
  waiting: [
    "Not saved yet. Keep this tab open.",
    "Chưa lưu. Hãy giữ thẻ này mở.",
  ],
  saved: ["Saved", "Đã lưu"],
  locked: [
    "Signing out after saving. Keep this tab open.",
    "Đang chờ lưu để đăng xuất. Đừng đóng thẻ.",
  ],
  merged: [
    "Changes from another device were merged. Check this page.",
    "Đã gộp thay đổi từ thiết bị khác. Hãy kiểm tra trang này.",
  ],
  copy: [
    "The page changed elsewhere. Your version was saved in a separate note.",
    "Trang đã thay đổi ở nơi khác. Bản của bạn đã lưu thành ghi chú riêng.",
  ],

  trust: [
    "Only sign in on a computer you trust. Whoever runs or delivers this site could change the page to steal your password and read your notes.",
    "Chỉ đăng nhập trên máy bạn tin cậy. Người vận hành hoặc phân phối trang này có thể sửa trang để lấy mật khẩu và đọc ghi chú của bạn.",
  ],
  user: ["Username", "Tên đăng nhập"],
  password: ["Password", "Mật khẩu"],
  enter: ["Sign in", "Đăng nhập"],
  exit: ["Sign out", "Đăng xuất"],
  login: [
    "Could not sign in. Check your details and connection.",
    "Không đăng nhập được. Kiểm tra thông tin và kết nối.",
  ],
  list: [
    "Could not read all notes. Sign in again.",
    "Không đọc được danh sách. Hãy đăng nhập lại.",
  ],
  wait: ["Loading…", "Đang tải…"],
  notes: ["Notes", "Ghi chú"],
  search: ["Search notes", "Tìm ghi chú"],
  folders: ["All folders", "Mọi thư mục"],
  none: ["No folder", "Không có thư mục"],
  word: [
    "This Word note opens in the desktop app",
    "Hãy mở ghi chú Word này trên ứng dụng máy tính.",
  ],
  pick: [
    "Choose a note. Use the desktop app for text, shapes, import, export or see earlier versions.",
    "Chọn ghi chú. Dùng ứng dụng máy tính để sửa chữ, hình, nhập, xuất hoặc xem phiên bản cũ.",
  ],
  page: [
    "Could not show this page. Check your connection or open it on desktop.",
    "Không thể hiển thị trang này. Kiểm tra kết nối hoặc mở trên máy tính.",
  ],
  warning: [
    "Some details may be missing. Check on desktop.",
    "Có thể thiếu chi tiết. Hãy kiểm tra trên máy tính.",
  ],
  failed: [
    "This page was cleared. Could not confirm sign-out. End the session on another device.",
    "Đã xoá nội dung trang. Chưa xác nhận đăng xuất. Hãy kết thúc phiên trên thiết bị khác.",
  ],
  light: ["Light", "Sáng"],
  dark: ["Dark", "Tối"],
  less: ["Zoom out", "Thu nhỏ"],
  more: ["Zoom in", "Phóng to"],
  untitled: ["Untitled", "Chưa đặt tên"],
};
export type Label = keyof typeof words;
