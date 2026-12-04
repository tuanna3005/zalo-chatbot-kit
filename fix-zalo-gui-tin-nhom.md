# Sửa lỗi: đăng nhập Zalo được nhưng không gửi được tin vào nhóm

Triệu chứng thường gặp:

- Bot báo "đã đăng nhập Zalo thành công", phiên lưu cục bộ.
- Bot báo "API lịch sử trả 484" khi định đọc tin nhóm.
- Bot báo "chưa có kênh gửi tin vào nhóm", hoặc chỉ dán tin cho người dùng tự gửi.

Ba triệu chứng trên là ba lỗi khác nhau. Đăng nhập thành công chỉ chứng minh cookie + imei + userAgent còn sống, không chứng minh tài khoản có quyền gửi vào nhóm và cũng không chứng minh phần gửi đã được nối.

---

## 0. Trả lời nhanh: có phải bản mới zca bỏ tính năng, phải cài bản cũ?

Không. Ba câu chốt:

1. **Không phải `zca-js` bỏ tính năng.** Zalo (phía máy chủ) đã xoá đường `/api/group/history`. Mọi phiên bản thư viện gọi vào đường đó đều nhận 484/404, kể cả bản cũ nhất.
2. **Phải nâng cấp, không phải hạ cấp.** Đường thay thế `getCloudMessage` chỉ có từ `zca-js@2.4.0`. Bản `2.1.2` không có hàm này. Cài bản cũ hơn thì càng không có.
3. **Gửi tin không hề bị ảnh hưởng bởi chuyện này.** Hàm gửi vẫn nguyên. Ai gửi được trước đây thì vẫn gửi được. Lỗi 484 chỉ chặn việc **đọc lịch sử cũ**, không chặn việc gửi.

Vì vậy, nếu bot báo "chưa có kênh gửi tin vào nhóm" thì nguyên nhân **không phải phiên bản thư viện**. Nó là cấu hình kênh chưa khai, xem mục 3.

Bảng quyết định:

| Tình huống | Việc phải làm |
|---|---|
| Chỉ cần bot trả lời tin mới trong nhóm | Bỏ hẳn phần đọc lịch sử. Không cần nâng cấp gì. |
| Cần tóm tắt/backfill tin cũ | `npm install zca-js@^2.4.0`, đổi sang `getCloudMessage` |
| Bot báo chưa có kênh gửi | Khai kênh + nhóm trong config (mục 3). Không liên quan phiên bản |
| Tin gửi được nhưng không có tên xanh | Sai `uid`/`len` của tag (mục 5) |

Một câu để nhớ: **lỗi 484 là lỗi đọc, không phải lỗi gửi.** Sửa nhầm chỗ này là mất thời gian vô ích.

---

## 1. Phân biệt hai đường

Zalo cá nhân có đúng hai đường gửi, không có đường thứ ba:

| Đường | Bản chất | Khi nào dùng |
|---|---|---|
| Tự viết listener (`zca-js` trực tiếp) | Tự login, tự bắt sự kiện, tự gọi `api.sendMessage` | Cần kiểm soát hàng đợi, RAG, cổng an toàn |
| Plugin kênh của OpenClaw (`zalouser`) | OpenClaw giữ kết nối, tự gửi câu trả lời của agent | Chỉ cần agent trả lời, không cần logic riêng |

Sai lầm hay gặp: chạy script login của đường 1, rồi tưởng OpenClaw/agent khác sẽ tự gửi được. Không. Script login chỉ lưu phiên; không có tiến trình nào gửi hộ.

---

## 2. Kiểm tra 5 phút: tài khoản có gửi được không

Làm bước này trước khi sửa bất cứ thứ gì. Nó tách "tài khoản bị chặn" khỏi "phần mềm chưa nối".

```bash
# 1) Lấy group ID thật, dạng số. Không đoán theo tên nhóm.
node -e "
import('zca-js').then(async ({Zalo})=>{
  const s=JSON.parse(require('fs').readFileSync('./secrets/session.json','utf8'));
  const api=await new Zalo({selfListen:false,logging:true}).login(s);
  const g=await api.getAllGroups();
  for(const [id,v] of Object.entries(g.gridVerMap||{})) console.log(id, v.name);
});
"
```

```bash
# 2) Gửi thử đúng một tin vào nhóm, có tag thật.
node scripts/send_message.mjs \
  --session ./secrets/session.json \
  --thread-id '<GROUP_ID_DANG_SO>' \
  --type group \
  --mention-uid '<UID_NGUOI_NHAN>' \
  --mention-name '<TEN_HIEN_THI>' \
  --message '@<TEN_HIEN_THI> Em chào anh/chị ạ.'
```

Kết quả đọc như sau:

- `{"ok":true,...}` và tin hiện trong nhóm: tài khoản gửi được. Lỗi nằm ở phần nối, đọc mục 3.
- `ZcaApiError: ... code 484`: sai đường đọc lịch sử, đọc mục 4.
- `Missing threadId` / `Invalid mentions`: sai định dạng ID hoặc tag, đọc mục 5.
- `Request failed with status code 404` ở lệnh lấy lịch sử: endpoint đã bị Zalo bỏ, đọc mục 4.
- Lỗi tunnel 407 / fetch failed khi login: proxy cũ, đọc mục 6.

