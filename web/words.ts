export const words = {
  // Sign in and out
  trust: [
    "Sign in only on a computer you trust. This page needs your password to show your notes. Whoever controls this computer or this website could change the page to get your password and read your notes.",
    "Chỉ đăng nhập trên máy mà bạn tin tưởng. Trang này cần mật khẩu để mở ghi chú của bạn. Ai kiểm soát máy này hoặc trang web này đều có thể sửa trang để lấy mật khẩu và đọc ghi chú của bạn.",
  ],
  user: ["User name", "Tên người dùng"],
  password: ["Password", "Mật khẩu"],
  enter: ["Sign in", "Đăng nhập"],
  exit: ["Sign out", "Đăng xuất"],
  wrong: [
    "The user name or the password is wrong.",
    "Sai tên người dùng hoặc mật khẩu.",
  ],
  tooMany: [
    "Too many tries, or the server is busy. Try again in a minute.",
    "Bạn thử quá nhiều lần, hoặc máy chủ đang bận. Vui lòng chờ một phút rồi thử lại.",
  ],
  unreachable: [
    "Cannot reach the server. Check your internet connection and try again.",
    "Không kết nối được với máy chủ. Hãy kiểm tra mạng rồi thử lại.",
  ],
  login: [
    "Could not sign in. Try again later.",
    "Không đăng nhập được. Hãy thử lại sau.",
  ],
  list: [
    "Could not read the list of notes. Sign in again.",
    "Không đọc được danh sách ghi chú. Hãy đăng nhập lại.",
  ],
  failed: [
    "Your notes are no longer on this screen, but the server did not confirm that you are signed out. To be sure, end this session in FreeInk on your computer.",
    "Ghi chú của bạn không còn trên màn hình này, nhưng máy chủ chưa xác nhận bạn đã đăng xuất. Để chắc chắn, hãy kết thúc phiên này trong FreeInk trên máy tính của bạn.",
  ],
  ended: [
    "You were signed out. Sign in again.",
    "Bạn đã bị đăng xuất. Hãy đăng nhập lại.",
  ],
  expired: [
    "You were signed out, and your latest changes are not saved yet. Sign in to the same account to save them. Keep this tab open.",
    "Bạn đã bị đăng xuất và các thay đổi mới nhất chưa được lưu. Hãy đăng nhập lại cùng tài khoản để lưu. Đừng đóng thẻ này.",
  ],

  // The state of saving
  waiting: ["Saving…", "Đang lưu…"],
  saved: ["Saved", "Đã lưu"],
  leaving: [
    "Saving your latest changes before signing out. Keep this tab open.",
    "Đang lưu các thay đổi mới nhất trước khi đăng xuất. Đừng đóng thẻ này.",
  ],
  readonly: [
    "You can only read here, because FreeInk is open for writing in another tab. To write here, close that tab and sign in again.",
    "Ở đây bạn chỉ có thể đọc, vì FreeInk đang mở để viết trong một thẻ khác. Để viết ở đây, hãy đóng thẻ kia rồi đăng nhập lại.",
  ],
  away: [
    "No connection. FreeInk tries again by itself.",
    "Không có kết nối mạng. FreeInk sẽ tự thử lại.",
  ],
  offline: [
    "No connection. Your latest changes are not saved yet. Keep this tab open. FreeInk tries again by itself.",
    "Không có kết nối mạng. Các thay đổi mới nhất chưa được lưu. Đừng đóng thẻ này. FreeInk sẽ tự thử lại.",
  ],
  busy: [
    "The server is busy. Your latest changes are not saved yet. Keep this tab open. FreeInk tries again by itself.",
    "Máy chủ đang bận. Các thay đổi mới nhất chưa được lưu. Đừng đóng thẻ này. FreeInk sẽ tự thử lại.",
  ],
  full: [
    "Your cloud storage is full, so your latest changes are not saved. Delete notes that you do not need in FreeInk on your computer, then choose Try again.",
    "Dung lượng đám mây đã đầy nên các thay đổi mới nhất chưa được lưu. Hãy xóa bớt ghi chú không cần trong FreeInk trên máy tính, rồi bấm Thử lại.",
  ],
  large: [
    "This page is too large to save. Give up its unsaved changes, then go on writing on a new page.",
    "Trang này quá lớn nên không lưu được. Hãy bỏ các thay đổi chưa lưu của trang, rồi viết tiếp trên một trang mới.",
  ],
  update: [
    "This page of FreeInk is too old to save your latest changes. Write down what you need, give up the unsaved changes, then load this website again.",
    "Trang FreeInk này đã cũ nên không lưu được các thay đổi mới nhất. Hãy chép lại phần bạn cần, bỏ các thay đổi chưa lưu, rồi tải lại trang web.",
  ],
  refused: [
    "The server did not accept your latest changes. Choose Try again. If that does not help, give up the unsaved changes.",
    "Máy chủ không nhận các thay đổi mới nhất. Hãy bấm Thử lại. Nếu vẫn không được, hãy bỏ các thay đổi chưa lưu.",
  ],
  retry: ["Try again", "Thử lại"],
  giveUp: ["Give up unsaved changes…", "Bỏ các thay đổi chưa lưu…"],
  loseTitle: ["Lose these changes?", "Bỏ các thay đổi này?"],
  loseText: [
    "What you wrote last here was not saved and will be lost for good. Everything saved before stays.",
    "Phần bạn vừa viết ở đây chưa được lưu và sẽ mất hẳn. Những gì đã lưu trước đó vẫn còn.",
  ],
  lose: ["Lose the changes", "Bỏ thay đổi"],
  keep: ["Keep them", "Giữ lại"],
  removed: ["a deleted page", "một trang đã xóa"],

  // What happened
  merged: [
    "Somebody also wrote on this page on another device. Both changes are now together. Please check the page.",
    "Trang này cũng vừa được viết trên thiết bị khác. Hai bên đã được gộp lại. Hãy kiểm tra trang.",
  ],
  copy: [
    "This page was changed or deleted on another device. What you wrote is safe in a new note.",
    "Trang này đã bị sửa hoặc xóa trên thiết bị khác. Phần bạn viết vẫn còn, trong một ghi chú mới.",
  ],
  restored: [
    "The server went back to an older copy. FreeInk saves again what you wrote here.",
    "Máy chủ đã quay về một bản cũ hơn. FreeInk đang lưu lại những gì bạn đã viết ở đây.",
  ],
  gone: [
    "This note was deleted on another device, so no page was added.",
    "Ghi chú này đã bị xóa trên thiết bị khác nên không thêm được trang.",
  ],
  stale: [
    "Could not check for changes from your other devices. Load this website again if this stays.",
    "Không kiểm tra được thay đổi từ thiết bị khác. Nếu vẫn thấy dòng này, hãy tải lại trang web.",
  ],
  someUnreadable: [
    "Some notes cannot be shown here. Open them in FreeInk on your computer.",
    "Một số ghi chú không hiển thị được ở đây. Hãy mở chúng trong FreeInk trên máy tính.",
  ],

  // Notes
  notes: ["Notes", "Ghi chú"],
  create: ["New note", "Ghi chú mới"],
  title: ["Name of the note", "Tên ghi chú"],
  make: ["Create", "Tạo"],
  cancel: ["Cancel", "Hủy"],
  close: ["Close", "Đóng"],
  search: ["Search notes…", "Tìm ghi chú…"],
  folders: ["All folders", "Tất cả thư mục"],
  none: ["No folder", "Không có thư mục"],
  untitled: ["Untitled note", "Ghi chú chưa đặt tên"],
  onePage: ["page", "trang"],
  manyPages: ["pages", "trang"],
  other: ["other version", "bản khác"],
  pick: [
    "Choose a note to read or write. To add text, shapes or files, or to see earlier versions, use FreeInk on your computer.",
    "Chọn một ghi chú để đọc hoặc viết. Để thêm chữ, hình, tệp hoặc xem phiên bản cũ, hãy dùng FreeInk trên máy tính.",
  ],
  word: [
    "This is a Word note. Open it in FreeInk on your computer.",
    "Đây là ghi chú Word. Hãy mở trong FreeInk trên máy tính.",
  ],
  deleted: [
    "This note was deleted on another device.",
    "Ghi chú này đã bị xóa trên thiết bị khác.",
  ],
  unreadable: [
    "This note cannot be shown here. Open it in FreeInk on your computer.",
    "Ghi chú này không hiển thị được ở đây. Hãy mở trong FreeInk trên máy tính.",
  ],

  // Pages
  scroll: ["Pages of the note", "Các trang của ghi chú"],
  pageNumber: ["Page", "Trang"],
  append: ["Add page", "Thêm trang"],
  graphics: [
    "Picture of the page. Handwriting and drawings are not read aloud.",
    "Ảnh của trang. Chữ viết tay và hình vẽ không đọc thành lời được.",
  ],
  wait: ["Loading…", "Đang tải…"],
  page: [
    "This page cannot be shown. Open it in FreeInk on your computer.",
    "Không hiển thị được trang này. Hãy mở trong FreeInk trên máy tính.",
  ],
  warning: [
    "Something on this page may be missing here. Check it in FreeInk on your computer.",
    "Trang này có thể hiển thị thiếu. Hãy kiểm tra trong FreeInk trên máy tính.",
  ],
  less: ["Zoom out", "Thu nhỏ"],
  more: ["Zoom in", "Phóng to"],

  // Writing
  tools: ["Writing tools", "Công cụ viết"],
  pen: ["Pen", "Bút mực"],
  highlighter: ["Highlighter", "Bút đánh dấu"],
  eraser: ["Eraser", "Tẩy"],
  undo: ["Undo", "Hoàn tác"],
  redo: ["Redo", "Làm lại"],
  ink: ["Color and width", "Màu và độ dày"],
  black: ["Black", "Đen"],
  red: ["Red", "Đỏ"],
  orange: ["Orange", "Cam"],
  green: ["Green", "Xanh lá"],
  blue: ["Blue", "Xanh dương"],
  thin: ["Thin", "Mảnh"],
  medium: ["Medium", "Vừa"],
  thick: ["Thick", "Dày"],

  light: ["Light mode", "Chế độ sáng"],
  dark: ["Dark mode", "Chế độ tối"],
};
export type Label = keyof typeof words;
