// Service Worker VENKO — cache do app (funciona offline) SEM prender o vendedor numa versão velha.
//
// A cada publicação, troque o número da versão abaixo — é o MESMO número do
// index.html (VERSAO_APP e as tags ?v=) e do version.json. Use "localizar e
// substituir" nos 4 arquivos (ex.: 20261216-2 → 20261213-1). Trocar o número
// faz o aparelho descartar o cache antigo.
const VERSAO = '20261227-3';
const CACHE_NAME = 'venko-cache-' + VERSAO;

// Quanto tempo esperar a internet antes de abrir a cópia guardada (sinal ruim em campo).
// A busca continua em segundo plano e deixa a versão nova guardada para a próxima abertura.
const ESPERA_REDE_MS = 3500;

const ARQUIVOS_CACHE = [
  './login.html',
  './index.html',
  './css/styles.css',
  './js/draft.js',
  './js/app.js',
  './js/init.js',
  './js/simulador.js',
  './treinamento.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './logo-venko.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      // cache:'reload' ignora o cache HTTP do navegador: baixa de verdade do servidor.
      cache.addAll(ARQUIVOS_CACHE.map(u => new Request(u, { cache: 'reload' })))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(nomes =>
      Promise.all(nomes.filter(n => n !== CACHE_NAME).map(n => caches.delete(n)))
    )
  );
  self.clients.claim();
});

// URLs versionadas de terceiros (o conteúdo nunca muda) — cache-first.
function ehRecursoVersionado(url) {
  return url.hostname === 'cdnjs.cloudflare.com'
      || url.hostname === 'fonts.googleapis.com'
      || url.hostname === 'fonts.gstatic.com';
}

// Apps Script (login, fichas, bootstrap...): NUNCA passa pelo Service Worker.
// O /exec responde com redirect para uma URL de uso único; se o SW também
// buscasse, o token seria consumido em duplicidade e o login travaria.
function ehAppsScript(url) {
  return url.hostname === 'script.google.com'
      || url.hostname === 'script.googleusercontent.com';
}

// Imagens/ícones/fontes do próprio app: quase nunca mudam — cache-first com atualização em segundo plano.
function ehArquivoEstatico(url) {
  return /\.(png|jpe?g|gif|svg|ico|webp|woff2?)$/i.test(url.pathname);
}

// Procura no cache; se não achar, tenta ignorando o "?v=..." (útil offline logo após atualizar).
async function buscarNoCache(req) {
  return (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true }));
}

// REDE PRIMEIRO (index.html, login.html, JS, CSS...): sempre tenta a versão mais nova;
// só usa a cópia guardada se estiver offline ou se a internet demorar demais.
// cache:'no-cache' = pergunta ao servidor se mudou (resposta 304 é bem leve) em vez de
// confiar nos 10 min de cache HTTP do GitHub Pages.
function redePrimeiro(req) {
  return new Promise(resolve => {
    let respondido = false;
    const responder = r => { if (!respondido) { respondido = true; resolve(r); } };

    const timer = setTimeout(() => {
      buscarNoCache(req).then(c => { if (c) responder(c); });   // sem cópia: continua esperando a rede
    }, ESPERA_REDE_MS);

    fetch(req, { cache: 'no-cache' }).then(resp => {
      clearTimeout(timer);
      if (resp && resp.ok) {
        const copia = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, copia));
      }
      responder(resp);
    }).catch(() => {
      clearTimeout(timer);
      buscarNoCache(req).then(c => responder(c || Response.error()));
    });
  });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return; // nunca intercepta POST (envio de ficha etc.)

  const url = new URL(req.url);

  // ── Apps Script: NUNCA interceptar ──
  if (ehAppsScript(url)) return;

  // ── version.json (aviso de nova versão): direto na rede, sem cache e sem guardar ──
  if (url.origin === self.location.origin && /\/version\.json$/.test(url.pathname)) return;

  // ── Mesma origem ──
  if (url.origin === self.location.origin) {
    if (ehArquivoEstatico(url)) {
      // imagens/ícones: cache-first + atualização em segundo plano
      event.respondWith(
        caches.match(req).then(cached => {
          const buscaNaRede = fetch(req).then(resp => {
            if (resp && resp.ok) {
              const copia = resp.clone();
              caches.open(CACHE_NAME).then(cache => cache.put(req, copia));
            }
            return resp;
          }).catch(() => cached);
          return cached || buscaNaRede;
        })
      );
    } else {
      // páginas, JS, CSS, manifest: rede primeiro
      event.respondWith(redePrimeiro(req));
    }
    return;
  }

  // ── Libs/fontes versionadas de terceiros: cache-first ──
  if (ehRecursoVersionado(url)) {
    event.respondWith(
      caches.match(req).then(cached => cached || fetch(req).then(resp => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copia));
        }
        return resp;
      }))
    );
    return;
  }

  // ── ViaCEP e qualquer outra coisa: rede primeiro, cache só como fallback offline ──
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then(resp => {
        const copia = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, copia));
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
