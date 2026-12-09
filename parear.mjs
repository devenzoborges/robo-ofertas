// Roda uma vez, pelo workflow "Parear WhatsApp".
import fs from 'node:fs';
import { conectar, salvarSessao } from './wa.mjs';
if (!process.env.WA_KEY || !process.env.WA_NUMERO) throw new Error('Faltam os segredos WA_KEY e WA_NUMERO');
fs.rmSync('wa-auth', { recursive: true, force: true });
console.log('Abra o WhatsApp > Aparelhos conectados > Conectar aparelho > Conectar com numero de telefone, e digite o codigo abaixo.');
const sock = await conectar(process.env.WA_NUMERO);
console.log('Conectado! Salvando a sessao...');
await new Promise(r => setTimeout(r, 15000));
salvarSessao();
sock.end(undefined);
console.log('Pronto. Sessao salva.');
process.exit(0);