---

## 3. Phần nối gửi tin chưa bật

Nếu bước 2 gửi được mà bot vẫn "chưa có kênh gửi", nguyên nhân là cấu hình kênh, không phải Zalo.

Với plugin OpenClaw `zalouser`, đủ bốn điều kiện mới gửi được vào nhóm:

1. Kênh bật.
2. Nhóm nằm trong allowlist.
3. Người gửi trong nhóm được phép kích hoạt.
4. Cổng mention đúng ý muốn.

```json5
{
  channels: {
    zalouser: {
      enabled: true,
      dmPolicy: "pairing",
      groupPolicy: "allowlist",
      groupAllowFrom: ["<UID_NGUOI_DUOC_PHEP>"],
      groups: {
        "<GROUP_ID_DANG_SO>": { enabled: true, requireMention: false }
      },
      historyLimit: 50
    }
  }
}
```

Giải thích từng dòng bằng lời thường:

- `groupPolicy: "allowlist"` nghĩa là chỉ những nhóm có tên trong danh sách mới được bot nói. Mặc định là chặt, nên nhóm không khai thì bot im.
- `groupAllowFrom` là danh sách người được phép kích hoạt bot trong nhóm. Để trống nghĩa là mở cho mọi người trong nhóm đó. Đây là chỗ dễ hiểu nhầm nhất: nó không thừa hưởng từ `allowFrom` của tin riêng.
- `requireMention: false` nghĩa là bot trả lời mọi tin trong nhóm, không cần ai gọi tên. Muốn bot chỉ trả lời khi được gọi tên thì để `true`.
- Khoá nhóm phải là **ID dạng số**. Tên nhóm chỉ khớp khi bật `dangerouslyAllowNameMatching: true`, và đó là chế độ phá kính: tên nhóm đổi là cấu hình trượt.

Kiểm sau khi sửa:

```bash
openclaw channels status --probe
openclaw directory groups list --channel zalouser --query "<ten nhom>"
```

Nếu `channels status` báo kênh chưa đăng nhập, làm lại login đúng kênh:

```bash
openclaw channels login --channel zalouser
```

Lưu ý: đăng nhập bằng script riêng không đăng nhập hộ plugin. Hai đường giữ phiên riêng.

---

## 4. Lỗi 484 / 404 khi đọc lịch sử nhóm

Đây không phải lỗi cấu hình. Zalo đã bỏ endpoint `/api/group/history`. Thư viện `zca-js` đánh dấu hàm `getGroupChatHistory` là **deprecated** trong mã nguồn chính thức và chuyển sang dịch vụ cloud message:

- Vấn đề gốc: `https://github.com/RFS-ADRENO/zca-js/issues/356` và `/issues/367`
- Hàm thay thế: `getCloudMessage` (dịch vụ `group_cloud_message`, endpoint `/api/cm/getrecentv2` và `/api/cm/getoldv2`)
- Bản `zca-js` có `getCloudMessage`: từ `2.4.0`. Bản `2.1.2` không có hàm này, chỉ có hằng dịch vụ trong context.

Cách sửa:

```bash
npm install zca-js@^2.4.0
```

```js
// Bỏ: await api.getGroupChatHistory(groupId, 50);  // 404/484
// Dùng:
let page = await api.getCloudMessage(groupId);
const msgs = [...page.groupMsgs];
while (page.hasMore) {
  const next = await api.getCloudMessage(groupId, page.lastMsgId, { isOld: page.isOld });
  if (!next.groupMsgs.length && (next.isFiltered || next.lastMsgId === page.lastMsgId)) break;
  msgs.push(...next.groupMsgs);
  page = next;
}
```

Ba chi tiết dễ sai:

- `hasMore` là số `1`/`0`, không phải boolean thật. So sánh kiểu truthy vẫn đúng, nhưng đừng so `=== true`.
- Phải truyền lại `page.isOld` cho trang kế, không thì phân trang nhảy sai vùng lưu trữ.
- Mã `-69` nghĩa là "hết tin để tải, dừng phân trang", không phải lỗi mạng. Gặp `-69` thì thoát vòng lặp, đừng retry.

Điều quan trọng nhất: **bot trả lời nhóm không cần đọc lịch sử cũ.** Tin đến qua sự kiện `message` là đủ. Nếu chỉ cần trả lời, hãy bỏ hẳn phần gọi lịch sử. Đọc lịch sử chỉ cần khi muốn tóm tắt tin cũ hoặc backfill.

---

## 5. Định dạng ID và tag

Ba giá trị khác nhau, không được lẫn:

| Giá trị | Lấy ở đâu | Dùng cho |
|---|---|---|
| Group ID | `getAllGroups().gridVerMap` hoặc `directory groups list` | `threadId` |
| User ID người nhận | `msg.data.uidFrom` của chính tin họ gửi | `uid` trong `mentions` |
| Tên hiển thị | `msg.data.dName` | `@Tên` trong nội dung |

Luật cứng về tag:

