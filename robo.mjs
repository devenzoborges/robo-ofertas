// Robô de ofertas: Shopee -> Groq -> Telegram. Roda no GitHub Actions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { abrirSessao, salvarSessao, conectar } from './wa.mjs';

const { SHOPEE_APP_ID, SHOPEE_SECRET, GROQ_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
for (const [k, v] of Object.entries({ SHOPEE_APP_ID, SHOPEE_SECRET, GROQ_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID }))
  if (!v) throw new Error('Falta o segredo ' + k);

// Ajuste aqui:
const BUSCAS_POR_RODADA = 10;
const MIN_DESCONTO = 15, MIN_NOTA = 4.5, MIN_VENDAS = 30;
const MAX_POSTS = 1, DIAS_SEM_REPETIR = 15;
const WHATSAPP_A_CADA = 3; // manda no WhatsApp 1 a cada 3 rodadas (45 min), para reduzir risco de bloqueio

const palavras = [
  'fone bluetooth','fone de ouvido','smartwatch','relogio inteligente','carregador','carregador turbo','cabo usb','cabo tipo c','caixa de som','mouse','mouse gamer','teclado','teclado mecanico','power bank','headset','controle','controle ps4','monitor','ssd','pendrive','cartao de memoria','webcam','camera de seguranca','lampada smart','tomada smart','alexa','suporte celular','capinha','capinha iphone','capinha samsung','pelicula','ring light','tripe','microfone','hub usb','roteador','adaptador','notebook acessorio','mousepad','cadeira gamer','luminaria led','fita led','organizador','organizador de gaveta','air fryer','panela','frigideira','jogo de panelas','garrafa termica','copo termico','utensilios cozinha','faca','pote hermetico','liquidificador','mixer','cafeteira','sanduicheira','chaleira eletrica','processador de alimentos','balanca cozinha','forma de bolo','escorredor','aspirador','aspirador robo','mop','vassoura','lixeira','ventilador','umidificador','aquecedor','decoracao','quadro decorativo','vaso','planta artificial','cortina','jogo de cama','lencol','travesseiro','edredom','toalha','tapete','espelho','cabide','sapateira','prateleira','tenis','tenis feminino','tenis masculino','chinelo','sandalia','bota','camiseta','camisa','blusa feminina','vestido','calca jeans','bermuda','short','legging','moletom','jaqueta','pijama','cueca','calcinha','sutia','meia','bone','mochila','bolsa','bolsa feminina','carteira','necessaire','mala de viagem','relogio','oculos de sol','colar','brinco','pulseira','anel','perfume','perfume feminino','perfume masculino','maquiagem','batom','base','paleta de sombra','pincel maquiagem','skincare','serum','hidratante','protetor solar','shampoo','condicionador','mascara capilar','escova secadora','chapinha','secador','barbeador','aparador','depilador','esmalte','unha postica','brinquedo','boneca','carrinho','lego','blocos de montar','quebra cabeca','pelucia','jogo de tabuleiro','massinha','pet','cachorro','gato','cama pet','coleira','brinquedo pet','comedouro','arranhador','ferramenta','furadeira','parafusadeira','kit chaves','trena','alicate','kit ferramentas','fitness','halter','tapete yoga','elastico exercicio','corda de pular','garrafa academia','bicicleta acessorio','bebe','roupa bebe','mamadeira','chupeta','fralda','carrinho de bebe','papelaria','caderno','caneta','marca texto','agenda','estojo','jogo','videogame','carro acessorio','suporte veicular','aspirador carro','capa de banco','camping','lanterna','barraca','guarda chuva','festa','bexiga','natal','enfeite de natal','pisca pisca','presente'
];

const sorteia = a => a[Math.floor(Math.random() * a.length)];
const MEMORIA = 'postados.json';
const posted = fs.existsSync(MEMORIA) ? JSON.parse(fs.readFileSync(MEMORIA, 'utf8')) : {};
const agora = Date.now();

const espera = ms => new Promise(r => setTimeout(r, ms));

async function buscar(keyword, page = 1 + Math.floor(Math.random() * (keyword ? 5 : 20))) {
  const sortType = sorteia([2, 1, 5]);
  const kw = keyword ? `keyword: ${JSON.stringify(keyword)}, ` : '';
  const query = `{ productOfferV2(${kw}sortType: ${sortType}, page: ${page}, limit: 50) { nodes { itemId productName priceMin priceDiscountRate ratingStar sales imageUrl offerLink productLink } } }`;
  const body = JSON.stringify({ query });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHash('sha256').update(SHOPEE_APP_ID + ts + body + SHOPEE_SECRET).digest('hex');
  const r = await fetch('https://open-api.affiliate.shopee.com.br/graphql', {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', Authorization: `SHA256 Credential=${SHOPEE_APP_ID}, Timestamp=${ts}, Signature=${sig}` },
  });
  const j = await r.json();
  if (j.errors) {
    // a Shopee as vezes devolve "System Error" (10000): espera e tenta de novo na pagina 1
    if (page !== 1) { await espera(2000); return buscar(keyword, 1); }
    console.log('Shopee falhou em "' + (keyword || 'geral') + '":', j.errors[0]?.message);
    return [];
  }
  return j?.data?.productOfferV2?.nodes || [];
}

export function escolher(nodes, posted, agora) {
  const vistos = new Set();
  const novos = nodes
    .filter(p => !vistos.has(p.itemId) && vistos.add(p.itemId))
    .map(p => ({ ...p, id: String(p.itemId), preco: parseFloat(p.priceMin), desc: Number(p.priceDiscountRate || 0), nota: parseFloat(p.ratingStar || 0) }))
    .filter(p => p.imageUrl && p.preco > 0)
    .filter(p => !(posted[p.id] && agora - posted[p.id] < DIAS_SEM_REPETIR * 86400000));
  let boas = novos.filter(p => p.desc >= MIN_DESCONTO && p.nota >= MIN_NOTA && (p.sales || 0) >= MIN_VENDAS);
  if (!boas.length) boas = novos.filter(p => p.desc >= 10 && p.nota >= 4.3);
  boas.sort((a, b) => b.desc - a.desc);
  return boas.slice(0, 10).sort(() => Math.random() - 0.5).slice(0, MAX_POSTS);
}

async function escrever(p) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + GROQ_API_KEY },
    body: JSON.stringify({ model: 'openai/gpt-oss-20b', temperature: 0.4, messages: [
      { role: 'system', content: 'Você escreve posts de ofertas para um canal brasileiro. Receba os dados de UM produto da Shopee. Escreva um post curto e atraente em português: 1 linha de título com 1 emoji, o preço atual, o desconto e a nota se houver, e 1 frase dizendo por que vale a pena. Use somente os dados recebidos, sem inventar nada (não invente cupom, frete ou prazo). Não inclua link. Responda só com o texto do post.' },
      { role: 'user', content: `Produto: ${p.productName}\nPreço atual: R$ ${p.preco.toFixed(2)}\nDesconto: ${p.desc}%\nNota: ${p.nota}\nVendidos: ${p.sales}` },
    ] }),
  });
  const j = await r.json();
  const txt = j?.choices?.[0]?.message?.content?.trim();
  // shortcut: sem Groq, usa um texto simples para nao perder a rodada
  return txt || `🔥 ${p.productName}\nR$ ${p.preco.toFixed(2)} | ${p.desc}% OFF | ⭐${p.nota}`;
}

