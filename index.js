const express = require('express');
const cors = require('cors');
const pino = require('pino');
const QRCode = require('qrcode');
const path = require('path');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let sock;
let qrCodeData = null;
let connectionStatus = 'menghubungkan...';
let isBlasting = false;
let blastLog = [];

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    auth: state,
    browser: ['WA Blast Dashboard', 'Chrome', '1.0.0']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      qrCodeData = await QRCode.toDataURL(qr);
      connectionStatus = 'menunggu_scan';
    }

    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      connectionStatus = 'terputus';
      qrCodeData = null;

      if (shouldReconnect) {
        setTimeout(connectToWhatsApp, 5000);
      } else {
        console.log('Sesi keluar (logged out). Hapus folder auth_info_baileys untuk login ulang.');
      }
    } else if (connection === 'open') {
      connectionStatus = 'terhubung';
      qrCodeData = null;
      console.log('WhatsApp Berhasil Terhubung!');
    }
  });
}

// Endpoint untuk cek status koneksi & QR Code
app.get('/api/status', (req, res) => {
  res.json({
    status: connectionStatus,
    qr: qrCodeData,
    isBlasting,
    logs: blastLog.slice(-20)
  });
});

// Helper delay acak (dalam detik)
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Endpoint untuk memulai WA Blast
app.post('/api/blast', async (req, res) => {
  if (connectionStatus !== 'terhubung') {
    return res.status(400).json({ error: 'WhatsApp belum terhubung!' });
  }
  if (isBlasting) {
    return res.status(400).json({ error: 'Proses blast sedang berjalan!' });
  }

  const { targets, messageTemplate, minDelay, maxDelay } = req.body;
  // targets berupa array: [{ number: "62812345678", name: "Budi" }]
  if (!targets || !Array.isArray(targets) || targets.length === 0) {
    return res.status(400).json({ error: 'Daftar nomor kosong!' });
  }

  isBlasting = true;
  blastLog = [];
  res.json({ message: `Blast dimulai untuk ${targets.length} nomor.` });

  // Jalankan di background agar request HTTP tidak timeout
  for (let i = 0; i < targets.length; i++) {
    const item = targets[i];
    // Bersihkan karakter non-angka
    let cleanNumber = item.number.replace(/[^0-9]/g, '');
    if (cleanNumber.startsWith('0')) {
      cleanNumber = '62' + cleanNumber.slice(1);
    }
    const jid = `${cleanNumber}@s.whatsapp.net`;

    // Ganti variabel {nama}
    const personalizedMessage = messageTemplate.replace(/{nama}/gi, item.name || 'Kak');

    try {
      await sock.sendMessage(jid, { text: personalizedMessage });
      blastLog.push(`[SUKSES] ${cleanNumber} (${item.name || '-'})`);
    } catch (err) {
      blastLog.push(`[GAGAL] ${cleanNumber}: ${err.message}`);
    }

    // Jeda acak sebelum mengirim ke nomor berikutnya
    if (i < targets.length - 1) {
      const min = (parseInt(minDelay) || 15) * 1000;
      const max = (parseInt(maxDelay) || 35) * 1000;
      const randomWait = Math.floor(Math.random() * (max - min + 1)) + min;
      await delay(randomWait);
    }
  }

  isBlasting = false;
  blastLog.push('--- SEMUA PESAN SELESAI DIKIRIM ---');
});

// Endpoint Keep-Alive untuk Cron-Job (mencegah server tidur)
app.get('/ping', (req, res) => {
  res.send('pong');
});

app.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
  connectToWhatsApp();
});