- Zalo cho tag ở bất kỳ đâu, miễn `pos` đúng. Nhưng nên để **đầu câu**: khách nhìn thấy ngay mình được gọi, và tránh lệch `pos` khi cắt chuỗi.
- `pos` là vị trí bắt đầu trong chuỗi, tính từ 0, tính bằng ký tự Unicode.
- `len` là độ dài `@Tên` tính bằng **ký tự Unicode**, không phải byte. Dùng `Array.from('@'+name).length`.
- `uid` phải là ID thật của người trong nhóm. Không bịa, không lấy ID của chính bot.
- Người không có trong nhóm thì nêu tên suông, không tag chết.

Một dấu hiệu sai: gửi thành công mà Zalo không hiện tên xanh. Nghĩa là `uid` không thuộc nhóm, hoặc `len` lệch vì tính byte.

---

## 6. Lỗi login: tunnel 407, fetch failed

Nguyên nhân không phải Zalo. Máy chạy bot đi ra ngoài qua một proxy, mật khẩu proxy bị đổi trong khi tiến trình sống lâu vẫn giữ bản cũ.

Cách sửa: xoá biến proxy **trước khi** node chạy, ở wrapper bash, không phải trong file `.mjs`.

```bash
#!/usr/bin/env bash
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy ALL_PROXY all_proxy NODE_USE_ENV_PROXY
export NO_PROXY=127.0.0.1,localhost
exec node scripts/listener.mjs
```

Lý do phải làm ở wrapper: ES module nạp xong mới chạy tới dòng code đầu tiên, mà proxy đã được đọc lúc nạp. Sửa trong `.mjs` là quá muộn.

Và PM2 phải trỏ vào wrapper, không trỏ vào `.mjs`.

---

## 7. Thứ tự sửa, đúng 6 bước

1. Lấy group ID dạng số bằng `getAllGroups`. Không dùng tên nhóm làm khoá.
2. Cài `zca-js@^2.4.0`.
3. Bỏ mọi lời gọi `getGroupChatHistory`. Nếu cần lịch sử thì đổi sang `getCloudMessage`; nếu chỉ cần trả lời thì bỏ hẳn.
4. Gửi thử một tin vào nhóm bằng script, xem kết quả. Đây là mốc xác nhận tài khoản gửi được.
5. Bật kênh và khai nhóm: `enabled`, `groupPolicy`, `groupAllowFrom`, `groups.<id>.enabled`, `requireMention`.
6. `openclaw channels status --probe`, rồi gửi thử từ chính bot.

Chỉ báo "đã sửa" khi bước 4 gửi được thật và bước 6 có tin thật trong nhóm. Kiểm cú pháp, restart, đọc log mới — thiếu một bước là chưa sửa.

---

## 8. Bảng chẩn đoán nhanh

| Thấy gì | Nghĩa là | Sửa ở đâu |
|---|---|---|
| "Đã đăng nhập thành công" rồi im | phiên sống, phần gửi chưa nối | mục 3 |
| "API lịch sử trả 484" | đường đọc lịch sử bị bỏ | mục 4 |
| "chưa có kênh gửi tin vào nhóm" | kênh hoặc allowlist chưa khai | mục 3 |
| 404 ở `/api/group/history` | endpoint đã bị Zalo bỏ | mục 4 |
| Gửi được nhưng không có tên xanh | `uid` hoặc `len` sai | mục 5 |
| Login fail, `407`, `fetch failed` | proxy cũ | mục 6 |
| Bot im trong nhóm dù đã cấu hình | `requireMention: true` mà không ai gọi tên | mục 3 |
| Bot trả lời tin riêng, không trả lời nhóm | nhóm không nằm trong `groups` | mục 3 |

---

## 9. Ba điều tuyệt đối không làm

1. Không dùng tên nhóm làm khoá cấu hình. Tên đổi là hỏng im lặng.
2. Không gọi `getGroupChatHistory` trên bản `zca-js` mới. Hàm còn đó nhưng đường đã chết.
3. Không báo "đã sửa" khi chưa gửi được một tin thật vào nhóm.

---

## 10. Checklist áp cho mọi học viên, không phân biệt ca

Chạy đúng thứ tự này. Mỗi bước có kết quả rõ ràng, không đoán.

**Bước 1 — Phiên còn sống không**

```bash
node -e "
import('zca-js').then(async ({Zalo})=>{
  const s=JSON.parse(require('fs').readFileSync('./secrets/session.json','utf8'));
  const api=await new Zalo({selfListen:false}).login(s);
  console.log('ownId', await api.getOwnId());
});
"
```

Ra số ID là phiên sống. Lỗi 407/fetch failed là proxy, sang mục 6.

**Bước 2 — Nhóm có tồn tại và bot có trong nhóm không**

```bash
node -e "
import('zca-js').then(async ({Zalo})=>{
  const s=JSON.parse(require('fs').readFileSync('./secrets/session.json','utf8'));
  const api=await new Zalo({selfListen:false}).login(s);
  const g=await api.getAllGroups();
  for(const [id,v] of Object.entries(g.gridVerMap||{})) console.log(id,'|',v.name);
});
"
```

Không thấy nhóm cần dùng = bot chưa được thêm vào nhóm, hoặc đang đăng nhập nhầm tài khoản. Sửa ở Zalo, không sửa ở code.

**Bước 3 — Gửi thật một tin**

