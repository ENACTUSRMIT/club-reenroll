# Club Re-enrollment App

Web app để member đăng ký event mỗi semester, thay Microsoft Forms.
Dùng được trên điện thoại và laptop. Chi phí: 0đ (Supabase Free + Vercel Hobby).

- **Member** vào link gốc (`/`): điền thông tin, chọn event, apply Leadboard, xin giảm số event.
- **EBMBs** vào `/admin`: tạo event, set slot, duyệt cross role, chọn Leadboard, export Excel.
- Slot giữ theo kiểu first come, first served. Hết chỗ thì vào waitlist, có người huỷ là người đầu hàng tự lên.

---

## Setup (làm 1 lần)

### Bước 1. Tạo database (5 phút)

1. Vào Supabase, mở project của m.
2. Menu trái chọn **SQL Editor**, bấm **New query**.
3. Mở file `supabase/schema.sql`, copy toàn bộ nội dung, paste vào, bấm **Run**.
4. Thấy "Success. No rows returned" là xong.

### Bước 2. Đưa code lên GitHub

1. Giải nén file zip (double click).
2. Vào GitHub, bấm dấu **+** góc phải, chọn **New repository**. Đặt tên `club-reenroll`, chọn **Private**, bấm **Create repository**.
3. Ở trang repo mới, bấm link **uploading an existing file**.
4. Kéo thả **toàn bộ các file và thư mục bên trong** thư mục đã giải nén (`app`, `components`, `lib`, `supabase`, `package.json`, ...) vào khung.
5. Kéo xuống cuối, bấm **Commit changes**.

### Bước 3. Cho web lên mạng bằng Vercel

1. Vào Vercel, bấm **Add New**, chọn **Project**.
2. Chọn repo `club-reenroll`, bấm **Import**.
3. Không cần chỉnh gì, bấm **Deploy**, đợi 1–2 phút.
4. Vercel đưa ra một link dạng `https://club-reenroll-xxx.vercel.app`. Đó là link cho member.

### Bước 4. Tạo tài khoản admin

1. Supabase, menu trái chọn **Authentication**, rồi **Users**, bấm **Add user**, chọn **Create new user**.
2. Điền email và mật khẩu, **tick Auto Confirm User**, bấm Create.
3. Vào `link-của-m/admin`, đăng nhập bằng tài khoản vừa tạo.
4. Màn hình báo "No admin access". Bấm **Make me the first admin**.
5. Muốn thêm EBMBs khác: tạo tài khoản cho họ như bước 1–2, rồi vào tab **Club setup**, mục **Admins**, thêm email của họ.

(Khuyên làm thêm: Supabase, **Authentication**, **Sign In / Providers**, tắt **Allow new users to sign up** để không ai tự tạo tài khoản.)

### Bước 5. Nhập dữ liệu của club

Vào `/admin`, tab **Club setup**:
1. Đặt tên club và lời chào.
2. Thêm các department.
3. Tạo semester: đặt giờ mở và giờ đóng đăng ký, số event tối thiểu, bấm **Make current**.

Tab **Events & slots**: bấm **+ Add event**, bấm **Edit**, điền mô tả, tick department được tham gia và số slot (để trống là không giới hạn), nhập các vị trí Leadboard.

### Bước 6. Test trước khi mở thật

Mở link member bằng điện thoại, thử đăng ký bằng SID giả, cancel, apply Leadboard, rồi vào admin xem. Xong thì vào **Members**, xoá các dòng test.

---

## Mỗi semester sau

1. Tab **Club setup**, tạo semester mới và đặt giờ mở và đóng.
2. Tab **Events & slots**, chọn semester mới, dùng **Copy all events from…** để lấy lại danh sách event cũ, rồi sửa.
3. Bấm **Make current** vào đúng ngày mở đăng ký.
4. Sau khi đóng, tab **Members & registrations**, bấm **Export to Excel**. Mỗi semester ra một file riêng gồm 4 sheet: Members, Registrations, Leadboard, Reduction requests.

---

## Điều cần nhớ

- **Supabase Free tự pause sau 1 tuần không ai dùng.** Trước ngày mở đăng ký, vào Supabase bấm **Restore project** nếu thấy nó bị pause. Dữ liệu không mất.
- **Export Excel trước khi xoá semester cũ.** Xoá semester là xoá luôn toàn bộ đăng ký của nó.
- Member nhận diện bằng SID, nên ai biết SID người khác đều đăng ký hộ được. Tab **Activity log** ghi lại mọi thay đổi.
- Chọn Leadboard "Selected" sẽ tự nhả slot Member của người đó ở event đó.
- Đổi "Active" sang "Inactive" hoặc "Last day" sẽ tự nhả hết slot của member đó.

## Cho club khác dùng

Tạo project Supabase mới, chạy lại `schema.sql`, và đổi hai giá trị trong `lib/supabase.js` (hoặc đặt biến môi trường `NEXT_PUBLIC_SUPABASE_URL` và `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` trên Vercel). Tên club, department, event, slot, vị trí và tên role admin đều chỉnh trong trang admin, không cần sửa code.