async function telegram(metodo, dados) {
  const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${metodo}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados),
  });
  return r.json();
}

async function whatsapp(imagem, texto) {
  const { WA_KEY, WA_GRUPO } = process.env;
  if (!WA_KEY || !WA_GRUPO) return;
  posted._rodada = ((posted._rodada || 0) + 1) % WHATSAPP_A_CADA;
  if (posted._rodada !== 0) return;
  if (!abrirSessao()) return console.log('WhatsApp ainda nao pareado.');
  try {
    const sock = await conectar();
    await sock.sendMessage(WA_GRUPO, { image: { url: imagem }, caption: texto });
    console.log('WhatsApp: enviado.');
    await new Promise(r => setTimeout(r, 5000));
    sock.end(undefined);
  } catch (e) {
    console.log('WhatsApp falhou:', e.message); // nao derruba o Telegram
  } finally {
    salvarSessao();
  }
}

async function main() {
  const palavrasDaRodada = [null, ...Array.from({ length: BUSCAS_POR_RODADA - 1 }, () => sorteia(palavras))];
  const nodes = [];
  for (const kw of palavrasDaRodada) {
    nodes.push(...await buscar(kw).catch(e => (console.log('erro busca', e.message), [])));
    await espera(1500);
  }
  console.log('Produtos encontrados:', nodes.length);

  for (const p of escolher(nodes, posted, agora)) {
    const texto = (await escrever(p)) + '\n\n🛒 ' + (p.offerLink || p.productLink);
    let r = await telegram('sendPhoto', { chat_id: TELEGRAM_CHAT_ID, photo: p.imageUrl, caption: texto.slice(0, 1024) });
    if (!r.ok) r = await telegram('sendMessage', { chat_id: TELEGRAM_CHAT_ID, text: texto });
    if (!r.ok) throw new Error('Telegram: ' + r.description);
    posted[p.id] = agora;
    console.log('Postado:', p.productName);
    await whatsapp(p.imageUrl, texto);
  }
  for (const k of Object.keys(posted)) if (k !== '_rodada' && agora - posted[k] > 60 * 86400000) delete posted[k];
  fs.writeFileSync(MEMORIA, JSON.stringify(posted));
}

if (process.argv[1]?.endsWith('robo.mjs')) { await main(); process.exit(0); }