Dùng `scripts/send_message.mjs` với group ID dạng số, có `--mention-uid` và `--mention-name`. Ra `{"ok":true}` và tin hiện trong nhóm là tài khoản gửi được. Không gửi được thì là quyền tài khoản hoặc ID sai, không phải config.

**Bước 4 — Phiên bản thư viện**

```bash
node -e "console.log(require('./node_modules/zca-js/package.json').version)"
```

`2.4.0` trở lên: dùng `getCloudMessage` nếu cần lịch sử. Dưới `2.4.0`: chỉ dùng sự kiện `message`, không gọi lịch sử.

**Bước 5 — Cấu hình kênh**

Kiểm 4 khoá: `enabled`, `groupPolicy`, `groups.<id>.enabled`, `requireMention`. Thiếu một khoá là bot im.

```bash
openclaw channels status --probe
```

**Bước 6 — Gửi thử từ bot**

Nhắn một tin trong nhóm đúng điều kiện kích hoạt (gọi tên nếu `requireMention: true`). Có tin trả lời mới là xong.

Ba mốc không được bỏ qua: bước 3 gửi được, bước 5 probe xanh, bước 6 có tin thật. Thiếu một mốc thì chưa sửa xong, đừng báo khách là đã xong.

---

## 11. Ca đặc biệt: đã đọc được tin nhóm nhưng vẫn không gửi được

Đây là ca hay gặp nhất sau khi làm xong mục 4, và nó làm người sửa tưởng mình sai tiếp.

Triệu chứng: bot tóm tắt được tin trong nhóm rất đúng, có tên người, có giờ, nhưng vẫn báo "chưa gửi được", "chưa có kênh gửi", hoặc đưa tin cho người dùng tự dán.

Nguyên nhân: **đọc và gửi dùng hai kho đăng nhập khác nhau.**

| Việc | Đăng nhập bằng | Kho lưu |
|---|---|---|
| Script `login_qr.mjs` (đọc tin, gửi tay) | QR của script | `secrets/zalo-personal-session.json` |
| Plugin kênh `zalouser` (OpenClaw tự gửi) | `openclaw channels login` | Kho state của plugin, khoá `credentials` |

Quét QR cho script **không** đăng nhập hộ plugin. Và ngược lại. Đây không phải lỗi, đây là thiết kế: hai thứ chạy trong hai tiến trình khác nhau, không chia sẻ cookie.

Nên nếu bot đọc được tin mà không gửi được, thì việc còn thiếu **không phải** sửa code, không phải nâng thư viện, mà là đăng nhập cho đúng đường gửi.

### 11.1 Đăng nhập cho plugin, đúng cách

Lệnh này **phải chạy trên terminal thật của máy Gateway**, không chạy qua agent/tool, không chạy qua chat:

```bash
openclaw plugins install @openclaw/zalouser   # nếu chưa cài
openclaw channels login --channel zalouser    # quét QR bằng app Zalo của tài khoản đó
```

Lý do phải terminal thật: đây là luồng quét QR có tương tác, cần hiện mã và chờ người quét. Chạy qua công cụ tự động sẽ bị từ chối đúng như thiết kế.

Sau khi quét:

```bash
openclaw channels status --probe
```

Phải thấy kênh `zalouser` đã đăng nhập. Nếu chưa, kiểm lại đã bật `channels.zalouser.enabled: true` chưa và Gateway đã nạp lại cấu hình chưa.

### 11.2 Hai điều plugin không làm được, phải biết trước

Đọc mã nguồn plugin `@openclaw/zalouser` bản `2026.12.2`:

1. **Plugin không gửi tag thật.** Hàm gửi của plugin chỉ đọc `mentions` ở tin đến, không truyền `mentions` khi gửi đi. Nghĩa là câu trả lời sẽ không có tên xanh. Nếu khách cần tag thật thì phải dùng listener tự viết, không dùng plugin.
2. **Plugin không có API đọc lịch sử.** Nó đóng gói `zca-js` bản `2.2.0`, không có `getCloudMessage`. Nó bù bằng cách tự lưu tin nhóm bị bỏ qua vào hàng đợi nội bộ, giới hạn `historyLimit` (mặc định 50). Nghĩa là không đọc được lịch sử cũ trước khi bật bot.

Hệ quả thực tế: nếu một bot vừa đọc lịch sử bằng script (có `getCloudMessage`) vừa gửi bằng plugin, thì đó là hai hệ ghép lại. Chạy được, nhưng phải hiểu rõ: đọc bằng kho A, gửi bằng kho B, và tag sẽ không có.

### 11.3 Chọn một trong hai, đừng ghép nửa vời

| Cần gì | Chọn |
|---|---|
| Chỉ trả lời tin mới, không cần tag, không cần lịch sử | Plugin `zalouser`. Cấu hình là xong, không viết code. |
| Cần tag thật, cần hàng đợi riêng, cần RAG/cổng an toàn riêng | Listener tự viết. Không cần plugin. |
| Cần cả hai | Chạy listener tự viết làm đường gửi duy nhất, plugin tắt hẳn. Đừng để hai tiến trình cùng gửi một tài khoản. |

Điều tối kỵ: hai tiến trình cùng đăng nhập một tài khoản Zalo và cùng gửi. Zalo chỉ cho một listener web hoạt động tại một thời điểm; cái mở sau sẽ đá cái trước, gây "đang chạy mà không nhận tin".

