// WhatsApp: a sessao fica salva criptografada em wa-auth.enc (so abre com o segredo WA_KEY).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'wa-auth', ARQ = 'wa-auth.enc';
const chave = () => crypto.createHash('sha256').update(process.env.WA_KEY || '').digest();

export function abrirSessao() {
  if (!fs.existsSync(ARQ)) return false;
  const buf = fs.readFileSync(ARQ);
  const d = crypto.createDecipheriv('aes-256-gcm', chave(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  const files = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString());
  fs.mkdirSync(DIR, { recursive: true });
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(DIR, n), c);
  return true;
}

export function salvarSessao() {
  const files = {};
  for (const n of fs.readdirSync(DIR)) files[n] = fs.readFileSync(path.join(DIR, n), 'utf8');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(files)), c.final()]);
  fs.writeFileSync(ARQ, Buffer.concat([iv, c.getAuthTag(), data]));
}

async function tentar(numeroParaParear) {
  const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, Browsers, DisconnectReason } = await import('@whiskeysockets/baileys');
  const pino = (await import('pino')).default;
  const { state, saveCreds } = await useMultiFileAuthState(DIR);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version, auth: state, logger: pino({ level: 'silent' }), browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false, markOnlineOnConnect: false,
  });
  sock.ev.on('creds.update', saveCreds);
  let pediuCodigo = false;
  return new Promise((ok, erro) => {
    sock.ev.on('connection.update', async u => {
      if (numeroParaParear && !state.creds.registered && !pediuCodigo && (u.qr || u.connection === 'connecting')) {
        pediuCodigo = true;
        await new Promise(r => setTimeout(r, 2000));
        const code = await sock.requestPairingCode(numeroParaParear.replace(/\D/g, ''));
        console.log('\n==============================\nCODIGO DE PAREAMENTO: ' + code + '\n==============================\n');
      }
      if (u.connection === 'open') ok(sock);
      if (u.connection === 'close') {
        const status = u.lastDisconnect?.error?.output?.statusCode;
        erro(Object.assign(new Error('conexao fechou: ' + status), { status, deslogado: status === DisconnectReason.loggedOut }));
      }
    });
  });
}

// Conecta, tentando de novo quando o WhatsApp pede reinicio (normal logo depois de parear).
export async function conectar(numeroParaParear) {
  const limite = Date.now() + (numeroParaParear ? 9 * 60000 : 90000);
  for (let i = 0; Date.now() < limite; i++) {
    try { return await tentar(numeroParaParear); }
    catch (e) {
      if (e.deslogado) throw new Error('O WhatsApp desconectou este aparelho. Rode o "Parear WhatsApp" de novo.');
      console.log('Reconectando (' + e.message + ')');
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  throw new Error('WhatsApp nao conectou a tempo');
}
