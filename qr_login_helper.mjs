#!/usr/bin/env node
/**
 * qr_login_helper.mjs — đăng nhập Zalo bằng QR mà KHÔNG cần mở terminal.
 *
 * Vòng đời:
 *   1. Sinh mã QR, ghi ra file PNG.
 *   2. In ra một dòng JSON chứa đường dẫn file QR (để gửi qua Telegram/Zalo cho người quét).
 *   3. Chờ quét. QR hết hạn thì tự sinh mã mới và ghi đè file cũ.
 *   4. Quét xong → lưu phiên vào file session.
 *
 * Dùng:
 *   node qr_login_helper.mjs --out ./secrets/session.json --qr ./tmp/zalo-qr.png
 *
 * Tuỳ chọn:
 *   --timeout-min <n>   tổng thời gian chờ, mặc định 15 phút
 *   --max-refresh <n>   số lần tự sinh lại QR, mặc định 12
 *   --proxy <url>       proxy nếu mạng bắt buộc
 *   --also-plugin-state cũng ghi file credentials.json cho plugin OpenClaw,
 *                       để `openclaw doctor --fix` nạp luôn phiên này vào plugin.
 *                       Dùng khi muốn một lần quét phục vụ cả đọc lẫn gửi.
 *   --state-dir <path>  thư mục state của OpenClaw, mặc định ~/.openclaw
 *
 * Nguyên tắc: file QR là bí mật tạm thời. Ai quét được là đăng nhập được.
 * Gửi riêng cho đúng người, không gửi vào nhóm, xoá file sau khi quét xong.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Zalo } from 'zca-js';

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const outPath = path.resolve(arg('out', './secrets/session.json'));
const qrPath = path.resolve(arg('qr', './tmp/zalo-qr.png'));
const proxy = arg('proxy', '');
const timeoutMin = Number(arg('timeout-min', '15'));
const maxRefresh = Number(arg('max-refresh', '12'));
const alsoPluginState = process.argv.includes('--also-plugin-state');
const stateDir = path.resolve(arg('state-dir', path.join(process.env.HOME || '', '.openclaw')));

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.mkdirSync(path.dirname(qrPath), { recursive: true });

const options = { selfListen: true, logging: false };
if (proxy) options.proxy = proxy;

const log = (event, extra = {}) => {
  console.log(JSON.stringify({ event, at: new Date().toISOString(), ...extra }));
};

const zalo = new Zalo(options);
let loginInfo = null;
let refreshCount = 0;
let qrSeq = 0;
let currentAbort = null;

const deadline = Date.now() + timeoutMin * 60_000;

// Khi chờ quét, không được treo vô hạn: cứ 5 giây kiểm một lần.
const watchdog = setInterval(() => {
  if (loginInfo) return;
  if (Date.now() > deadline) {
    log('timeout', { timeoutMin, refreshCount });
    clearInterval(watchdog);
    try { currentAbort?.(); } catch {}
    process.exit(2);
  }
}, 5000);

try {
  await zalo.loginQR({ qrPath }, (ev) => {
    switch (ev.type) {
      case 0: {
        // Mã QR mới. Ghi đè file cũ để người gửi luôn lấy bản mới nhất.
        const image = ev.data?.image || '';
        const b64 = image.includes(',') ? image.split(',').pop() : image;
        fs.writeFileSync(qrPath, Buffer.from(b64, 'base64'), { mode: 0o600 });
        qrSeq += 1;
        log('qr_ready', {
          qrPath,
          seq: qrSeq,
          bytes: Buffer.from(b64, 'base64').length,
          hint: 'Gửi file này cho đúng người, bảo họ quét trong 60 giây.',
        });
        break;
      }
      case 1: {
        // Hết hạn. Tự sinh mã mới, không cần ai bấm gì.
        refreshCount += 1;
        log('qr_expired', { refreshCount, maxRefresh });
        if (refreshCount >= maxRefresh) {
          log('give_up', { reason: 'quá số lần làm mới QR' });
          clearInterval(watchdog);
          ev.actions?.abort?.();
          process.exit(3);
        }
        try { ev.actions?.retry?.(); } catch (e) { log('retry_failed', { error: String(e?.message || e) }); }
        break;
      }
      case 2: {
        log('qr_scanned', { user: ev.data?.display_name || null });
        break;
      }
      case 3: {
        log('qr_declined', { reason: 'người dùng từ chối trên điện thoại' });
        clearInterval(watchdog);
        ev.actions?.abort?.();
        process.exit(4);
        break;
      }
      case 4: {
        loginInfo = {
          cookie: ev.data?.cookie || [],
          imei: ev.data?.imei || '',
          userAgent: ev.data?.userAgent || '',
          ...(proxy ? { proxy } : {}),
          savedAt: new Date().toISOString(),
        };
        log('login_info_captured', { cookies: loginInfo.cookie.length });
        break;
      }
      default:
        log('unknown_event', { type: ev.type });
    }
  });
} catch (e) {
  log('login_error', { error: String(e?.message || e) });
  clearInterval(watchdog);
  process.exit(5);
}

clearInterval(watchdog);

if (!loginInfo || (!loginInfo.cookie?.length && !loginInfo.imei)) {
  log('no_credentials', { reason: 'login kết thúc nhưng không bắt được cookie/imei' });
  process.exit(6);
}

fs.writeFileSync(outPath, JSON.stringify(loginInfo, null, 2), { mode: 0o600 });
log('session_saved', { outPath, mode: '0600' });

// Tuỳ chọn: ghi thêm đúng định dạng cũ mà `openclaw doctor --fix` đọc được,
// để plugin `zalouser` dùng lại phiên này thay vì bắt người dùng quét QR lần hai.
if (alsoPluginState) {
  const legacyDir = path.join(stateDir, 'credentials', 'zalouser');
  const legacyPath = path.join(legacyDir, 'credentials.json');
  fs.mkdirSync(legacyDir, { recursive: true });
  const legacy = {
    profile: 'default',
    imei: loginInfo.imei,
    cookie: loginInfo.cookie,
    userAgent: loginInfo.userAgent,
    createdAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
  };
  fs.writeFileSync(legacyPath, JSON.stringify(legacy, null, 2), { mode: 0o600 });
  log('plugin_state_candidate_written', {
    legacyPath,
    next: 'chạy: openclaw doctor --fix',
  });
}

// Xoá ảnh QR sau khi dùng xong: nó không còn giá trị và không nên tồn tại lâu.
try {
  fs.unlinkSync(qrPath);
  log('qr_removed', { qrPath });
} catch {}

process.exit(0);