### 11.4 Câu trả lời mẫu gửi học viên

> Anh/chị đang đọc được tin nghĩa là phiên của script còn sống. Nhưng phần gửi của OpenClaw dùng một phiên riêng, chưa đăng nhập.
>
> Anh/chị mở terminal trên máy chạy Gateway (không qua chat), chạy:
>
> `openclaw channels login --channel zalouser`
>
> Quét mã QR bằng app Zalo của đúng tài khoản đó. Xong chạy `openclaw channels status --probe` để kiểm.
>
> Sau đó nhắn thử một tin trong nhóm. Nếu vẫn không gửi, gửi em kết quả của lệnh probe.
>
> Lưu ý: phiên quét cho script không dùng chung được cho phần gửi này. Phải quét riêng.

---

## 12. Cách gọn hơn: gửi QR qua chat để người dùng quét lại

Có. Và đây là cách nên dùng khi hỗ trợ từ xa, vì nó bỏ được yêu cầu "mở terminal trên máy chủ".

Điều kiện duy nhất: **phải có một kênh chat riêng đã hoạt động** (Telegram, Zalo OA, web chat) để gửi ảnh QR cho đúng người. Kênh Zalo cá nhân đang hỏng chính là kênh không dùng được để gửi QR cho chính nó.

### 12.1 Vì sao cách này hiệu quả

Ba việc khó của cách cũ:

1. Người dùng phải SSH hoặc mở terminal trên máy chủ.
2. Phiên bản `openclaw channels login --channel zalouser` là lệnh tương tác, công cụ tự động bị chặn theo thiết kế.
3. QR hết hạn sau khoảng 60 giây, dán qua chat rất dễ trễ.

Cách mới xử lý cả ba: bot tự sinh mã, tự đẩy ảnh qua chat, tự làm mới khi hết hạn. Người dùng chỉ cần mở app Zalo và quét.

### 12.2 Script có sẵn

Đã đặt tại `scripts/qr_login_helper.mjs`. Không cần cài thêm gì, dùng `zca-js` đã có.

Chạy:

```bash
node scripts/qr_login_helper.mjs \
  --out ./secrets/session.json \
  --qr ./tmp/zalo-qr.png \
  --also-plugin-state \
  --timeout-min 15
```

Script in ra JSON theo dòng, mỗi dòng một sự kiện:

| Sự kiện | Nghĩa | Việc phải làm |
|---|---|---|
| `qr_ready` | ảnh QR mới đã ghi ra `qrPath` | Gửi ảnh đó cho người dùng, kèm hạn 60 giây |
| `qr_expired` | mã cũ hết hạn, script tự sinh mã mới | Gửi lại ảnh mới, không cần chạy lại lệnh |
| `qr_scanned` | người dùng đã quét | Chờ máy chủ Zalo trả phiên |
| `login_info_captured` | đã lấy được cookie + imei | Không làm gì |
| `session_saved` | đã lưu phiên | Xong phần đọc |
| `plugin_state_candidate_written` | đã ghi file chờ cho plugin | Chạy `openclaw doctor --fix` |
| `qr_declined` | người dùng bấm từ chối | Hỏi lại, chạy lại lệnh |
| `timeout` | quá 15 phút chưa quét | Chạy lại |

Hai tham số đáng chú ý:

- `--max-refresh 12`: tự làm mới QR tối đa 12 lần, tương đương khoảng 12 phút quét liên tục. Hết thì dừng, không treo tiến trình.
- `--also-plugin-state`: ghi thêm một file đúng định dạng cũ mà `openclaw doctor --fix` đọc được, để **một lần quét phục vụ cả phần đọc lẫn phần gửi**. Đây là chỗ tiết kiệm nhiều thời gian nhất.

### 12.3 Một lần quét, dùng cho cả hai đường

Đây là điểm quan trọng. Không có `--also-plugin-state` thì phải quét hai lần: một cho script, một cho plugin. Có nó thì:

```bash
# 1. Quét một lần, ghi cả hai chỗ
node scripts/qr_login_helper.mjs --out ./secrets/session.json --qr ./tmp/zalo-qr.png --also-plugin-state

# 2. Nạp phiên vào plugin
openclaw doctor --fix

# 3. Kiểm
openclaw channels status --probe
```

Vì sao cần `openclaw doctor --fix`: plugin `zalouser` lưu phiên trong state có khoá, không đọc file JSON rời. Nhưng nó có sẵn một bước migration tên `zalouser-credentials-json-to-plugin-state`, chuyên đọc file `credentials.json` cũ và nạp vào state. Ghi file đúng định dạng rồi gọi doctor là dùng đúng đường chính thức, không phải hack.

Định dạng file đó, để kiểm nếu cần:

```json
{
  "profile": "default",
  "imei": "...",
  "cookie": [ { "name": "...", "value": "..." } ],
  "userAgent": "...",
  "createdAt": "2026-12-04T05:00:00.000Z",
  "lastUsedAt": "2026-12-04T05:00:00.000Z"
}
```

Bốn trường bắt buộc: `imei`, `cookie`, `userAgent`, `createdAt`. Thiếu `createdAt` là bị coi không hợp lệ và bị bỏ qua im lặng — đây là lỗi hay gặp khi tự viết file.

### 12.4 Cách bot đẩy ảnh QR qua chat

Bot không gửi được ảnh QR qua chính Zalo đang hỏng, nên phải đi đường khác. Hai cách, chọn theo hạ tầng:

**Cách A — bot chủ động gửi ảnh qua Telegram**

```js
// Giả lập: chạy tiến trình con, đọc từng dòng JSON, mỗi lần có qr_ready thì gửi ảnh.
const child = spawn('node', ['scripts/qr_login_helper.mjs',
  '--out', './secrets/session.json', '--qr', './tmp/zalo-qr.png', '--also-plugin-state']);

child.stdout.on('data', async (buf) => {
  for (const line of buf.toString().split('\n').filter(Boolean)) {
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event === 'qr_ready') {
      await sendTelegramPhoto(chatId, ev.qrPath,
        'Mã đăng nhập Zalo. Quét trong 60 giây bằng app Zalo của tài khoản cần dùng. Hết hạn em sẽ gửi mã mới.');
    }
    if (ev.event === 'qr_expired') {
      await sendTelegramText(chatId, 'Mã cũ hết hạn, em gửi mã mới.');
    }
    if (ev.event === 'session_saved') {
      await sendTelegramText(chatId, 'Đã đăng nhập xong. Em kiểm lại kênh gửi.');
    }
  }
});
```

**Cách B — người dùng tự tải ảnh qua một link tạm**

Chỉ dùng khi không có kênh chat thứ hai. Sinh một link có token ngẫu nhiên, hết hạn 10 phút, chỉ phục vụ đúng một file QR. Không đặt ảnh QR ở thư mục public.

Cách A an toàn hơn vì ảnh đi thẳng vào chat riêng, không để lại URL nào trên Internet.

### 12.5 Bảo mật: ảnh QR là mật khẩu dùng một lần

Phải nói rõ cho người vận hành, vì đây là chỗ dễ sai nhất:

- Ai quét được mã là **đăng nhập được** vào tài khoản đó. Không cần mật khẩu.
- Chỉ gửi trong **chat riêng với đúng người**. Tuyệt đối không gửi vào nhóm.
- Mã sống khoảng 60 giây. Gửi xong mà người dùng không quét kịp thì mã chết, không sao.
- Script tự **xoá file ảnh** sau khi đăng nhập xong. Đừng tắt phần đó.
- Không ghi ảnh QR vào log dạng base64. Chỉ ghi đường dẫn file.
- Không đăng ảnh QR lên đâu có lịch sử công khai.

Một điểm dễ bỏ sót: nếu máy chủ có nhiều người truy cập, file QR nằm trong `./tmp/` vẫn đọc được bởi người khác. Đặt `--qr` vào thư mục chỉ chủ tiến trình đọc được, hoặc chấp nhận rủi ro trong 60 giây.

### 12.6 Quy trình hỗ trợ từ xa, đúng thứ tự

1. Xác nhận người dùng có kênh chat thứ hai đang hoạt động (Telegram là phổ biến nhất).
2. Chạy `qr_login_helper.mjs` với `--also-plugin-state`.
3. Gửi ảnh QR vào chat riêng, kèm câu: quét trong 60 giây, hết hạn em gửi mã mới.
4. Chờ `session_saved`.
5. Chạy `openclaw doctor --fix`, rồi `openclaw channels status --probe`.
6. Khai nhóm trong config nếu chưa khai (mục 3).
7. Nhắn thử một tin trong nhóm bằng chính tài khoản đó.
8. Chỉ báo xong khi tin thật đã hiện trong nhóm.

### 12.7 Giới hạn phải nói trước với khách

Cách này giải quyết phần đăng nhập, không giải quyết hai giới hạn của plugin (mục 11.2):

- Không có tag thật trong câu trả lời.
- Không có API đọc lịch sử cũ.

Nếu khách cần một trong hai, phải chuyển sang listener tự viết, và khi đó QR của listener chính là thứ dùng để gửi — không cần plugin nữa. Khi đó bỏ `--also-plugin-state` để tránh hai đường cùng giữ một tài khoản.

### 12.8 Gắn vào bot của học viên để nó tự làm, không cần ai nhớ lệnh

Script có sẵn chưa đủ. Nếu không khai báo, agent của học viên sẽ không biết phải dùng nó, và lại quay về câu "anh chạy `openclaw channels login` trên terminal".

Thêm đúng đoạn này vào `AGENTS.md` (hoặc `SKILL.md`) của bot phía học viên:

```markdown
## Đăng nhập lại Zalo cá nhân

Khi người dùng nói bot chưa gửi được tin nhóm, hoặc yêu cầu đăng nhập lại Zalo:

1. Không hướng dẫn người dùng mở terminal. Không đưa lệnh `openclaw channels login`.
2. Chạy nền:
   node scripts/qr_login_helper.mjs --out ./secrets/session.json --qr ./tmp/zalo-qr.png --also-plugin-state --timeout-min 15
3. Đọc stdout theo từng dòng JSON. Mỗi dòng là một sự kiện:
   - qr_ready  → gửi ảnh ở trường qrPath vào CHAT RIÊNG của người yêu cầu, kèm câu:
                 "Mã đăng nhập Zalo. Quét trong 60 giây bằng app Zalo của tài khoản dùng cho bot.
                  Hết hạn em gửi mã mới."
   - qr_expired → báo "Mã cũ hết hạn, em gửi mã mới." rồi gửi ảnh mới khi có qr_ready.
   - qr_scanned → báo "Đã nhận mã, em chờ Zalo xác nhận."
   - session_saved → chạy `openclaw doctor --fix`, rồi `openclaw channels status --probe`.
   - qr_declined → hỏi lại người dùng, không tự chạy lại quá 1 lần.
   - timeout → báo hết hạn chờ, hỏi có muốn thử lại không.
4. Tuyệt đối không gửi ảnh QR vào nhóm. Chỉ chat riêng với người yêu cầu.
5. Chỉ báo đăng nhập xong khi thấy session_saved và probe báo kênh đã đăng nhập.
```

Bốn câu người dùng có thể nói, bot đều phải hiểu:

- "Bot chưa gửi được tin nhóm, đăng nhập lại Zalo giúp tôi"
- "Gửi mã QR Zalo vào đây cho tôi quét"
- "Quét lại Zalo giúp tôi"
- "Phiên Zalo hết hạn rồi"

### 12.9 Kiểm sau khi gắn

```bash
# Xem agent có nhận đúng chỉ dẫn không
grep -A3 "qr_login_helper" AGENTS.md SKILL.md 2>/dev/null

# Xem script có tồn tại và chạy được không
node --check scripts/qr_login_helper.mjs && echo OK
```

Rồi nhắn thử đúng một trong bốn câu ở trên. Phải thấy ảnh QR hiện trong chat riêng trong vòng vài giây. Không thấy ảnh thì chỉ dẫn chưa được nạp, hoặc bot chưa được restart để đọc lại `AGENTS.md`.

Ba mốc xác nhận xong việc:

1. Ảnh QR tới chat riêng, tự làm mới khi hết hạn.
2. Có dòng `session_saved`, `doctor --fix` chạy xong, probe xanh.
3. Có tin thật của bot trong nhóm.

Thiếu mốc 3 thì chưa xong, dù hai mốc đầu đã đạt.

## 13. Ca "bot từ chối gửi, bảo công cụ làm mất tiền tố group:"

Triệu chứng: bot đã gửi được một tin vào nhóm (có mã tin thật), rồi những lần sau tự từ chối với lý do "công cụ làm mất tiền tố `group:`, có thể gửi nhầm chat riêng". Người dùng nhắn 4 lần, bot từ chối 4 lần.

Nguyên nhân thật, đọc từ mã nguồn plugin `@openclaw/zalouser@2026.12.2`, hàm `normalizeZalouserTarget` và `parseZalouserOutboundTarget`:

```js
// rút gọn
function parseZalouserOutboundTarget(raw) {
  const n = normalizeZalouserTarget(raw);      // bỏ tiền tố zalouser:, zlu:
  if (n.startsWith("group:")) return { threadId: n.slice(6), isGroup: true };
  if (n.startsWith("user:"))  return { threadId: n.slice(5), isGroup: false };
  return { threadId: n, isGroup: false };       // ← đây là cái bẫy
}
```

Nói kiểu trẻ con: cái hộp thư có hai ngăn, ngăn "cả nhóm" và ngăn "một người". Muốn gửi vào ngăn nhóm thì phải dán nhãn `group:` lên phong bì. Không dán nhãn thì nhân viên bưu điện mặc định bỏ vào ngăn "một người". Không báo lỗi, không cảnh báo. Thư đi, nhưng vào sai ngăn.

Hệ quả:

- `--target "1234567890123456"` → gửi vào chat riêng của người có id đó, hoặc thất bại im lặng. Không phải nhóm.
- `--target "group:1234567890123456"` → đúng nhóm.
- Tên nhóm như `10Concept _TC. Phú Mỹ Hưng` → không resolve, trừ khi bật `dangerouslyAllowNameMatching: true`.

Nên lỗi "mất tiền tố" không phải công cụ làm mất. Là người gọi không truyền tiền tố, và công cụ im lặng chọn nhánh chat riêng.

### 13.1 Cách sửa, đúng 3 bước

Bước 1. Lấy group ID dạng số, không lấy tên:

```bash
openclaw directory groups list --channel zalouser --query "10Concept"
```

Bước 2. Gửi thử bằng đúng định dạng, chạy trên máy Gateway:

```bash
openclaw message send --channel zalouser --target "group:<GROUP_ID>" --message "test"
```

Thấy tin thật trong nhóm là đường gửi thông. Không thấy thì kiểm `enabled: true` và `groups["<GROUP_ID>"].enabled`.

Bước 3. Khai nhóm trong config, khoá phải là ID số:

```json5
{
  channels: {
    zalouser: {
      enabled: true,
      groupPolicy: "allowlist",
      groups: {
        "<GROUP_ID>": { enabled: true, requireMention: false }
      }
    }
  }
}
```

`requireMention: false` là khoá quan trọng. Mặc định là `true`: bot chỉ phản hồi khi có người @ nó. Muốn bot trả lời mọi tin trong nhóm thì phải tắt.

### 13.2 Về @tag: phải nói thật với khách

Plugin không gửi tag thật. Đã kiểm: toàn bộ package `@openclaw/zalouser@2026.12.2` có đúng 2 chỗ nhắc `mention`, cả hai đều là phía đọc tin vào. Phía gửi không có `mentionInfo`, nên không có tên xanh.

Ba lựa chọn, chọn một:

1. Bỏ yêu cầu @tag. Bot vẫn trả lời đúng người vì mỗi tin trong nhóm có `senderId`.
2. Dùng quote: trả lời bằng cách trích tin của người đó. Plugin đọc `quoted_bot` là implicit mention, và người nhận thấy rõ đang nói với ai.
3. Cần tag thật thì phải viết listener riêng gọi thẳng `zca-js` với `mentions` + `pos`/`len` Unicode. Khi đó bỏ `--also-plugin-state`.

Đừng để bot tự nhận "không tag được" rồi từ chối gửi luôn. Không tag được vẫn gửi được.

### 13.3 Câu để dán vào `AGENTS.md` của bot phía khách

```markdown
## Gửi tin vào nhóm Zalo

- Target luôn có dạng `group:<id số>`. Không bao giờ dùng id trần, không dùng tên nhóm.
- Id trần bị hiểu là chat riêng và gửi sai đích mà không báo lỗi.
- Không gửi được tag thật qua plugin. Không tag được thì vẫn gửi, không từ chối.
- Trước khi nói "không gửi được", chạy:
  openclaw message send --channel zalouser --target "group:<id>" --message "test"
  Rồi báo lại đúng kết quả, không suy đoán.
```

## 14. Ca bot gửi được thật nhưng vẫn từ chối vì "đích trả về thiếu group:"

Triệu chứng: tin đã vào đúng nhóm, có mã tin thật. Bot vẫn báo "công cụ gửi trong phiên này chỉ trả đích thiếu `group:`" và không chịu gửi tin mới. Lặp nhiều lần, mỗi lần một câu khác nhau nhưng cùng lý do.

Đây không phải lỗi gửi. Đây là bot đọc sai kết quả trả về.

Nói kiểu trẻ con: bưu điện gửi thư xong có đưa lại cho mình một tờ biên lai. Trên biên lai họ ghi mã số nhà, không ghi chữ "khu tập thể". Bot nhìn tờ biên lai, thấy thiếu chữ "khu tập thể", rồi kết luận thư chưa gửi. Nhưng thư đã tới nơi rồi.

Bằng chứng trong mã nguồn plugin `@openclaw/zalouser@2026.12.2`:

```js
// extensions/zalouser/src/session-route.ts
return buildChannelOutboundSessionRoute({
  cfg: params.cfg,
  channel: "zalouser",
  ...
  from: isGroup ? `zalouser:group:${peerId}` : `zalouser:${peerId}`,
  to: `zalouser:${peerId}`          // ← luôn bỏ group:, kể cả khi là nhóm
});
```

`to` là khoá phiên để tra lịch sử, không phải đích gửi. Nó được chuẩn hoá về `zalouser:<id>` cho cả nhóm và chat riêng. Nhìn `to` để đoán đích là sai.

Hai trường đáng tin để kiểm:

- `messageId`: mã tin Zalo trả về. Có mã là Zalo đã nhận.
- `conversationId` / `threadId` trong receipt: đúng id đích đã gửi.

Cách xác minh không cần tranh luận: mở nhóm, đối chiếu mã tin. Nếu mã trong nhóm khớp mã trả về thì đã gửi đúng. Nếu nhóm không có tin đó thì mới là gửi sai.

### 14.1 Câu để dán vào `AGENTS.md` của bot phía khách

```markdown
## Đọc kết quả gửi Zalo

- Trường `to` trong kết quả trả về là khoá phiên, dạng `zalouser:<id>`, luôn không có `group:`.
  Đó là bình thường. Không được kết luận "mất tiền tố group:" từ trường này.
- Chỉ hai thứ chứng minh gửi thành công: có `messageId`, và tin đó xuất hiện trong nhóm.
- Cách kiểm duy nhất được phép: đọc lại nhóm, so mã tin. Không suy đoán, không từ chối trước khi kiểm.
- Không được từ chối gửi vì lý do "có thể gửi nhầm" khi chưa thử. Cứ gửi, rồi kiểm bằng mã tin.
- `@tag` không gửi được qua plugin. Thiếu tag không phải lý do để không gửi.
```

### 14.2 Vòng lặp từ chối: dấu hiệu nhận biết

Ba câu này lặp lại là bot đang mắc bẫy trên, không phải hệ thống hỏng:

- "công cụ làm mất tiền tố `group:`"
- "công cụ gửi của phiên này chỉ trả đích thiếu `group:`"
- "tin đã xác minh không phải bằng chứng phiên này tự gửi được"

Cách cắt vòng lặp: bảo bot đọc mục 14 trong file này, rồi chạy đúng một lệnh kiểm:

```bash
openclaw message send --channel zalouser --target "group:<GROUP_ID>" --message "test"
```

Lệnh trả về `messageId`. Mở nhóm, thấy tin "test" là xong. Kể từ đó cấm dùng lại ba câu trên.
