const SHEETS_URL = "https://script.google.com/macros/s/AKfycbwRo3WixS8Lg_FycKV53snEqtEJInEcUlDJiHkq2cY_t6e1sAvO-rb8BPvO3mDocuqqyw/exec";

  // ══════════════════════════════════════════════════════════════
  // Janelas do próprio app (no lugar de confirm()/alert() do navegador).
  // vkConfirm(msg, {titulo, ok, cancelar, perigo}) -> Promise<boolean>
  // vkAlert(msg, {titulo, ok}) -> Promise<void>
  // ══════════════════════════════════════════════════════════════
  function vkDialogo(msg, o) {
    o = o || {};
    return new Promise(resolve => {
      const anterior = document.activeElement;
      const ov = document.createElement('div');
      ov.className = 'vkd-overlay';
      const box = document.createElement('div');
      box.className = 'vkd-box';
      box.setAttribute('role', o.confirmar ? 'alertdialog' : 'dialog');
      box.setAttribute('aria-modal', 'true');
      const h = document.createElement('h2');
      h.className = 'vkd-titulo';
      h.textContent = o.titulo || (o.confirmar ? 'Confirmar' : 'Aviso');
      const p = document.createElement('p');
      p.className = 'vkd-msg';
      p.textContent = msg;
      const bar = document.createElement('div');
      bar.className = 'vkd-acoes';
      let cancelar = null;
      if (o.confirmar) {
        cancelar = document.createElement('button');
        cancelar.type = 'button';
        cancelar.className = 'vkd-btn vkd-cancelar';
        cancelar.textContent = o.cancelar || 'Cancelar';
        bar.appendChild(cancelar);
      }
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'vkd-btn vkd-ok' + (o.perigo ? ' vkd-perigo' : '');
      ok.textContent = o.ok || (o.confirmar ? 'Confirmar' : 'OK');
      bar.appendChild(ok);
      box.append(h, p, bar);
      ov.appendChild(box);
      document.body.appendChild(ov);
      let fechado = false;
      function fechar(v) {
        if (fechado) return;
        fechado = true;
        document.removeEventListener('keydown', tecla, true);
        ov.remove();
        try { if (anterior && anterior.focus) anterior.focus(); } catch (e) {}
        resolve(v);
      }
      function tecla(e) {
        if (e.key === 'Escape') { e.preventDefault(); fechar(o.confirmar ? false : undefined); }
        else if (e.key === 'Tab') {
          const fs = box.querySelectorAll('button');
          const a = fs[0], z = fs[fs.length - 1];
          if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
          else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
        }
      }
      document.addEventListener('keydown', tecla, true);
      ok.onclick = () => fechar(o.confirmar ? true : undefined);
      if (cancelar) cancelar.onclick = () => fechar(false);
      ov.addEventListener('click', e => { if (e.target === ov) fechar(o.confirmar ? false : undefined); });
      (o.perigo && cancelar ? cancelar : ok).focus();
    });
  }
  function vkConfirm(msg, o) { return vkDialogo(msg, Object.assign({}, o, { confirmar: true })); }
  function vkAlert(msg, o) { return vkDialogo(msg, o); }
  window.vkConfirm = vkConfirm;
  window.vkAlert = vkAlert;

  // ══════════════════════════════════════════════════════════════
  // USUÁRIOS — agora vêm da aba USUARIOS da planilha (não mais fixos
  // no código nem salvos só no localStorage do navegador). O cache
  // local (usuariosCache) é só pra não ficar re-buscando a cada
  // função que precisa da lista — ele é atualizado ao carregar a
  // página e depois de criar/remover um usuário.
  // ══════════════════════════════════════════════════════════════
  let usuariosCache = JSON.parse(localStorage.getItem('venko_usuarios_cache') || '[]');

  function getAllUsers() {
    return usuariosCache;
  }

  async function carregarUsuarios() {
    try {
      const dados = await apiPost('usuarios');
      if (dados.status === 'ok' && Array.isArray(dados.usuarios)) {
        usuariosCache = dados.usuarios;
        localStorage.setItem('venko_usuarios_cache', JSON.stringify(usuariosCache));
        if (document.getElementById('page-usuarios')?.classList.contains('active')) renderUsuarios();
        if (session?.role === 'admin') preencherSelectsVendedor();
      }
    } catch (e) {}
  }

  let session = null;
  function checkAuth() {
    const raw = sessionStorage.getItem('venko_session');
    if (!raw) { window.location.href = 'login.html'; return false; }
    session = JSON.parse(raw);
    return true;
  }
  function logout() {
    // Invalida o token no servidor (sem esperar a resposta).
    try {
      const p = new URLSearchParams({ action: 'logout', token: session?.token || '' });
      fetch(SHEETS_URL, { method: 'POST', body: p, keepalive: true, cache: 'no-store' }).catch(() => {});
    } catch (e) {}
    sessionStorage.removeItem('venko_session');
    window.location.href = 'login.html';
  }

  // Token expirou (6h parado) ou foi invalidado: volta para o login.
  // Fichas pendentes de envio continuam guardadas no aparelho e são
  // reenviadas depois do novo login.
  let sessaoExpiradaAvisada = false;
  async function tratarSessaoExpirada() {
    if (sessaoExpiradaAvisada) return;
    sessaoExpiradaAvisada = true;
    sessionStorage.removeItem('venko_session');
    await vkAlert('Faça login novamente. Fichas ainda não enviadas continuam salvas neste aparelho.', { titulo: 'Sua sessão expirou', ok: 'Ir para o login' });
    window.location.href = 'login.html';
  }

  // Chamada ao Apps Script por POST, já com o token da sessão.
  // (Antes várias ações iam por GET, com dados e senhas na URL.)
  async function apiPost(acao, dados = {}, timeoutMs = 15000) {
    const params = new URLSearchParams();
    params.append('action', acao);
    params.append('token', session?.token || '');
    params.append('username', session?.username || '');
    params.append('editor_username', session?.username || '');
    Object.entries(dados).forEach(([k, v]) => params.append(k, v ?? ''));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: controller.signal,
        cache: 'no-store'
      });
      const resposta = await resp.json();
      if (resposta && resposta.erro === 'AUTH') tratarSessaoExpirada();
      return resposta;
    } finally {
      clearTimeout(timeout);
    }
  }

  // ══════════════════════════════════════════════════════════════
  // MODAL: ESCOLHER WHATSAPP NORMAL OU BUSINESS
  // ══════════════════════════════════════════════════════════════
  const WPP_ALVOS = {
    fatura: { numero: '5551989331894', mensagem: 'Solicito fatura',          titulo: 'Enviar solicitação de fatura por qual WhatsApp?' },
    visita: { numero: '5548984700750', mensagem: 'Solicito visita técnica',  titulo: 'Enviar solicitação de visita por qual WhatsApp?' }
  };
  let wppAlvoAtual = null;

  function abrirEscolhaWhatsApp(tipo) {
    wppAlvoAtual = WPP_ALVOS[tipo];
    if (!wppAlvoAtual) return;
    document.getElementById('modal-wpp-titulo').textContent = wppAlvoAtual.titulo;
    document.getElementById('modal-wpp-overlay').classList.add('show');
  }

  function fecharModalWpp() {
    document.getElementById('modal-wpp-overlay').classList.remove('show');
  }

  // No Android dá pra forçar um app específico (com.whatsapp = normal,
  // com.whatsapp.w4b = Business) via link "intent://". Usamos o esquema
  // nativo "whatsapp://send" — é o link oficial de "click to chat" da
  // Meta, reconhecido do mesmo jeito pelos dois apps (só muda o pacote
  // de destino no intent). No iPhone e no desktop não existe essa
  // distinção (a Apple não permite escolher o app por link), então
  // nesses casos cai no link padrão wa.me, que abre o WhatsApp
  // configurado como app padrão no aparelho.
  function confirmarEnvioWpp(app) {
    if (!wppAlvoAtual) return;
    const { numero, mensagem } = wppAlvoAtual;
    const texto = encodeURIComponent(mensagem);
    const isAndroid = /Android/i.test(navigator.userAgent);

    if (isAndroid) {
      const pkg = app === 'business' ? 'com.whatsapp.w4b' : 'com.whatsapp';
      const fallback = encodeURIComponent(`https://wa.me/${numero}?text=${texto}`);
      window.location.href = `intent://send/?phone=${numero}&text=${texto}#Intent;package=${pkg};scheme=whatsapp;S.browser_fallback_url=${fallback};end`;
    } else {
      window.open(`https://wa.me/${numero}?text=${texto}`, '_blank');
    }
    fecharModalWpp();
  }

  function toggleDarkMode() {
    const isDark = document.body.classList.toggle('dark-mode');
    localStorage.setItem('venko-dark-mode', isDark);
    document.querySelector('.btn-dark-toggle').textContent = isDark ? '☀️' : '🌙';
    showToast(isDark ? '🌙 Modo escuro ativado' : '☀️ Modo claro ativado', 'info');
  }
  if (localStorage.getItem('venko-dark-mode') === 'true') {
    document.body.classList.add('dark-mode');
    document.querySelector('.btn-dark-toggle').textContent = '☀️';
  }

  function showToast(message, type = 'success', duration = 3000) {
    const toast = document.getElementById('toast');
    const icons = { success:'✅', error:'❌', warning:'⚠️', info:'ℹ️' };
    toast.className = `toast ${type}`;
    toast.textContent = `${icons[type]} ${message}`;
    toast.style.display = 'flex';
    setTimeout(() => {
      toast.classList.add('saindo');
      setTimeout(() => { toast.style.display = 'none'; toast.classList.remove('saindo'); }, 300);
    }, duration);
  }

  // ══════════════════════════════════════════════════════════════
  // FILA DE REENVIO — fichas que falharam ao enviar
  // ══════════════════════════════════════════════════════════════
  let filaReenvio = JSON.parse(localStorage.getItem('venko_fila') || '[]');

  function salvarFila() {
    localStorage.setItem('venko_fila', JSON.stringify(filaReenvio));
    atualizarBadgeFila();
  }

  function atualizarBadgeFila() {
    const badge = document.getElementById('fila-badge');
    const count = document.getElementById('fila-count');
    if (filaReenvio.length > 0) {
      count.textContent = filaReenvio.length;
      badge.classList.add('show');
    } else {
      badge.classList.remove('show');
    }
  }

  // ── Envia via POST com leitura real da resposta (detecta falha de verdade) ────
  // CORREÇÃO: antes ia por GET com a ficha inteira na query string da URL.
  // Fichas com endereço/observações longas geravam URLs compridas, que em
  // sinal de celular fraco / proxies de operadora podiam ser truncadas ou
  // rejeitadas antes de chegar no Apps Script — perdendo a ficha de forma
  // silenciosa. POST com corpo elimina esse limite de tamanho de vez.
  //
  // CORREÇÃO (fila): 2 tentativas na hora e timeout de 25s (Apps Script
  // com cold start passava de 15s e a ficha era dada como falha mesmo
  // chegando na planilha). Reenvio é seguro: o Code.gs trata ficha
  // repetida como "success". A mensagem de erro do servidor fica em
  // ultimoErroEnvio para aparecer na tela.
  let ultimoErroEnvio = '';

  async function enviarParaSheets(ficha) {
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      const params = new URLSearchParams();
      Object.entries(ficha).forEach(([k, v]) => params.append(k, v || ''));
      params.append('token', session?.token || '');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      try {
        const resp = await fetch(SHEETS_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
          signal: controller.signal,
          cache: 'no-store'
        });
        clearTimeout(timeout);
        const dados = await resp.json();
        if (dados && dados.erro === 'AUTH') { tratarSessaoExpirada(); return false; }
        // success:true cobre inserção nova E reenvio de duplicata (já estava salva) —
        // ambos os casos significam "está garantido na planilha".
        if (dados && dados.success) { ultimoErroEnvio = ''; return true; }
        // O servidor respondeu mas recusou: tentar de novo agora não resolve.
        ultimoErroEnvio = (dados && (dados.msg || dados.erro)) || 'Resposta inesperada do servidor.';
        return false;
      } catch (err) {
        clearTimeout(timeout);
        // Rede falhou (timeout, sem sinal, CORS bloqueado etc.): tenta mais
        // uma vez; se falhar de novo a ficha fica na fila de reenvio
        // automático (já salva localmente em enviarFicha).
        ultimoErroEnvio = 'Falha de conexão.';
      }
    }
    return false;
  }

  // ─────────────────────────────────────────────────────────────
  // Reenviar todas as fichas da fila.
  // CORREÇÃO: antes terminava com "filaReenvio = novaFila". Se uma ficha
  // nova entrasse na fila DURANTE o loop (ou duas execuções rodassem
  // juntas: init + Atualizar + botão), ela era apagada da fila — e como
  // mesclarFichas descarta fichas locais que não estão na planilha nem
  // na fila, ela sumia do aparelho. Agora: só uma execução por vez
  // (trava) e, no fim, saem da fila APENAS os ids realmente enviados.
  // ─────────────────────────────────────────────────────────────
  let reenviandoFila = false;

  async function reenviarFila(manual) {
    if (reenviandoFila) return;
    if (!filaReenvio.length) { if (manual === true) showToast('Nenhuma ficha pendente.', 'info'); return; }
    if (!session?.token) return;

    reenviandoFila = true;
    const enviados = new Set();
    const mostrar = (manual === true);
    if (mostrar) setSyncStatus('loading', `⏳ Reenviando ${filaReenvio.length} ficha(s) pendente(s)...`);

    try {
      for (const ficha of filaReenvio.slice()) {
        // O servidor grava a ficha em nome de QUEM ESTÁ LOGADO (pelo token).
        // Se a fila tiver ficha de outro vendedor (mesmo aparelho, outro
        // login), enviar agora a registraria no nome errado — então ela
        // espera o dono entrar neste aparelho.
        if (ficha.username_vendedor && session.username &&
            String(ficha.username_vendedor).toLowerCase() !== String(session.username).toLowerCase()) continue;

        const ok = await enviarParaSheets(ficha);
        if (ok) enviados.add(String(ficha.id));
        else if (sessaoExpiradaAvisada) break;   // sessão caiu: para e deixa o login refazer
      }
    } finally {
      filaReenvio = filaReenvio.filter(f => !enviados.has(String(f.id)));
      salvarFila();
      reenviandoFila = false;
    }

    if (enviados.size) showToast(`✅ ${enviados.size} ficha(s) enviada(s)!`);
    if (mostrar || enviados.size) {
      if (!filaReenvio.length) {
        setSyncStatus('ok', `✅ ${enviados.size} ficha(s) reenviada(s) com sucesso!`);
      } else {
        const motivo = ultimoErroEnvio ? ` (${ultimoErroEnvio})` : '';
        setSyncStatus('erro', `⚠️ ${enviados.size} enviada(s). ${filaReenvio.length} ainda com falha${motivo}. Nova tentativa automática em instantes.`);
      }
      setTimeout(() => hideSyncStatus(), 8000);
    }
  }

  // Alias para compatibilidade
  async function reenviarPendentes() { return reenviarFila(true); }

  // ══════════════════════════════════════════════════════════════
  // SISTEMA DE PREÇOS AUTOMÁTICO (NOVA LÓGICA — por serviço)
  // ══════════════════════════════════════════════════════════════
  // Preços e cidades ficam guardados no aparelho (localStorage) para o app
  // calcular Receita / Valor do Plano mesmo sem internet. São atualizados a
  // cada bootstrap bem-sucedido.
  function lerCacheLocal_(chave) {
    try { const v = JSON.parse(localStorage.getItem(chave) || '[]'); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
  }
  function salvarCacheLocal_(chave, lista) {
    try { localStorage.setItem(chave, JSON.stringify(lista)); } catch (e) { /* sem espaço: segue sem cache */ }
  }
  let tabelaPrecos  = lerCacheLocal_('venko_precos_cache');
  let tabelaCidades = lerCacheLocal_('venko_cidades_cache');
  let camposAutoPreenchidos = new Set();
  // Detalhamento do último cálculo de preço: [rótulo, valor, soValorDoPlano?]
  // Alimenta a tela de Revisão (mostra de onde vem cada valor).
  let detalhePreco = [];

  function normalizar(str) {
    return String(str || '')
      .toUpperCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  // Deixa maiúsculo sem mexer em acentos nem remover espaços —
  // usado para o VALOR REAL salvo (WhatsApp / Sheets / Excel).
  // Diferente de normalizar(), que faz trim() e tira acento
  // (isso é só para comparação com a tabela de preços/cidades).
  function up(v) {
    return String(v || '').toUpperCase();
  }

  // (carregarPrecos removida — a busca de preços/cidades agora
  // acontece dentro do bootstrap único, veja carregarBootstrap() logo abaixo)

  // ══════════════════════════════════════════════════════════════
  // BOOTSTRAP — carrega tudo que o app precisa (fichas, preços,
  // cidades, usuários, faltas, adiantamentos, metas) numa ÚNICA
  // chamada ao Sheets, em vez de 7 requisições separadas. Usado
  // tanto no carregamento inicial (init) quanto no botão Atualizar.
  //
  // CORREÇÃO: agora com AbortController de 20s — antes, se o
  // Apps Script demorasse (cold start + 7 leituras de planilha
  // sem cache no servidor), o fetch ficava esperando indefinidamente
  // e o app parecia "travado" no login sem nenhum feedback nem
  // limite. Combinado com o cache de 45s adicionado no Code.gs
  // (handleBootstrap), essa é a correção completa da lentidão.
  //
  // Retorna true se conseguiu buscar do servidor, false se falhou
  // (nesse caso quem chamou decide se quer avisar o usuário).
  // ══════════════════════════════════════════════════════════════
  async function carregarBootstrap() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const params = new URLSearchParams({ action: 'bootstrap', token: session.token || '', username: session.username });
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        cache: 'no-store',
        signal: controller.signal
      });
      clearTimeout(timeout);
      const dados = await resp.json();
      if (dados && dados.erro === 'AUTH') { tratarSessaoExpirada(); return false; }
      if (dados.status !== 'ok') return false;

      if (Array.isArray(dados.fichas))        mesclarFichas(dados.fichas);
      if (Array.isArray(dados.precos) && dados.precos.length) {
        tabelaPrecos = dados.precos;
        salvarCacheLocal_('venko_precos_cache', tabelaPrecos);
      }
      if (Array.isArray(dados.cidades) && dados.cidades.length) {
        tabelaCidades = dados.cidades;
        salvarCacheLocal_('venko_cidades_cache', tabelaCidades);
      }
      if (Array.isArray(dados.usuarios)) {
        usuariosCache = dados.usuarios;
        localStorage.setItem('venko_usuarios_cache', JSON.stringify(usuariosCache));
      }
      if (Array.isArray(dados.faltas))        mesclarFaltas(dados.faltas);
      if (Array.isArray(dados.adiantamentos)) mesclarAdiantamentos(dados.adiantamentos);
      if (Array.isArray(dados.metas))         metas = dados.metas;

      return true;
    } catch (e) {
      clearTimeout(timeout);
      return false;
    }
  }

  function getGrupoCidade(cidade) {
    const c = normalizar(cidade);
    if (!c) return null;
    const found = tabelaCidades.find(row => normalizar(row.CIDADE) === c);
    return found ? normalizar(found.GRUPO) : null;
  }

  // Converte um valor de célula ("R$ 79,90", "79.90", 79.9...) em número.
  function normalizarValor(v) {
    if (v === undefined || v === null || v === '') return null;
    const s = String(v).replace(/[^\d,.\-]/g,'').replace(',', '.');
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  }

  function formatarValor(n) {
    return 'R$ ' + n.toFixed(2).replace('.', ',');
  }

  // Busca o preço de um serviço (TIPO/OPCAO/GRUPO) numa coluna específica
  // da tabela nova. Aceita GRUPO = "TODOS" na planilha como coringa
  // (usado por CONTROLE, POS e TV).
  function getPrecoServico(tipo, opcao, grupo, coluna) {
    const row = tabelaPrecos.find(r =>
      normalizar(r.TIPO)  === tipo &&
      normalizar(r.OPCAO) === normalizar(opcao) &&
      (normalizar(r.GRUPO) === grupo || normalizar(r.GRUPO) === 'TODOS')
    );
    if (!row) return null;
    return normalizarValor(row[coluna]);
  }

  // Desconto promocional de 6 meses (R$) de um serviço, lido da coluna
  // "DESCONTO 6 MESES" da aba Precos. O app.js recebe o cabeçalho em
  // maiúsculas; procuramos a coluna pelo prefixo "DESCONTO" para aguentar
  // pequenas mudanças no nome. Vazio/0/sem coluna = sem desconto (0).
  function getDescontoServico(tipo, opcao, grupo) {
    const row = tabelaPrecos.find(r =>
      normalizar(r.TIPO)  === tipo &&
      normalizar(r.OPCAO) === normalizar(opcao) &&
      (normalizar(r.GRUPO) === grupo || normalizar(r.GRUPO) === 'TODOS')
    );
    if (!row) return 0;
    const chave = Object.keys(row).find(k => normalizar(k).startsWith('DESCONTO'));
    if (!chave) return 0;
    const n = normalizarValor(row[chave]);
    return n && n > 0 ? n : 0;
  }

  // ══════════════════════════════════════════════════════════════
  // OFERTA NATAL — combos de preço fechado.
  // Vale só para cidades cujo GRUPO (aba CIDADES) esteja em `grupos`.
  // O valor do combo entra na Receita e no Valor do Plano.
  // Para criar outro combo, basta incluir uma linha aqui e um botão no index.html.
  // ══════════════════════════════════════════════════════════════
  const PROMOS_NATAL = [
    { id: 'N60',  nome: 'NATAL 60GB',  grupos: ['MD', 'MD2'], banda: '600MB', pos: '60GB',  valor: 99.90,  btn: 'btn-natal-60'  },
    { id: 'N100', nome: 'NATAL 100GB', grupos: ['MD', 'MD2'], banda: '600MB', pos: '100GB', valor: 109.90, btn: 'btn-natal-100' }
  ];

  function nomePromo(id) {
    const p = PROMOS_NATAL.find(x => x.id === id);
    return p ? p.nome : '';
  }

  // Mostra/esconde a linha de promoções conforme o grupo da cidade, desliga a
  // promoção se ela deixou de valer e retorna a promoção ativa (ou null).
  function sincronizarPromoNatal(grupo, banda, pos) {
    const input = document.getElementById('plano_promo');
    const row   = document.getElementById('row-promo-natal');
    const g = String(grupo || '').replace(/[\s\-_]/g, '');
    let ativa = null;
    PROMOS_NATAL.forEach(p => {
      const disponivel = !!g && p.grupos.includes(g);
      const btn = document.getElementById(p.btn);
      if (btn) btn.style.display = disponivel ? '' : 'none';
      const valendo = disponivel && !!input && input.value === p.id
        && banda === normalizar(p.banda) && pos === normalizar(p.pos);
      if (valendo) ativa = p;
      if (btn) btn.classList.toggle('ativo', valendo);
    });
    if (input && input.value && !ativa) input.value = '';
    if (row) row.style.display = (g && PROMOS_NATAL.some(p => p.grupos.includes(g))) ? '' : 'none';
    return ativa;
  }

  function selecionarPromoNatal(id) {
    const promo = PROMOS_NATAL.find(x => x.id === id);
    const input = document.getElementById('plano_promo');
    if (!promo || !input) return;
    const ativando = input.value !== promo.id;
    const marcar = (pillsId, valor) => {
      document.getElementById(pillsId).querySelectorAll('.pill-btn').forEach(b => {
        b.classList.toggle('ativo', !!valor && b.textContent.replace(/\s/g, '') === valor);
      });
    };
    document.getElementById('plano_controle').value = '';
    marcar('pills-controle', '');
    if (ativando) {
      document.getElementById('plano_banda').value = promo.banda;
      document.getElementById('plano_pos').value   = promo.pos;
      input.value = promo.id;
      marcar('pills-banda', promo.banda);
      marcar('pills-pos',   promo.pos);
    } else {
      document.getElementById('plano_banda').value = '';
      document.getElementById('plano_pos').value   = '';
      input.value = '';
      marcar('pills-banda', '');
      marcar('pills-pos',   '');
    }
    camposAutoPreenchidos.delete('mensalidade_manual');
    camposAutoPreenchidos.delete('debito_manual');
    camposAutoPreenchidos.delete('valor_promocional_manual');
    atualizarProgresso();
    buscarPreco();
  }

  // ══════════════════════════════════════════════════════════════
  // CÁLCULO DE PREÇOS:
  //   • Receita (campo "mensalidade") = Banda Larga + Controle + Pós
  //                                      + Dep. Pago + TV + Fixo
  //   • Valor do Plano (campo "debito") = Receita + Mesh + Ponto Adicional
  //   • Dep. Pago soma R$ 55,00 por unidade à Receita (e, por
  //     consequência, também ao Valor do Plano).
  //   • Ponto Adicional (dentro de TV) soma R$ 69,90 por unidade
  //     SÓ ao Valor do Plano — igual ao Mesh, não entra na Receita.
  //   • Dep. Grátis é só um campo de quantidade — não entra em nenhum
  //     cálculo de valor.
  //   • Valor Promocional (campo "valor_promocional") = Valor do Plano
  //     − soma dos "DESCONTO 6 MESES" das linhas escolhidas na tabela.
  //     Só aparece se houver desconto; não entra em Receita nem em
  //     Valor do Plano e continua só no texto copiado / Revisão.
  //   • Receita, Valor do Plano e Valor 6 Meses são SOMENTE LEITURA
  //     no formulário: só a tabela de preços preenche esses campos.
  // ══════════════════════════════════════════════════════════════
  function buscarPreco() {
    const cidade   = normalizar(document.getElementById('cidade').value);
    const banda    = normalizar(document.getElementById('plano_banda').value);
    const controle = normalizar(document.getElementById('plano_controle').value);
    const pos      = normalizar(document.getElementById('plano_pos').value);
    const tv       = normalizar(document.getElementById('plano_tv').value);
    const fixo     = normalizar(document.getElementById('plano_fixo').value);
    const meshQtd  = parseInt(document.getElementById('plano_mesh').value) || 0;
    const meshValor = meshQtd * 15;
    const depPagoQtd = parseInt(document.getElementById('dep_pago').value) || 0;
    const depPagoValor = depPagoQtd * 55;
    const pontoAdicionalQtd = parseInt(document.getElementById('ponto_adicional').value) || 0;
    const pontoAdicionalValor = pontoAdicionalQtd * 69.90;

    const statusEl = document.getElementById('preco-status');

    // Oferta Natal: mostra/esconde os botões e confere se a promoção ainda vale.
    const bf1 = sincronizarPromoNatal(getGrupoCidade(cidade), banda, pos);

    const temProduto = banda || controle || pos || tv || fixo;
    if (!temProduto || !cidade) {
      statusEl.className = 'preco-status';
      limparAutoPreenchimento();
      return;
    }

    const grupo = getGrupoCidade(cidade);
    if (!grupo) {
      statusEl.className = 'preco-status show pendente';
      statusEl.innerHTML = `⚠️ Cidade "<strong>${cidade}</strong>" não encontrada na tabela — valores não calculados. Confira a cidade.`;
      limparAutoPreenchimento();
      return;
    }

    const temMovel = !!(controle || pos);   // Controle OU Pós contratado
    const temBanda = !!banda;
    const temTv    = !!tv;

    // totalPlano = tudo que compõe a Receita (sem Mesh).
    let totalPlano = 0, algumEncontrado = false, algumFaltando = false;

    // Guarda cada parcela para mostrar o detalhamento na Revisão.
    detalhePreco = [];
    let descontoTotal = 0;
    const descontar = (tipo, opcao) => { descontoTotal += getDescontoServico(tipo, opcao, grupo); };
    const somar = (rotulo, v) => {
      if (v !== null) { totalPlano += v; algumEncontrado = true; detalhePreco.push([rotulo, v]); }
      else algumFaltando = true;
    };

    // ── OFERTA NATAL ── substitui o preço de Banda + Pós pelo valor fechado do combo.
    if (bf1) somar(`${bf1.nome} (Banda ${bf1.banda} + Pós ${bf1.pos})`, bf1.valor);

    // ── BANDA LARGA ──
    // TV sozinho não desconta a banda; só desconta se tiver Controle/Pós junto.
    if (temBanda && !bf1) {
      const coluna = (temMovel && temTv) ? 'VALOR_COM_MOVEL_E_TV'
                   : temMovel             ? 'VALOR_COM_MOVEL'
                   :                        'VALOR_SOZINHO';
      const v = getPrecoServico('BANDA_LARGA', banda, grupo, coluna);
      somar('Banda Larga ' + banda, v);
      descontar('BANDA_LARGA', banda);
    }

    // ── CONTROLE / PÓS ── (preço fixo, não varia por combinação)
    if (controle) {
      const v = getPrecoServico('CONTROLE', controle, grupo, 'VALOR_SOZINHO');
      somar('Controle ' + controle, v);
      descontar('CONTROLE', controle);
    }
    if (pos && !bf1) {
      const v = getPrecoServico('POS', pos, grupo, 'VALOR_SOZINHO');
      somar('Pós ' + pos, v);
      descontar('POS', pos);
    }

    // ── TV ──
    // Desconta se tiver Banda OU Controle/Pós; desconta mais se tiver os dois.
    if (temTv) {
      const coluna = (temBanda && temMovel) ? 'VALOR_COM_MOVEL_E_TV'
                   : (temBanda || temMovel) ? 'VALOR_COM_MOVEL'
                   :                          'VALOR_SOZINHO';
      const v = getPrecoServico('TV', tv, grupo, coluna);
      somar('TV ' + tv, v);
      descontar('TV', tv);
    }

    // ── FIXO ──
    // Desconta se tiver Controle/Pós OU TV; desconta mais se tiver os dois
    // (ex.: FIXO BRASIL cai de R$35 pra R$5 só quando tem Móvel + TV juntos).
    if (fixo) {
      const coluna = (temMovel && temTv) ? 'VALOR_COM_MOVEL_E_TV'
                   : temTv                ? 'VALOR_COM_TV'
                   : temMovel             ? 'VALOR_COM_MOVEL'
                   :                        'VALOR_SOZINHO';
      const v = getPrecoServico('FIXO', fixo, grupo, coluna);
      somar('Fixo ' + fixo, v);
      descontar('FIXO', fixo);
    }

    // ── DEP. PAGO ── (serviço adicional, preço fixo de R$55,00 por unidade,
    // entra na Receita — diferente do Mesh, que só entra no Valor do Plano)
    if (depPagoQtd > 0) {
      totalPlano += depPagoValor;
      algumEncontrado = true;
      detalhePreco.push(['Dep. Pago ' + depPagoQtd + 'x', depPagoValor]);
    }

    if (!algumEncontrado) {
      statusEl.className = 'preco-status show pendente';
      statusEl.innerHTML = `⚠️ Nenhum preço encontrado para o grupo <strong>${grupo}</strong> — valores não calculados.`;
      limparAutoPreenchimento();
      return;
    }

    // ── MESH + PONTO ADICIONAL ── (ambos entram só no Valor do Plano,
    // que é Receita + Mesh + Ponto Adicional. A Receita em si
    // (Banda + Controle + Pós + Dep. Pago + TV + Fixo) NÃO leva nenhum dos dois.
    const totalValorPlano = totalPlano + meshValor + pontoAdicionalValor;
    if (meshQtd > 0)           detalhePreco.push(['Mesh ' + meshQtd + 'x', meshValor, true]);
    if (pontoAdicionalQtd > 0) detalhePreco.push(['Ponto adicional ' + pontoAdicionalQtd + 'x', pontoAdicionalValor, true]);

    if (!camposAutoPreenchidos.has('mensalidade_manual')) {
      document.getElementById('mensalidade').value = formatarValor(totalPlano);
      document.getElementById('mensalidade').classList.add('auto-preenchido');
      camposAutoPreenchidos.add('mensalidade');
    }

    if (!camposAutoPreenchidos.has('debito_manual')) {
      document.getElementById('debito').value = formatarValor(totalValorPlano);
      document.getElementById('debito').classList.add('auto-preenchido');
      camposAutoPreenchidos.add('debito');
    }

    // ── VALOR PROMOCIONAL (6 meses) ── Valor do Plano − descontos da tabela.
    const campoPromo = document.getElementById('valor_promocional');
    if (!camposAutoPreenchidos.has('valor_promocional_manual')) {
      if (descontoTotal > 0 || bf1) {
        const baseEditada = normalizarValor(document.getElementById('debito').value);
        const base = baseEditada !== null ? baseEditada : totalValorPlano;
        campoPromo.value = formatarValor(Math.max(0, base - descontoTotal));
        campoPromo.classList.add('auto-preenchido');
        camposAutoPreenchidos.add('valor_promocional');
      } else {
        limparPromoAuto();
      }
    }
    // Diagnóstico: se a tabela carregada no app não tem a coluna de desconto
    // (ex.: dados antigos em memória), avisa em vez de falhar em silêncio.
    const temColunaDesconto = tabelaPrecos.some(r => Object.keys(r).some(k => normalizar(k).startsWith('DESCONTO')));
    const descTexto = descontoTotal > 0
      ? ` Desconto de 6 meses: R$ ${descontoTotal.toFixed(2).replace('.', ',')}.`
      : (!temColunaDesconto ? ' ⚠️ A tabela carregada não tem a coluna "DESCONTO 6 MESES" — toque em 🔄 Atualizar.' : '');

    const meshTexto = meshQtd > 0 ? ` + Mesh ${meshQtd}x (R$ ${meshValor.toFixed(2).replace('.', ',')})` : '';
    const depTexto  = depPagoQtd > 0 ? ` + Dep. Pago ${depPagoQtd}x (R$ ${depPagoValor.toFixed(2).replace('.', ',')})` : '';
    const pontoTexto = pontoAdicionalQtd > 0 ? ` + Ponto Adicional ${pontoAdicionalQtd}x (R$ ${pontoAdicionalValor.toFixed(2).replace('.', ',')})` : '';
    statusEl.className = algumFaltando ? 'preco-status show pendente' : 'preco-status show ok';
    statusEl.innerHTML = algumFaltando
      ? `⚠️ Preço calculado parcialmente (grupo <strong>${grupo}</strong>)${depTexto}${meshTexto}${pontoTexto} — algum serviço não encontrado na tabela.${descTexto}`
      : `✅ Preço calculado automaticamente — grupo <strong>${grupo}</strong>${depTexto}${meshTexto}${pontoTexto}.${descTexto}`;

    atualizarProgresso();
  }

  // Receita, Valor do Plano e Valor 6 Meses não são mais editáveis:
  // quando não há cálculo possível, os campos são sempre esvaziados.
  function limparPromoAuto() {
    const el = document.getElementById('valor_promocional');
    el.value = '';
    el.classList.remove('auto-preenchido');
    camposAutoPreenchidos.delete('valor_promocional');
  }

  function limparAutoPreenchimento() {
    detalhePreco = [];
    limparPromoAuto();
    ['mensalidade', 'debito'].forEach(id => {
      const el = document.getElementById(id);
      el.value = '';
      el.classList.remove('auto-preenchido');
      camposAutoPreenchidos.delete(id);
    });
  }

  function marcarManual(campo) {
    document.getElementById(campo).classList.remove('auto-preenchido');
    camposAutoPreenchidos.add(campo + '_manual');
    camposAutoPreenchidos.delete(campo);
  }

  // Chamada pelo oninput de Dep. Pago e de Ponto Adicional (TV). Editar
  // a quantidade deve voltar a permitir o auto-preenchimento de Valor
  // do Plano / Receita (mesmo comportamento que trocar uma pill de
  // plano já dispara).
  function onDepChange() {
    camposAutoPreenchidos.delete('mensalidade_manual');
    camposAutoPreenchidos.delete('debito_manual');
    camposAutoPreenchidos.delete('valor_promocional_manual');
    atualizarProgresso();
    buscarPreco();
  }

  // ─────────────────────────────────────────────────────────────
  // CORREÇÃO: antes esta função chamava normalizar() a cada tecla,
  // que faz .trim() e apagava o espaço digitado no final da string
  // (ex.: "SÃO " virava "SAO" instantaneamente, grudando a próxima
  // palavra: "SAOPAULO"). Agora só forçamos maiúsculas ao digitar;
  // a normalização (remover acento/trim) continua acontecendo só
  // na hora de comparar com a tabela, dentro de buscarPreco().
  // ─────────────────────────────────────────────────────────────
  let cidadeTimer;
  function onCidadeInput() {
    const el = document.getElementById('cidade');
    const pos = el.selectionStart;
    el.value = el.value.toUpperCase();
    try { el.setSelectionRange(pos, pos); } catch(e) {}
    atualizarProgresso();
    clearTimeout(cidadeTimer);
    cidadeTimer = setTimeout(() => buscarPreco(), 400);
  }

  // ── PILLS ──────────────────────────────────────────────────────────────────
  function selecionarPlano(campoId, valor, btnEl) {
    const pillsContainer = btnEl.closest('.plano-pills');
    const input = document.getElementById(campoId);
    if (input.value === valor) {
      pillsContainer.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('ativo'));
      input.value = '';
    } else {
      pillsContainer.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('ativo'));
      btnEl.classList.add('ativo');
      input.value = valor;
    }
    camposAutoPreenchidos.delete('mensalidade_manual');
    camposAutoPreenchidos.delete('debito_manual');
    camposAutoPreenchidos.delete('valor_promocional_manual');
    atualizarProgresso();
    buscarPreco();
  }

  // Mesh usa seleção própria (quantidade, não texto de plano) mas segue o
  // mesmo padrão visual/comportamento de toggle das outras pills.
  function selecionarMesh(qtd, btnEl) {
    const pillsContainer = btnEl.closest('.plano-pills');
    const input = document.getElementById('plano_mesh');
    if (input.value === qtd) {
      pillsContainer.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('ativo'));
      input.value = '';
    } else {
      pillsContainer.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('ativo'));
      btnEl.classList.add('ativo');
      input.value = qtd;
    }
    camposAutoPreenchidos.delete('mensalidade_manual');
    camposAutoPreenchidos.delete('valor_promocional_manual');
    atualizarProgresso();
    buscarPreco();
  }

  function restaurarPill(campoId, pillsId) {
    const valor = document.getElementById(campoId).value;
    if (!valor) return;
    document.getElementById(pillsId).querySelectorAll('.pill-btn').forEach(b => {
      if (b.textContent.replace(/\s/g,'').toUpperCase() === normalizar(valor).replace(/\s/g,'')) b.classList.add('ativo');
    });
  }

  // Reabrindo uma ficha: devolve a Oferta Natal (nome salvo na coluna PROMOCAO).
  function restaurarPromoDaFicha(f) {
    const input = document.getElementById('plano_promo');
    if (!input) return;
    const nome = String(f.promocao || '').trim().toUpperCase();
    const p = PROMOS_NATAL.find(x => x.nome === nome);
    input.value = p ? p.id : '';
  }

  function restaurarMesh() {
    const valor = document.getElementById('plano_mesh').value;
    if (!valor) return;
    document.getElementById('pills-mesh').querySelectorAll('.pill-btn').forEach(b => {
      if (b.dataset.val === String(valor)) b.classList.add('ativo');
    });
  }

  // ── ESTADO GLOBAL ──────────────────────────────────────────────────────────
  let fichas = JSON.parse(localStorage.getItem('fichas') || '[]');
  let fichaAtual = null;
  let filtroMinhas = 'todos';
  let filtroTodas  = 'todos';
  let checkinCoords = null;

  // ── FALTAS / ADIANTAMENTOS ───────────────────────────────────────────────
  let faltas = JSON.parse(localStorage.getItem('venko_faltas') || '[]');
  let adiantamentos = JSON.parse(localStorage.getItem('venko_adiantamentos') || '[]');
  let filaFaltas = JSON.parse(localStorage.getItem('venko_fila_faltas') || '[]');
  let filaAdiantamentos = JSON.parse(localStorage.getItem('venko_fila_adiantamentos') || '[]');

  // ── METAS ─────────────────────────────────────────────────────────────────
  let metas = [];

  function init() {
    if (!checkAuth()) return;
    document.getElementById('user-name').textContent = session.name;
    const avatar = document.getElementById('user-avatar');
    const badge  = document.getElementById('role-badge');
    avatar.textContent = session.name.charAt(0).toUpperCase();
    if (session.role === 'admin') {
      avatar.className = 'avatar avatar-admin';
      badge.textContent = 'Admin';
      badge.className = 'role-badge admin';
    } else {
      avatar.className = 'avatar avatar-vendor';
      badge.textContent = 'Vendedor';
      badge.className = 'role-badge vendor';
    }
    document.querySelectorAll('.admin-only').forEach(el => {
      const isMenuItem = el.classList.contains('mais-menu-item');
      el.style.display = session.role === 'admin' ? (isMenuItem ? 'flex' : 'block') : 'none';
    });
    // Barra de baixo por perfil: vendedor ou admin
    document.querySelectorAll('#bottom-nav [data-perfil]').forEach(el => {
      el.style.display = el.dataset.perfil === (session.role === 'admin' ? 'admin' : 'vendedor') ? '' : 'none';
    });
    if (session.role === 'admin') preencherSelectsVendedor();
    document.getElementById('vendedor').value = session.name;

    const statusSel = document.getElementById('status');
    if (session.role !== 'admin') {
      statusSel.value = 'Pendente';
      statusSel.disabled = true;
      statusSel.title = 'Apenas administradores podem alterar o status.';
    }

    // Data de Instalação: só administradores editam (vendedor apenas visualiza).
    const dataInstEl = document.getElementById('data_instalacao');
    if (dataInstEl && session.role !== 'admin') {
      dataInstEl.disabled = true;
      dataInstEl.placeholder = 'Definida pelo admin';
      dataInstEl.title = 'Apenas administradores podem definir a data de instalação.';
    }

    // Contrato: só administradores preenchem.
    const contratoEl = document.getElementById('contrato');
    if (contratoEl && session.role !== 'admin') {
      contratoEl.disabled = true;
      contratoEl.placeholder = 'Preenchido pelo admin';
      contratoEl.title = 'Apenas administradores podem preencher o contrato.';
    }

    atualizarProgresso();
    atualizarBadgeFila();
    irParaEtapa(1);

    // Some com o destaque vermelho (campo-invalido) assim que o
    // vendedor começa a corrigir o campo, sem esperar avançar de etapa.
    document.getElementById('page-formulario')?.addEventListener('input', (e) => {
      if (e.target && e.target.classList) e.target.classList.remove('campo-invalido');
    });

    document.getElementById('cpf').addEventListener('input', function() {
      let v = this.value.replace(/\D/g,'').slice(0,11);
      v = v.replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d{1,2})$/,'$1-$2');
      this.value = v;
      avisarCPFDuplicado();
    });
    // Máscara do CNPJ — mesmo padrão do CPF acima (00.000.000/0000-00).
    document.getElementById('cnpj').addEventListener('input', function() {
      let v = this.value.replace(/\D/g,'').slice(0,14);
      v = v.replace(/^(\d{2})(\d)/,'$1.$2')
           .replace(/^(\d{2})\.(\d{3})(\d)/,'$1.$2.$3')
           .replace(/\.(\d{3})(\d)/,'.$1/$2')
           .replace(/(\d{4})(\d)/,'$1-$2');
      this.value = v;
    });
    document.getElementById('celular').addEventListener('input', function() {
      let v = this.value.replace(/\D/g,'').slice(0,11);
      v = v.replace(/^(\d{2})(\d)/,'($1) $2').replace(/(\d{5})(\d)/,'$1-$2');
      this.value = v;
    });
    document.getElementById('sms').addEventListener('input', function() {
      let v = this.value.replace(/\D/g,'').slice(0,11);
      v = v.replace(/^(\d{2})(\d)/,'($1) $2').replace(/(\d{5})(\d)/,'$1-$2');
      this.value = v;
    });

    atualizarContadores();
    renderDashboard();
    renderMetas();
    renderFaltasAdiantamentos();
    atualizarMiniResumo();

    // Uma única chamada ao Sheets carrega fichas, preços, cidades,
    // usuários, faltas, adiantamentos e metas — no lugar das 7
    // chamadas separadas que existiam antes.
    carregarBootstrap().then(ok => {
      // AVISO: se o servidor não respondeu, a lista mostrada vem do
      // aparelho e pode estar desatualizada — antes isso era silencioso.
      if (!ok) showToast('Não foi possível carregar os dados do servidor — a lista pode estar desatualizada.', 'warning', 6000);
      renderTabelaMinhas();
      renderTabelaTodas();
      renderDashboard();
      renderMetas();
      renderFaltasAdiantamentos();
      atualizarMiniResumo();
      if (session.role === 'admin') preencherSelectsVendedor();
      if (document.getElementById('page-usuarios')?.classList.contains('active')) renderUsuarios();
    });

    // (O reenvio automático das filas agora é feito por
    // tentarReenvioAutomatico(), definida no fim do arquivo — roda ao
    // abrir, a cada 30s, ao voltar a internet e ao reabrir o app.)
  }

  // Usada pelos botões de atalho (Fatura / Visita) e por qualquer
  // lugar que precise pular direto pra uma aba específica.
  function irParaAba(tab) {
    mudarAba(tab);
  }

  const ABAS_ADMIN = ['todas','usuarios','logins','painel'];
  let _rotaIniciada = false;
  function mudarAba(aba, deHistorico) {
    if (!document.getElementById('page-' + aba)) aba = 'formulario';
    if (ABAS_ADMIN.includes(aba) && session && session.role !== 'admin') aba = 'formulario';
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const pageEl = document.getElementById('page-' + aba);
    if (pageEl) pageEl.classList.add('active');

    document.querySelectorAll('.bn-item[data-tab]').forEach(b => b.classList.remove('active'));
    const btnMais = document.getElementById('bn-mais');
    const bnBtns = document.querySelectorAll('.bn-item[data-tab="' + aba + '"]');
    if (bnBtns.length) { bnBtns.forEach(b => b.classList.add('active')); btnMais?.classList.remove('active'); }
    else { btnMais?.classList.add('active'); }

    // Histórico do navegador: o botão voltar do celular volta para a tela anterior
    if (_rotaIniciada && !deHistorico) {
      const atual = (history.state && history.state.aba) || '';
      if (atual !== aba) { try { history.pushState({ aba }, '', '#' + aba); } catch (e) {} }
    }

    if (aba === 'historico')  renderTabelaMinhas();
    if (aba === 'dashboard')  { renderDashboard(); renderMetas(); }
    if (aba === 'faltas')     renderFaltasAdiantamentos();
    if (aba === 'todas')      renderTabelaTodas();
    if (aba === 'usuarios')   renderUsuarios();
    if (aba === 'logins')     renderLogins();
    if (aba === 'agenda')     renderAgenda();
    if (aba === 'painel')     renderPainel();

    window.scrollTo({top:0, behavior:'smooth'});
  }

  // Rotas por #hash + botão voltar
  function iniciarRotas() {
    const ok = a => a && document.getElementById('page-' + a) && !(ABAS_ADMIN.includes(a) && session.role !== 'admin');
    const hash = (location.hash || '').replace('#', '');
    const inicial = ok(hash) ? hash : 'formulario';
    try { history.replaceState({ aba: inicial }, '', '#' + inicial); } catch (e) {}
    _rotaIniciada = true;
    mudarAba(inicial, true);
    window.addEventListener('popstate', e => {
      const a = (e.state && e.state.aba) || (location.hash || '').replace('#', '') || 'formulario';
      document.getElementById('modal-mais-overlay')?.classList.remove('show');
      mudarAba(ok(a) ? a : 'formulario', true);
    });
  }

  function abrirMaisMenu() {
    document.getElementById('modal-mais-overlay').classList.add('show');
  }
  function fecharMaisMenu() {
    document.getElementById('modal-mais-overlay').classList.remove('show');
  }
  function mudarAbaMais(tab) {
    fecharMaisMenu();
    mudarAba(tab);
  }

  function selecionarHP(val) {
    const campo = document.getElementById('criar_hp');
    if (campo.value === val) {
      campo.value = '';
      document.getElementById('hp-sim').className = 'hp-btn';
      document.getElementById('hp-nao').className = 'hp-btn';
    } else {
      campo.value = val;
      document.getElementById('hp-sim').className = 'hp-btn' + (val === 'Sim' ? ' ativo-sim' : '');
      document.getElementById('hp-nao').className = 'hp-btn' + (val === 'Não' ? ' ativo-nao' : '');
    }
  }

  function getMovelTexto() {
    const c = document.getElementById('plano_controle').value.trim();
    const p = document.getElementById('plano_pos').value.trim();
    const parts = [];
    if (c) parts.push('CONTROLE: ' + c);
    if (p) parts.push('PÓS: ' + p);
    return parts.join(' / ') || '';
  }

  let cepTimer;
  function onCepInput() {
    let v = document.getElementById('cep').value.replace(/\D/g,'').slice(0,8);
    v = v.replace(/(\d{5})(\d)/,'$1-$2');
    document.getElementById('cep').value = v;
    atualizarProgresso();
    clearTimeout(cepTimer);
    if (v.replace('-','').length === 8)
      cepTimer = setTimeout(() => buscarCep(v.replace('-','')), 600);
  }

  async function buscarCep(cep) {
    const st = document.getElementById('cep-status');
    st.className = 'cep-status show loading'; st.textContent = '⏳ Buscando...';
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = await r.json();
      if (d.erro) { st.className = 'cep-status show erro'; st.textContent = '❌ CEP não encontrado'; return; }
      document.getElementById('rua').value    = d.logradouro || '';
      document.getElementById('bairro').value = d.bairro || '';
      document.getElementById('cidade').value = normalizar(d.localidade || '');
      st.className = 'cep-status show ok'; st.textContent = '✅ Endereço preenchido!';
      atualizarProgresso();
      setTimeout(() => { st.className = 'cep-status'; buscarPreco(); }, 400);
    } catch(e) { st.className = 'cep-status show erro'; st.textContent = '❌ Erro ao buscar CEP'; }
  }

  function limparCampo(id) {
    document.getElementById(id).value = '';
    document.getElementById(id).focus();
    atualizarProgresso();
  }

  const CAMPOS_PROG = ['vendedor','nome','celular','cep','rua','mensalidade'];
  function atualizarProgresso() {
    avisarCPFDuplicado(); // mantém o aviso de CPF repetido em dia (some ao limpar/trocar ficha)
    // A barra de % antiga foi substituída pelo indicador de etapas do
    // wizard — os elementos abaixo podem não existir mais no HTML.
    // Mantido com checagem defensiva caso voltem a existir no futuro.
    const total = CAMPOS_PROG.length;
    const preenchidos = CAMPOS_PROG.filter(id => document.getElementById(id)?.value.trim()).length;
    const pct = Math.round((preenchidos / total) * 100);
    const fill  = document.getElementById('progress-fill');
    const label = document.getElementById('pct-label');
    if (fill)  fill.style.width = pct + '%';
    if (label) label.textContent = pct + '%';
  }

  function mascararData(el) {
    let v = el.value.replace(/\D/g,'').slice(0,8);
    if (v.length >= 5) v = v.slice(0,2)+'/'+v.slice(2,4)+'/'+v.slice(4);
    else if (v.length >= 3) v = v.slice(0,2)+'/'+v.slice(2);
    el.value = v;
  }

  function fazerCheckin() {
    const btn = document.getElementById('btn-checkin');
    if (!navigator.geolocation) { showToast('❌ Geolocalização não suportada','error'); return; }
    btn.innerHTML = '⏳ Obtendo localização...'; btn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      pos => {
        const lat = pos.coords.latitude.toFixed(7);
        const lng = pos.coords.longitude.toFixed(7);
        checkinCoords = { lat, lng };
        const mapUrl = `https://maps.google.com/maps?q=${lat},${lng}&z=17`;
        btn.innerHTML = `✅ Check-in: ${lat}, ${lng}`;
        btn.disabled = false;
        btn.style.background = 'linear-gradient(135deg,#16a34a,#22c55e)';
        showToast('📍 Localização capturada!');
        btn.onclick = () => window.open(mapUrl, '_blank');
      },
      err => {
        btn.innerHTML = '📍 Check-in — Localização do Cliente';
        btn.onclick = fazerCheckin; btn.disabled = false;
        const msgs = { 1:'❌ Permissão negada.', 2:'❌ Posição indisponível.', 3:'❌ Tempo esgotado.' };
        showToast(msgs[err.code] || '❌ Erro de localização.','error');
      },
      { enableHighAccuracy:true, timeout:15000, maximumAge:0 }
    );
  }

  function vl(id) { return document.getElementById(id)?.value.trim() || ''; }
  function fmtData(d) { return (d && d !== '—') ? d : '—'; }

  function setSyncStatus(tipo, msg) {
    const el = document.getElementById('sync-status');
    el.className = 'sync-status show ' + tipo; el.innerHTML = msg;
  }
  function hideSyncStatus() { document.getElementById('sync-status').classList.remove('show'); }

  function gerarTexto() {
    const nascStr    = document.getElementById('nascimento').value;
    const movelTexto = getMovelTexto();
    const statusFicha = session.role === 'admin' ? vl('status') : 'Pendente';

    // ─────────────────────────────────────────────────────────
    // CORREÇÃO: campos de texto livre agora passam por up()
    // (maiúsculas) para garantir que o valor REAL salvo em
    // fichaAtual — usado no texto do WhatsApp, no envio ao
    // Google Sheets e na exportação Excel — fique em maiúsculo,
    // e não só visualmente via CSS text-transform.
    // 'status' e 'criar_hp' ficam de fora porque são valores
    // fixos de select/botão usados em comparações (f.status===
    // 'Instalada', classes de cor, filtros, dashboard etc.) —
    // maiusculá-los quebraria essas comparações.
    // ─────────────────────────────────────────────────────────
    // Em modo de edição (admin corrigindo uma ficha existente), o id,
    // a data de cadastro original e o vendedor "dono" da venda (para
    // efeito de "Minhas Vendas") são preservados — só o CONTEÚDO muda.
    // data_edicao/editado_por registram quem editou e quando (colunas
    // novas no fim da aba Fichas — ver Code.gs).
    fichaAtual = {
      id: modoEdicao ? idEmEdicao : Date.now(),
      data_cadastro: modoEdicao ? (fichaEditOriginal?.data_cadastro || new Date().toLocaleDateString('pt-BR')) : new Date().toLocaleDateString('pt-BR'),
      username_vendedor: modoEdicao ? (fichaEditOriginal?.username_vendedor || session.username) : session.username,
      vendedor: up(vl('vendedor')), status: statusFicha,
      criar_hp: document.getElementById('criar_hp')?.value || '',
      data_instalacao: vl('data_instalacao'),
      contrato: session.role === 'admin' ? up(vl('contrato')) : '',   // só admin preenche (servidor também confere)
      nome: up(vl('nome')), cpf: vl('cpf'), cnpj: vl('cnpj'),
      nascimento: fmtData(nascStr), mae: up(vl('mae')),
      celular: vl('celular'), sms: vl('sms'), email: up(vl('email')),
      rua: up(vl('rua')), numero: up(vl('numero')), complemento: up(vl('complemento')),
      bairro: up(vl('bairro')), cidade: up(vl('cidade')), cep: vl('cep'),
      plano_banda: vl('plano_banda'), plano_mesh: vl('plano_mesh'), plano_controle: vl('plano_controle'),
      plano_pos: vl('plano_pos'), dep_gratis: vl('dep_gratis'), dep_pago: vl('dep_pago'),
      portabilidade: up(vl('portabilidade')),
      plano_movel: up(movelTexto), plano_tv: vl('plano_tv'), ponto_adicional: vl('ponto_adicional'), plano_fixo: vl('plano_fixo'),
      mensalidade: vl('mensalidade'), debito: vl('debito'),
      data_edicao: modoEdicao ? (new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})) : (fichaEditOriginal?.data_edicao || ''),
      editado_por: modoEdicao ? up(session.name) : (fichaEditOriginal?.editado_por || ''),
      periodo: up(vl('periodo')), obs: up(vl('obs')),
      // ── Campos novos (colunas no FIM da aba Fichas — ver COLUNAS_FICHA no Code.gs) ──
      promocao: nomePromo(vl('plano_promo')),
      tel1_whatsapp: vl('celular') ? (vl('tel1_whatsapp') === 'SIM' ? 'SIM' : 'NÃO') : '',
      tel1_sms:      vl('celular') ? (vl('tel1_sms') === 'SIM' ? 'SIM' : 'NÃO') : '',
      tel2_whatsapp: vl('sms') ? (vl('tel2_whatsapp') === 'SIM' ? 'SIM' : 'NÃO') : '',
      tel2_sms:      vl('sms') ? (vl('tel2_sms') === 'SIM' ? 'SIM' : 'NÃO') : '',
      ck_dados_conferidos: up(vl('ck_dados_conferidos')),
      ck_tel_testado:      up(vl('ck_tel_testado')),
      ck_email_testado:    up(vl('ck_email_testado')),
      tecnico_nome: up(vl('tecnico_nome')),
      tecnico_tel:  vl('tecnico_tel'),
      checkin_lat: checkinCoords?.lat || '',
      checkin_lng: checkinCoords?.lng || '',
      checkin_url: checkinCoords ? `https://www.google.com/maps?q=${checkinCoords.lat},${checkinCoords.lng}` : ''
    };

    // Valor Promocional: propositalmente FORA de fichaAtual — não vai para
    // Sheets, localStorage, fila de reenvio nem Excel. Só entra no texto.
    const contratoLine = fichaAtual.contrato ? `\nContrato: ${fichaAtual.contrato}` : '';
    const instLine   = fichaAtual.data_instalacao ? `\nData de Instalacao: ${fichaAtual.data_instalacao}` : '';
    const valorPromo = up(vl('valor_promocional'));
    const promoLine  = valorPromo ? `\nValor 6 Meses: ${valorPromo}` : '';

    const servicosAtivos = [
      { label:'🌐 Banda Larga', val: fichaAtual.plano_banda },
      { label:'🔀 Mesh',        val: fichaAtual.plano_mesh ? fichaAtual.plano_mesh + ' UN' : '' },
      { label:'📱 Controle',    val: fichaAtual.plano_controle },
      { label:'📱 Pós',         val: fichaAtual.plano_pos },
      { label:'🆓 Dep. Grátis', val: fichaAtual.dep_gratis ? fichaAtual.dep_gratis + ' UN' : '' },
      { label:'💰 Dep. Pago',   val: fichaAtual.dep_pago ? fichaAtual.dep_pago + ' UN' : '' },
      { label:'📺 TV',          val: fichaAtual.plano_tv },
      { label:'➕ Ponto Adicional', val: fichaAtual.ponto_adicional ? fichaAtual.ponto_adicional + ' UN' : '' },
      { label:'☎️ Fixo',        val: fichaAtual.plano_fixo },
    ].filter(s => s.val && s.val !== '—');
    const servicosLinhas = servicosAtivos.length
      ? servicosAtivos.map(s => `${s.label}: ${s.val}`).join('\n') : '—';

    // Oferta Natal: só aparece no texto copiado (não vai ao Sheets).
    const promoBfLine = vl('plano_promo') ? '\n🎄 Promoção: ' + nomePromo(vl('plano_promo')) : '';

    const checkinLine = checkinCoords ? `\n📍 Check-in: https://www.google.com/maps?q=${checkinCoords.lat},${checkinCoords.lng}` : '';
    const portabLine  = fichaAtual.portabilidade ? `\nPortabilidade: ${fichaAtual.portabilidade}` : '';
    const flagsTxt = (w, sm) => { const l = []; if (w === 'SIM') l.push('WhatsApp'); if (sm === 'SIM') l.push('SMS'); return l.length ? ' (' + l.join(' + ') + ')' : ''; };
    const smsLine      = fichaAtual.sms ? `\nTel. de Contato 2: ${fichaAtual.sms}${flagsTxt(fichaAtual.tel2_whatsapp, fichaAtual.tel2_sms)}` : '';
    const tecLine      = (fichaAtual.tecnico_nome || fichaAtual.tecnico_tel) ? `\nRecebe o tecnico: ${[fichaAtual.tecnico_nome, fichaAtual.tecnico_tel].filter(Boolean).join(' - ')}` : '';
    // CNPJ só aparece no texto quando preenchido — a maioria das
    // fichas é pessoa física e não deve carregar uma linha vazia.
    const cnpjLine     = fichaAtual.cnpj ? `\nCNPJ: ${fichaAtual.cnpj}` : '';

    const txt =
`FICHA CADASTRAL VENKO
Status: ${fichaAtual.status}
Criar HP: ${fichaAtual.criar_hp || '—'}${contratoLine}${instLine}

DADOS PESSOAIS
Nome: ${fichaAtual.nome}
CPF: ${fichaAtual.cpf}${cnpjLine}
Data de Nascimento: ${fichaAtual.nascimento}
Nome da Mae: ${fichaAtual.mae}
Tel. de Contato: ${fichaAtual.celular}${flagsTxt(fichaAtual.tel1_whatsapp, fichaAtual.tel1_sms)}${smsLine}
E-mail: ${fichaAtual.email}

ENDERECO DE INSTALACAO
📍 Rua: ${fichaAtual.rua}
Numero: ${fichaAtual.numero}
Complemento: ${fichaAtual.complemento}
Bairro: ${fichaAtual.bairro}
Cidade: ${fichaAtual.cidade}
CEP: ${fichaAtual.cep}${tecLine}${checkinLine}

PLANO CONTRATADO
${servicosLinhas}${promoBfLine}${portabLine}
Receita: ${fichaAtual.mensalidade}
Valor do Plano: ${fichaAtual.debito}${promoLine}
Periodo de Instalacao: ${fichaAtual.periodo}${fichaAtual.obs ? '\n\nOBSERVAÇÕES\n' + fichaAtual.obs : ''}`;

    document.getElementById('texto-gerado').textContent = txt;
    document.getElementById('hora-preview').textContent =
      new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    hideSyncStatus();
    const p = document.getElementById('preview');
    p.classList.add('show');
    p.scrollIntoView({behavior:'smooth', block:'start'});
  }

  async function enviarFicha() {
    if (modoEdicao) { await salvarEdicaoFicha(); return; }
    const btn = document.getElementById('btn-enviar');
    gerarTexto();
    if (!fichaAtual) return;

    // Salva localmente primeiro (garantia)
    if (!fichas.find(f => f.id === fichaAtual.id)) {
      fichas.push(fichaAtual);
      salvarFichas();
    }

    btn.innerHTML = '⏳ Enviando...';
    btn.disabled = true;
    setSyncStatus('loading', '⏳ Enviando para o Google Sheets...');

    const ok = await enviarParaSheets(fichaAtual);

    if (ok) {
      // Remove da fila de pendentes se estava lá
      filaReenvio = filaReenvio.filter(f => String(f.id) !== String(fichaAtual.id));
      salvarFila();
      btn.innerHTML = '✅ Enviado!';
      setSyncStatus('ok', '✅ Ficha enviada para o Google Sheets!');
      showToast('✅ Ficha de ' + fichaAtual.nome + ' enviada!');
      atualizarMiniResumo();
      if (typeof window.limparRascunho === 'function') window.limparRascunho();
    } else {
      // Adiciona à fila de reenvio (reenviada automaticamente em seguida)
      if (!filaReenvio.find(f => String(f.id) === String(fichaAtual.id))) {
        filaReenvio.push(fichaAtual);
        salvarFila();
      }
      setSyncStatus('erro',
        '⚠️ Salva no aparelho. Falha ao enviar ao Sheets' + (ultimoErroEnvio ? ' (' + ultimoErroEnvio + ')' : '') + ' — será reenviada automaticamente. ' +
        '<button onclick="reenviarFila(true)" style="background:none;border:none;color:#991b1b;font-weight:700;cursor:pointer;text-decoration:underline;padding:0;font-family:inherit">Reenviar agora</button>'
      );
      showToast('⚠️ Ficha salva — será reenviada automaticamente.', 'warning', 5000);
    }

    setTimeout(() => { btn.innerHTML = '📤 ENVIAR'; btn.disabled = false; }, 3000);
    setTimeout(() => hideSyncStatus(), 8000);
  }

  function copiarTexto() {
    const texto = document.getElementById('texto-gerado').textContent;
    const b = document.getElementById('btn-copiar');
    const done = () => {
      b.textContent = '✅ Copiado!'; b.classList.add('copiado');
      setTimeout(() => { b.textContent = '📋 Copiar texto'; b.classList.remove('copiado'); }, 2500);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(texto).then(done).catch(() => copiarFallback(texto, b));
    } else copiarFallback(texto, b);
  }
  function copiarFallback(texto, btn) {
    const ta = document.createElement('textarea');
    ta.value = texto; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px;';
    document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0,99999);
    try { document.execCommand('copy'); btn.textContent = '✅ Copiado!'; btn.classList.add('copiado'); setTimeout(() => { btn.textContent='📋 Copiar texto'; btn.classList.remove('copiado'); },2500); }
    catch(e) { btn.textContent = '👆 Segure pra copiar'; setTimeout(() => btn.textContent='📋 Copiar texto',3000); }
    document.body.removeChild(ta);
  }

  function limpar() {
    // Sai do modo edição (se estava ativo) antes de limpar os campos —
    // evita que dados de uma ficha antiga fiquem "soltos" no formulário
    // e sejam enviados sem querer como ficha nova.
    modoEdicao = false;
    idEmEdicao = null;
    fichaEditOriginal = null;
    removerBannerEdicao();
    const btnEnviarEl = document.getElementById('btn-enviar');
    if (btnEnviarEl) { btnEnviarEl.innerHTML = '📤 ENVIAR'; btnEnviarEl.disabled = false; }

    document.querySelectorAll('#page-formulario input, #page-formulario select, #page-formulario textarea')
      .forEach(el => el.value = '');
    document.querySelectorAll('#page-formulario .campo-invalido').forEach(el => el.classList.remove('campo-invalido'));
    const cpfMsg = document.getElementById('cpf-msg');
    if (cpfMsg) cpfMsg.style.display = 'none';
    document.querySelectorAll('.pill-btn').forEach(b => b.classList.remove('ativo'));
    ['plano_banda','plano_mesh','plano_controle','plano_pos','plano_tv','plano_fixo'].forEach(id => { const el = document.getElementById(id); if(el) el.value=''; });
    if (session.role === 'admin') {
      document.getElementById('status').value = 'Agendada';
    } else {
      document.getElementById('status').value = 'Pendente';
    }
    document.getElementById('vendedor').value = session.name;
    document.getElementById('preview').classList.remove('show');
    document.getElementById('btn-checkin').innerHTML = '📍 Check-in — Localização do Cliente';
    document.getElementById('btn-checkin').disabled = false;
    document.getElementById('btn-checkin').style.background = '';
    document.getElementById('btn-checkin').style.display = '';
    document.getElementById('btn-checkin').onclick = fazerCheckin;
    document.getElementById('mensalidade').classList.remove('auto-preenchido');
    document.getElementById('debito').classList.remove('auto-preenchido');
    document.getElementById('preco-status').className = 'preco-status';
    hideSyncStatus();
    document.getElementById('cep-status').className = 'cep-status';
    document.getElementById('criar_hp').value = '';
    document.getElementById('hp-sim').className = 'hp-btn';
    document.getElementById('hp-nao').className = 'hp-btn';
    camposAutoPreenchidos.clear();
    sincronizarPromoNatal(null, '', '');
    detalhePreco = [];
    fichaAtual = null; checkinCoords = null;
    atualizarProgresso();
    irParaEtapa(1);
    if (typeof window.limparRascunho === 'function') window.limparRascunho();
    if (typeof window.atualizarBarraPlano === 'function') window.atualizarBarraPlano();
    if (typeof window.atualizarChecklistUI === 'function') window.atualizarChecklistUI();
    window.scrollTo({top:0, behavior:'smooth'});
  }

  // ══════════════════════════════════════════════════════════════
  // LIMPAR FICHA — botão 🗑 ao lado do indicador de etapas, visível
  // em QUALQUER etapa do preenchimento. Só um wrapper com confirmação
  // em cima de limpar(), que já cuida de zerar tudo (campos, pills,
  // modo edição, rascunho) e voltar pra etapa 1.
  //
  // A confirmação só aparece se houver algo digitado — limpar uma
  // ficha já vazia não precisa perguntar nada.
  // ══════════════════════════════════════════════════════════════
  async function limparFichaGeral() {
    const temDados = ['nome','cpf','cnpj','celular','rua','mensalidade','obs'].some(id => vl(id));
    if (temDados && !(await vkConfirm('Os dados não enviados serão perdidos.', { titulo: 'Limpar todos os campos desta ficha?', ok: 'Limpar', perigo: true }))) return;
    limpar();
    showToast('🗑 Ficha limpa', 'info');
  }

  function salvarFichas() {
    localStorage.setItem('fichas', JSON.stringify(fichas));
    atualizarContadores();
    atualizarMiniResumo();
  }

  // ─────────────────────────────────────────────────────────────
  // CORREÇÃO: antes esta função só ADICIONAVA/ATUALIZAVA fichas
  // vindas do Sheets, nunca removia nada localmente — por isso
  // uma ficha excluída pelo admin continuava aparecendo pro
  // vendedor depois de sincronizar. Agora, qualquer ficha local
  // que não veio na lista remota E não está na fila de reenvio
  // (ou seja, já foi sincronizada em algum momento e não existe
  // mais na planilha) é removida do localStorage também.
  //
  // STATUS: fichas antigas que ainda estejam como "Concluída" (na
  // planilha ou guardadas no aparelho) são mostradas como "Instalada".
  // ─────────────────────────────────────────────────────────────
  function mesclarFichas(remotas) {
    const remotoIds    = new Set(remotas.map(f => String(f.id)));
    const pendentesIds = new Set(filaReenvio.map(f => String(f.id)));

    const mapa = new Map();
    fichas.forEach(f => {
      const idStr = String(f.id);
      // mantém a ficha local só se ela ainda existe na planilha
      // ou se ainda está pendente de envio (nunca chegou lá)
      if (remotoIds.has(idStr) || pendentesIds.has(idStr)) {
        mapa.set(idStr, f);
      }
      // caso contrário: foi excluída na planilha -> descarta local também
    });

    remotas.forEach(f => {
      const idStr = String(f.id);
      const local = mapa.get(idStr);
      const statusNorm = (f.status === 'Concluída') ? 'Instalada' : f.status;
      mapa.set(idStr, { ...local, ...f, status: statusNorm, id: local ? local.id : (Number(f.id) || f.id) });
    });

    fichas = Array.from(mapa.values());
    fichas.forEach(f => { if (f.status === 'Concluída') f.status = 'Instalada'; });
    salvarFichas();
  }

  async function atualizarDoSheets(manual) {
    const btn   = document.getElementById('btn-atualizar');
    const icone = document.getElementById('icone-atualizar');
    const texto = document.getElementById('texto-atualizar');
    if (btn.disabled) return;
    btn.disabled = true;
    icone.classList.add('icone-girando');
    if (manual) texto.textContent = 'Atualizando...';
    try {
      // Bootstrap único: fichas + preços + cidades + usuários + faltas + adiantamentos + metas
      const ok = await carregarBootstrap();

      if (ok) {
        renderTabelaMinhas();
        renderTabelaTodas();
        renderDashboard();
        renderMetas();
        renderFaltasAdiantamentos();
        atualizarMiniResumo();
        if (session.role === 'admin') preencherSelectsVendedor();
        if (document.getElementById('page-usuarios')?.classList.contains('active')) renderUsuarios();
        if (manual) showToast('✅ Dados atualizados!');
      } else if (manual) {
        showToast('⚠️ Não foi possível atualizar agora.', 'warning');
      }

      // Aproveita para tentar reenviar filas pendentes
      if (filaReenvio.length > 0) reenviarFila();
      if (filaFaltas.length > 0) reenviarFilaFaltas();
      if (filaAdiantamentos.length > 0) reenviarFilaAdiantamentos();
    } catch (err) {
      if (manual) showToast('⚠️ Falha ao buscar do Google Sheets.', 'warning');
    } finally {
      btn.disabled = false;
      icone.classList.remove('icone-girando');
      texto.textContent = 'Atualizar';
    }
  }

  function atualizarContadores() {
    const minhas = fichas.filter(f => session.role==='admin' || f.username_vendedor===session.username);
    document.getElementById('badge-minhas').textContent = minhas.length;
    document.getElementById('badge-todas').textContent  = fichas.length;
  }

  // Abre a edição da ficha (admin) já no campo Contrato — usa o mesmo caminho seguro do ✏️.
  function editarContrato(id) {
    editarFichaAdmin(id);
    setTimeout(() => {
      const c = document.getElementById('contrato');
      if (c) { try { c.scrollIntoView({ block: 'center' }); } catch (e) {} c.focus(); }
    }, 450);
  }

  function filtrar(status, ctx, btn) {
    if (ctx === 'minhas') { filtroMinhas = status; renderTabelaMinhas(); }
    else { filtroTodas = status; renderTabelaTodas(); }
    btn.closest('.filtros').querySelectorAll('.filtro-btn').forEach(b => b.classList.remove('ativo'));
    btn.classList.add('ativo');
  }

  // ─────────────────────────────────────────────────────────────
  // CORREÇÃO DA BUSCA: antes, ao digitar um NOME (ex.: "mateus"),
  // a versão "só números" da busca ficava vazia (""), e
  // "qualquer texto".includes("") é sempre true — então o filtro
  // de CPF/CNPJ deixava passar TODAS as fichas e a busca por nome
  // parecia não funcionar. Agora CPF/CNPJ só entram na comparação
  // quando a busca tem pelo menos um dígito.
  // ─────────────────────────────────────────────────────────────
  function renderTabelaMinhas() {
    const busca = (document.getElementById('busca-minhas')?.value||'').toLowerCase().trim();
    const buscaNum = busca.replace(/\D/g,'');
    let lista = fichas.filter(f => session.role==='admin' || f.username_vendedor===session.username);
    if (filtroMinhas !== 'todos') lista = lista.filter(f => f.status === filtroMinhas);
    if (busca) lista = lista.filter(f =>
      (f.nome||'').toLowerCase().includes(busca) ||
      (buscaNum && (f.cpf||'').replace(/\D/g,'').includes(buscaNum)) ||
      (buscaNum && (f.cnpj||'').replace(/\D/g,'').includes(buscaNum))
    );
    document.getElementById('badge-minhas').textContent = lista.length;
    const agora = new Date();
    const meses = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
    const doMes = lista.filter(f => { const d = parseDataCadastro(f.data_cadastro); return d && d.getFullYear() === agora.getFullYear() && d.getMonth() === agora.getMonth(); }).length;
    const cab = document.getElementById('minhas-cabecalho');
    if (cab) cab.textContent = `${meses[agora.getMonth()]} · ${doMes} ${doMes === 1 ? 'ficha' : 'fichas'}`;
    renderTabela(lista, 'tabela-minhas', false);
  }

  function renderTabelaTodas() {
    const busca = (document.getElementById('busca-todas')?.value||'').toLowerCase().trim();
    const buscaNum = busca.replace(/\D/g,'');
    let lista = [...fichas];
    // Filtros rápidos do admin (contagem sempre sobre todas as fichas, sem a busca)
    const semData = f => f.status === 'Agendada' && !String(f.data_instalacao || '').trim();
    const semContrato = f => f.status !== 'Cancelada' && !String(f.contrato || '').trim();
    const nSD = document.getElementById('n-semdata'), nSC = document.getElementById('n-semcontrato');
    if (nSD) nSD.textContent = fichas.filter(semData).length;
    if (nSC) nSC.textContent = fichas.filter(semContrato).length;
    if (filtroTodas === '__semdata') lista = lista.filter(semData);
    else if (filtroTodas === '__semcontrato') lista = lista.filter(semContrato);
    else if (filtroTodas !== 'todos') lista = lista.filter(f => f.status === filtroTodas);
    if (busca) lista = lista.filter(f =>
      (f.nome||'').toLowerCase().includes(busca) ||
      (buscaNum && (f.cpf||'').replace(/\D/g,'').includes(buscaNum)) ||
      (buscaNum && (f.cnpj||'').replace(/\D/g,'').includes(buscaNum)) ||
      (f.vendedor||'').toLowerCase().includes(busca)
    );
    document.getElementById('badge-todas').textContent = fichas.length;
    renderTabela(lista, 'tabela-todas', session.role==='admin');
  }

  function renderTabela(lista, containerId, isAdmin) {
    const wrap = document.getElementById(containerId);
    if (fichas.length === 0) {
      wrap.innerHTML = `<div class="empty-state"><div class="icon">📭</div><p>Nenhuma ficha salva ainda.</p></div>`;
      return;
    }
    if (lista.length === 0) {
      wrap.innerHTML = `<div class="empty-state"><div class="icon">🔍</div><p>Nenhuma ficha encontrada.</p></div>`;
      return;
    }
    // Apenas administradores podem excluir — a exclusão é
    // definitiva e remove a linha direto da planilha do Sheets.
    const podeExcluir = session.role === 'admin';
    // ORDEM: sempre da ficha mais nova para a mais antiga, pelo id
    // (que é a data/hora do cadastro). Antes a ordem dependia da ordem
    // em que as fichas foram parar no aparelho e podia ficar embaralhada.
    const rows = lista.slice().sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0)).map((f, i) => {
      const ckVals = [f.ck_dados_conferidos, f.ck_tel_testado, f.ck_email_testado];
      const ckRespondido = ckVals.some(Boolean) || f.tecnico_nome || f.tecnico_tel;
      const ckNao = ckVals.filter(v => v === 'NÃO').length;
      const ckCell = !ckRespondido ? '<span style="color:#c0c8d0">—</span>'
        : `<button class="btn-regerar" onclick="abrirDetalheChecklist(${f.id})" title="Ver checklist">${ckNao ? '⚠️ ' + ckNao + ' NÃO' : '✅ OK'}</button>`;
      const localCell = f.checkin_url ? `<a href="${f.checkin_url}" target="_blank">📍 Ver</a>` : '<span style="color:#c0c8d0">—</span>';
      const movelCell = [
        f.plano_controle ? '<span style="color:#1d4ed8">C:</span> '+f.plano_controle : '',
        f.plano_pos ? '<span style="color:#7e22ce">P:</span> '+f.plano_pos : '',
        f.portabilidade ? '<span style="color:#000000">↔</span> '+f.portabilidade : ''
      ].filter(Boolean).join('<br>') || '—';

      const resumoPlano = [
        f.plano_banda ? f.plano_banda + (f.plano_mesh ? ' + Mesh ' + f.plano_mesh : '') : '',
        f.plano_pos ? 'Pós ' + f.plano_pos : '',
        f.plano_controle ? 'Controle ' + f.plano_controle : '',
        f.plano_tv ? 'TV ' + f.plano_tv : ''
      ].filter(Boolean).join(' + ');

      const statusCell = isAdmin
        ? `<select class="status-select" onchange="alterarStatus(${f.id},this.value,this)">
            ${['Agendada','Instalada','Pendente','Cancelada'].map(s =>
              `<option value="${s}"${f.status===s?' selected':''}>${s}</option>`
            ).join('')}
           </select>`
        : (() => {
            const cls = {Agendada:'status-agendada',Instalada:'status-concluida',Cancelada:'status-cancelada',Pendente:'status-pendente'}[f.status]||'';
            return cls ? `<span class="status-pill ${cls}">${f.status}</span>` : '—';
          })();

      return `<tr>
        <td data-l="#">${lista.length - i}</td>
        <td class="td-nome" data-l="Nome">${f.nome}</td>
        <td class="td-resumo" data-l="Plano">${agEsc(resumoPlano) || '—'}</td>
        ${isAdmin ? `<td data-l="Vendedor">${f.vendedor||'—'}</td>` : ''}
        <td data-l="Telefone">${f.celular}${f.tel1_whatsapp === 'SIM' ? ' 💬' : ''}${f.tel1_sms === 'SIM' ? ' ✉️' : ''}</td>
        <td data-l="Cidade">${f.cidade}</td>
        <td class="td-plano" data-l="Banda larga">${f.plano_banda||'—'}${f.plano_mesh ? ' + Mesh '+f.plano_mesh : ''}</td>
        <td class="td-plano" data-l="Móvel">${movelCell}</td>
        <td class="td-plano" data-l="TV">${f.plano_tv||'—'}</td>
        <td class="td-valor" data-l="Receita">${f.mensalidade}</td>
        <td data-l="Instalação">${isAdmin
          ? `<input type="text" class="input-data-inst" value="${f.data_instalacao || ''}" placeholder="DD/MM/AAAA" maxlength="10" inputmode="numeric"
               oninput="mascararData(this)" onchange="salvarDataInstalacao(${f.id}, this)"
               onkeydown="if(event.key==='Enter'){this.blur();}" aria-label="Data de instalação de ${(f.nome || '').replace(/"/g,'')}">
             <div style="margin-top:4px;">${periodoSelectHtml(f)}</div>`
          : ([f.data_instalacao, f.periodo].filter(Boolean).join(' • ') || '—')}</td>
        <td data-l="Status">${statusCell}</td>
        <td class="td-local" data-l="Local">${localCell}</td>
        ${isAdmin ? `<td data-l="Contrato"><button type="button" class="btn-contrato${f.contrato ? ' tem' : ''}" onclick="editarContrato(${f.id})" title="${f.contrato ? 'Editar contrato' : 'Adicionar contrato'}">${f.contrato ? agEsc(f.contrato) : '+ Adicionar'}</button></td>` : ''}
        ${isAdmin ? `<td data-l="Checklist">${ckCell}</td>` : ''}
        <td data-l="Cadastro">${f.data_cadastro}</td>
        <td style="white-space:nowrap" data-l="Ações">
          ${isAdmin
            ? `<button class="btn-regerar" onclick="editarFichaAdmin(${f.id})" title="Editar ficha (salva na mesma linha da planilha)">✏️</button>
               ${podeExcluir ? `<button class="btn-del" onclick="deletar(${f.id})" title="Excluir da planilha">✕</button>` : ''}`
            : `<button class="btn-regerar" onclick="reGerarFicha(${f.id})" title="Reenviar / duplicar ficha">↩</button>`
          }
        </td>
      </tr>`;
    }).join('');

    wrap.innerHTML = `<div class="tabela-wrap"><table>
      <thead><tr>
        <th>#</th><th>Nome</th>${isAdmin ? '<th>Vendedor</th>' : ''}
        <th>Tel. Contato</th><th>Cidade</th><th>🌐 Banda</th><th>📱 Móvel</th>
        <th>📺 TV</th><th>Valor</th><th>Instalação</th>
        <th>Status</th><th>Local</th>${isAdmin ? '<th>Contrato</th><th>Checklist</th>' : ''}<th>Data</th><th></th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
    // Campos sem valor (—) ganham a classe 'vazio' — o CSS esconde no modo cartão (celular).
    wrap.querySelectorAll('td[data-l]').forEach(td => { if (td.textContent.trim() === '—') td.classList.add('vazio'); });
  }

  // Antes o status só mudava no aparelho (e voltava ao valor antigo no
  // próximo "Atualizar"). Agora grava na planilha (action=atualizarStatus
  // no Code.gs — só a coluna STATUS daquela linha). Se falhar, o seletor
  // volta ao status anterior.
  async function alterarStatus(id, novoStatus, selectEl) {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem alterar o status.', 'warning'); return; }
    const idx = fichas.findIndex(f => String(f.id) === String(id));
    if (idx < 0) return;
    const anterior = fichas[idx].status;
    if (novoStatus === anterior) return;

    if (selectEl) selectEl.disabled = true;

    try {
      const params = new URLSearchParams();
      params.append('action', 'atualizarStatus');
      params.append('editor_username', session.username);
      params.append('id', String(id));
      params.append('novo_status', novoStatus);
      params.append('token', session.token || '');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeout);
      const dados = await resp.json();

      if (dados && dados.status === 'ok') {
        fichas[idx].status = novoStatus;
        salvarFichas();
        showToast(`✅ Status atualizado: ${novoStatus}`);
        renderDashboard();
      } else {
        throw new Error((dados && dados.msg) || 'Não foi possível salvar o status.');
      }
    } catch (err) {
      if (selectEl) selectEl.value = anterior;
      showToast('❌ ' + (err.message || 'Falha de conexão ao salvar o status.'), 'error', 4500);
    } finally {
      if (selectEl) selectEl.disabled = false;
    }
  }

  // ─────────────────────────────────────────────────────────────
  // DATA DE INSTALAÇÃO direto na lista (só admin) — grava APENAS a
  // coluna DATA_INSTALACAO daquela linha na planilha (action=
  // atualizarDataInstalacao no Code.gs): não abre o formulário e não
  // cria linha nova. Salva ao sair do campo ou ao apertar Enter.
  // Campo vazio apaga a data.
  // ─────────────────────────────────────────────────────────────
  // Salva DATA e/ou PERÍODO da instalação (mesma chamada ao servidor).
  // Pode ser disparado pelo campo de data ou pelo seletor de período: o
  // código acha os dois dentro do mesmo cartão/célula e só manda o que mudou.
  async function salvarAgendamento(id, origem) {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem definir a data de instalação.', 'warning'); return; }

    const idx = fichas.findIndex(f => String(f.id) === String(id));
    if (idx < 0) return;
    const box = origem.closest('.ag-acoes, td') || origem.parentElement;
    const inpData = box.querySelector('.input-data-inst');
    const selPer  = box.querySelector('.select-periodo-inst');
    const dataAnt = fichas[idx].data_instalacao || '';
    const perAnt  = fichas[idx].periodo || '';
    const dataNova = inpData ? inpData.value.trim() : dataAnt;
    const perNovo  = selPer ? selPer.value : perAnt;
    const mudouData = dataNova !== dataAnt, mudouPer = perNovo !== perAnt;
    if (!mudouData && !mudouPer) return;

    if (mudouData && dataNova && (dataNova.length !== 10 || !parseDataBR(dataNova))) {
      showToast('⚠️ Data inválida — use DD/MM/AAAA', 'warning');
      if (inpData) inpData.value = dataAnt;
      return;
    }

    [inpData, selPer].forEach(e => { if (e) { e.disabled = true; e.classList.remove('salvo', 'erro'); } });

    try {
      const params = new URLSearchParams();
      params.append('action', 'atualizarDataInstalacao');
      params.append('editor_username', session.username);
      params.append('id', String(id));
      params.append('data_instalacao', dataNova);
      if (mudouPer) params.append('periodo', perNovo);
      params.append('token', session.token || '');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeout);
      const dados = await resp.json();

      if (dados && dados.status === 'ok') {
        fichas[idx].data_instalacao = dataNova;
        if (mudouPer) fichas[idx].periodo = perNovo;
        salvarFichas();
        const marca = origem.classList;
        marca.add('salvo');
        setTimeout(() => marca.remove('salvo'), 2500);
        showToast(mudouPer && !mudouData ? '🕘 Período de instalação salvo!'
                : (dataNova ? '📅 Agendamento salvo!' : '📅 Data de instalação removida.'));
        if (document.getElementById('page-agenda')?.classList.contains('active')) renderAgenda();
      } else {
        throw new Error((dados && dados.msg) || 'Não foi possível salvar.');
      }
    } catch (err) {
      if (inpData) inpData.value = dataAnt;
      if (selPer) selPer.value = perAnt;
      origem.classList.add('erro');
      setTimeout(() => origem.classList.remove('erro'), 3000);
      showToast('❌ ' + (err.message || 'Falha de conexão ao salvar.'), 'error', 4500);
    } finally {
      [inpData, selPer].forEach(e => { if (e) e.disabled = false; });
    }
  }
  function salvarDataInstalacao(id, el)    { return salvarAgendamento(id, el); }
  function salvarPeriodoInstalacao(id, el) { return salvarAgendamento(id, el); }

  // ─────────────────────────────────────────────────────────────
  // EXCLUSÃO DEFINITIVA — remove a linha na planilha do Google
  // Sheets (via action=deletar no Apps Script) e, em caso de
  // sucesso, remove também do localStorage deste dispositivo.
  // Como o próximo sync (atualizarDoSheets -> mesclarFichas) não
  // vai mais encontrar essa ficha na planilha, ela desaparece
  // automaticamente de "Minhas Vendas" e "Desempenho" para o
  // vendedor também, sem que ele precise fazer nada.
  // ─────────────────────────────────────────────────────────────
  async function deletar(id) {
    if (session.role !== 'admin') {
      showToast('⚠️ Apenas administradores podem excluir fichas.', 'warning');
      return;
    }
    if (!(await vkConfirm('Ela será removida da planilha para TODOS os usuários. Esta ação não pode ser desfeita.', { titulo: 'Excluir esta ficha?', ok: 'Excluir', perigo: true }))) return;

    showToast('🗑 Excluindo da planilha...', 'info', 2500);

    try {
      const dados = await apiPost('deletar', { id });

      if (dados.status === 'ok') {
        fichas = fichas.filter(f => String(f.id) !== String(id));
        salvarFichas();
        renderTabelaMinhas();
        renderTabelaTodas();
        renderDashboard();
        showToast('🗑 Ficha excluída da planilha com sucesso!');
      } else {
        showToast('❌ ' + (dados.msg || 'Não foi possível excluir a ficha.'), 'error');
      }
    } catch (err) {
      showToast('❌ Falha de conexão ao excluir. Tente novamente.', 'error');
    }
  }

  // Detalhe do checklist de uma ficha (admin): respostas, quem recebe o técnico e Whats/SMS dos telefones.
  function abrirDetalheChecklist(id) {
    const f = fichas.find(x => String(x.id) === String(id));
    if (!f) return;
    let ov = document.getElementById('modal-ck-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'modal-ck-overlay';
      ov.className = 'modal-wpp-overlay';
      ov.onclick = () => ov.classList.remove('show');
      document.body.appendChild(ov);
    }
    const resp = v => v === 'SIM' ? '✅ SIM' : v === 'NÃO' ? '⚠️ NÃO' : '—';
    const flags = (w, sm) => [w === 'SIM' ? '💬 WhatsApp' : '', sm === 'SIM' ? '✉️ SMS' : ''].filter(Boolean).join(' · ') || 'nenhum marcado';
    const linha = (r, v) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:.8rem;padding:6px 0;border-bottom:1px dashed #e5e5e5;text-align:left;"><span>${r}</span><strong style="text-align:right;">${v}</strong></div>`;
    ov.innerHTML = `<div class="modal-wpp" onclick="event.stopPropagation()">
      <h3>Checklist — ${agEsc(f.nome || '—')}</h3>
      ${linha('Conferiu nome, CPF e telefone?', resp(f.ck_dados_conferidos))}
      ${linha('Telefone recebe SMS e ligação (testou)?', resp(f.ck_tel_testado))}
      ${linha('E-mail válido (testou)?', resp(f.ck_email_testado))}
      ${linha('Recebe o técnico', agEsc([f.tecnico_nome, f.tecnico_tel].filter(Boolean).join(' — ') || '—'))}
      ${linha('Tel. de Contato ' + agEsc(f.celular || ''), flags(f.tel1_whatsapp, f.tel1_sms))}
      ${f.sms ? linha('Tel. de Contato 2 ' + agEsc(f.sms), flags(f.tel2_whatsapp, f.tel2_sms)) : ''}
      <button class="btn-wpp-cancelar" style="margin-top:12px;" onclick="document.getElementById('modal-ck-overlay').classList.remove('show')">Fechar</button>
    </div>`;
    ov.classList.add('show');
  }

  function reGerarFicha(id) {
    const f = fichas.find(x => x.id === id);
    if (!f) return;
    // Garante que não sobrou modo edição ligado de uma ação anterior —
    // este fluxo é o antigo "reenviar/duplicar", não uma edição real.
    modoEdicao = false; idEmEdicao = null; fichaEditOriginal = null;
    removerBannerEdicao();
    const btnCk = document.getElementById('btn-checkin');
    if (btnCk) btnCk.style.display = '';
    fichaAtual = f;
    checkinCoords = f.checkin_lat ? { lat: f.checkin_lat, lng: f.checkin_lng } : null;
    const map = ['vendedor','status','data_instalacao','contrato','nome','cpf','cnpj','celular','sms','email','mae','rua','numero','complemento','bairro','cidade','cep','plano_banda','plano_mesh','plano_controle','plano_pos','dep_gratis','dep_pago','portabilidade','plano_tv','ponto_adicional','plano_fixo','mensalidade','debito','periodo','obs','tel1_whatsapp','tel1_sms','tel2_whatsapp','tel2_sms'];
    map.forEach(k => {
      const el = document.getElementById(k);
      if (!el) return;
      if ((k === 'status' || k === 'data_instalacao' || k === 'contrato') && session.role !== 'admin') return;
      if (k === 'periodo') garantirOpcaoPeriodo(f[k]);
      el.value = f[k]||'';
    });
    document.getElementById('criar_hp').value = f.criar_hp||'';
    document.getElementById('hp-sim').className = 'hp-btn' + (f.criar_hp==='Sim' ? ' ativo-sim' : '');
    document.getElementById('hp-nao').className = 'hp-btn' + (f.criar_hp==='Não' ? ' ativo-nao' : '');
    restaurarPill('plano_banda',    'pills-banda');
    restaurarMesh();
    restaurarPill('plano_controle', 'pills-controle');
    restaurarPill('plano_pos',      'pills-pos');
    restaurarPill('plano_tv',       'pills-tv');
    restaurarPill('plano_fixo',     'pills-fixo');
    restaurarPromoDaFicha(f);
    if (typeof window.zerarChecklist === 'function') window.zerarChecklist();   // venda nova = checklist novo
    mudarAba('formulario');
    irParaEtapa(1);
    if (typeof window.atualizarBarraPlano === 'function') window.atualizarBarraPlano();
    setTimeout(() => gerarTexto(), 100);
  }

  // ══════════════════════════════════════════════════════════════
  // FILTRO DE PERÍODO DO DASHBOARD
  // ══════════════════════════════════════════════════════════════
  let filtroPeriodo = 'mes';           // 'hoje' | '7dias' | 'mes' | 'total' | 'custom'
  let periodoCustomDe  = null;           // Date (00:00) quando filtroPeriodo === 'custom'
  let periodoCustomAte = null;           // Date (23:59:59) quando filtroPeriodo === 'custom'

  // data_cadastro é salvo como "DD/MM/AAAA" (toLocaleDateString('pt-BR')).
  //
  // CORREÇÃO: o Apps Script (Code.gs) foi atualizado para usar
  // getDisplayValues() ao ler as abas Fichas/FALTAS/ADIANTAMENTOS,
  // então data_cadastro deve chegar sempre como texto "DD/MM/AAAA".
  // Esta função foi deixada tolerante mesmo assim, como rede de
  // segurança: se algum dia a planilha (ou uma versão antiga do
  // Apps Script) devolver a data serializada em ISO
  // ("2026-07-24T03:00:00.000Z", por causa de Date virando string
  // no JSON.stringify), o filtro de período do dashboard (Hoje /
  // 7 dias / Este mês / Personalizado) continua funcionando em vez
  // de simplesmente não encontrar nenhuma ficha e cair sempre no
  // "Total".
  function parseDataCadastro(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (!s) return null;

    // Formato ISO (ex: "2026-07-24T03:00:00.000Z" ou "2026-07-24")
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      if (isNaN(d.getTime())) return null;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    }

    // Formato esperado DD/MM/AAAA
    const p = s.split('/');
    if (p.length !== 3) return null;
    const d = parseInt(p[0], 10), m = parseInt(p[1], 10), y = parseInt(p[2], 10);
    if (!d || !m || !y) return null;
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }

  function inicioDoDia(date) {
    const d = new Date(date);
    d.setHours(0,0,0,0);
    return d;
  }
  function fimDoDia(date) {
    const d = new Date(date);
    d.setHours(23,59,59,999);
    return d;
  }

  // Retorna { inicio, fim } (ambos Date, inclusivos) para o período
  // atualmente selecionado no dashboard, ou null para "total" (sem filtro).
  function getRangePeriodoAtual() {
    const hoje = new Date();
    if (filtroPeriodo === 'hoje') {
      return { inicio: inicioDoDia(hoje), fim: fimDoDia(hoje) };
    }
    if (filtroPeriodo === '7dias') {
      const inicio = inicioDoDia(new Date(hoje.getTime() - 6*24*60*60*1000)); // hoje + 6 dias atrás = 7 dias
      return { inicio, fim: fimDoDia(hoje) };
    }
    if (filtroPeriodo === 'mes') {
      const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1, 0,0,0,0);
      return { inicio, fim: fimDoDia(hoje) };
    }
    if (filtroPeriodo === 'custom' && periodoCustomDe && periodoCustomAte) {
      return { inicio: inicioDoDia(periodoCustomDe), fim: fimDoDia(periodoCustomAte) };
    }
    return null; // total
  }

  // Dado um range { inicio, fim }, devolve o range imediatamente anterior
  // com a MESMA duração — usado para calcular a comparação (↑/↓ vs período anterior).
  function getRangeAnterior(range) {
    // "Este mês": compara com os mesmos dias do mês passado (1º até o mesmo dia)
    if (filtroPeriodo === 'mes') {
      const ini = new Date(range.inicio.getFullYear(), range.inicio.getMonth() - 1, 1, 0, 0, 0, 0);
      const ultimo = new Date(range.inicio.getFullYear(), range.inicio.getMonth(), 0).getDate();
      const dia = Math.min(range.fim.getDate(), ultimo);
      return { inicio: ini, fim: new Date(ini.getFullYear(), ini.getMonth(), dia, 23, 59, 59, 999) };
    }
    const duracaoMs = range.fim.getTime() - range.inicio.getTime();
    const fimAnterior = new Date(range.inicio.getTime() - 1); // 1ms antes do início atual
    const inicioAnterior = new Date(fimAnterior.getTime() - duracaoMs);
    return { inicio: inicioAnterior, fim: fimAnterior };
  }

  function filtrarFichasPorRange(lista, range) {
    if (!range) return lista; // 'total' -> sem filtro
    return lista.filter(f => {
      const d = parseDataCadastro(f.data_cadastro);
      if (!d) return false;
      return d >= range.inicio && d <= range.fim;
    });
  }

  function selecionarPeriodo(periodo) {
    filtroPeriodo = periodo;
    document.querySelectorAll('.periodo-btn').forEach(b => b.classList.toggle('ativo', b.dataset.periodo === periodo));
    document.querySelectorAll('.periodo-custom').forEach(el => el.classList.toggle('show', periodo === 'custom'));
    if (periodo !== 'custom' || (periodoCustomDe && periodoCustomAte)) {
      renderDashboard();
      if (document.getElementById('page-painel')?.classList.contains('active')) renderPainel();
    }
  }


  // ─────────────────────────────────────────────────────────────
  // AGENDA DE INSTALAÇÕES — fichas "Agendada" agrupadas por dia e
  // período. Admin vê todas e muda a data direto na linha (usa o
  // mesmo salvarDataInstalacao da lista); vendedor vê só as dele,
  // sem editar. Fichas Agendadas sem data aparecem no topo.
  // ─────────────────────────────────────────────────────────────
  const AGENDA_PERIODOS = ['08:00-12:00', '13:00-16:00', '16:00-19:00'];

  // <select> do período (admin) — as 3 janelas atuais. Se a ficha tem um período
  // ANTIGO (12:00-15:00, 15:00-18:00, INTEGRAL), ele aparece como opção extra
  // "(antigo)" para não ser apagado sem querer.
  function periodoSelectHtml(f) {
    const atual = f.periodo || '';
    const ops = AGENDA_PERIODOS.slice();
    let antigo = '';
    if (atual && !ops.includes(atual)) antigo = `<option value="${agEsc(atual)}" selected>${agEsc(atual === 'INTEGRAL' ? 'Integral' : atual)} (antigo)</option>`;
    return `<select class="select-periodo-inst" onchange="salvarPeriodoInstalacao(${Number(f.id) || `'${agEsc(f.id)}'`}, this)" aria-label="Período de instalação de ${agEsc(f.nome)}">
      <option value=""${atual ? '' : ' selected'}>Período…</option>
      ${ops.map(o => `<option value="${o}"${o === atual ? ' selected' : ''}>${o}</option>`).join('')}${antigo}
    </select>`;
  }

  // Garante que o <select> do formulário tenha o período da ficha (inclusive um antigo).
  function garantirOpcaoPeriodo(valor) {
    const sel = document.getElementById('periodo');
    if (!sel || !valor) return;
    if (![...sel.options].some(o => o.value === valor)) {
      const o = document.createElement('option');
      o.value = valor; o.textContent = (valor === 'INTEGRAL' ? 'Integral' : valor) + ' (antigo)';
      sel.appendChild(o);
    }
  }

  function agEsc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // Dia selecionado na Agenda: 'atraso' | 'semdata' | 'depois' | timestamp do dia (texto). null = hoje.
  let agendaSel = null;
  function agendaSelecionar(k) { agendaSel = k; renderAgenda(); }

  function agHora(p) {
    const m = /^(\d\d):\d\d-(\d\d):\d\d$/.exec(p || '');
    if (m) return m[1] + 'h às ' + m[2] + 'h';
    return p === 'INTEGRAL' ? 'Integral' : (p || 'Sem período');
  }
  const agSoDigitos = t => String(t == null ? '' : t).replace(/\D/g, '');

  function agCard(f, isAdmin, mostrarData) {
    const rua = [f.rua && (f.rua + (f.numero ? ', ' + f.numero : '')), f.complemento].filter(Boolean).join(', ');
    const onde = [rua, f.bairro, f.cidade].filter(Boolean).join(' · ');
    const tec  = [f.tecnico_nome, f.tecnico_tel].filter(Boolean).join(', ');
    const topo = [mostrarData ? f.data_instalacao : '', agHora(f.periodo)].filter(Boolean).join(' · ');
    const tel  = agSoDigitos(f.celular);
    const destino = [f.rua, f.numero, f.bairro, f.cidade].filter(Boolean).join(', ');
    const botoes = `<div class="ag-bt">
        ${tel ? `<a class="ag-b" href="tel:${tel}">Ligar</a>` : `<span class="ag-b off">Ligar</span>`}
        ${tel ? `<a class="ag-b" href="https://wa.me/55${tel}" target="_blank" rel="noopener">WhatsApp</a>` : `<span class="ag-b off">WhatsApp</span>`}
        ${destino ? `<a class="ag-b rota" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}" target="_blank" rel="noopener">Rota</a>` : `<span class="ag-b off">Rota</span>`}
      </div>`;
    const campo = isAdmin
      ? `<input type="text" class="input-data-inst" value="${agEsc(f.data_instalacao)}" placeholder="DD/MM/AAAA" maxlength="10" inputmode="numeric"
           oninput="mascararData(this)" onchange="salvarDataInstalacao(${Number(f.id) || `'${agEsc(f.id)}'`}, this)"
           onkeydown="if(event.key==='Enter'){this.blur();}" aria-label="Data de instalação de ${agEsc(f.nome)}">
         ${periodoSelectHtml(f)}`
      : '';
    return `<div class="ag-card">
      <div class="ag-top"><span class="ag-hora">${agEsc(topo)}</span><span class="status-pill status-agendada">Agendada</span></div>
      <div class="ag-nome">${agEsc(f.nome)}</div>
      ${onde ? `<div class="ag-end">${agEsc(onde)}</div>` : ''}
      ${tec ? `<div class="ag-sub">Quem recebe: ${agEsc(tec)}</div>` : ''}
      ${isAdmin && f.vendedor ? `<div class="ag-sub">Vendedor: ${agEsc(f.vendedor)}</div>` : ''}
      ${botoes}
      ${campo ? `<div class="ag-acoes">${campo}</div>` : ''}
    </div>`;
  }

  function renderAgenda() {
    const box = document.getElementById('agenda-lista');
    if (!box) return;
    const isAdmin = session.role === 'admin';
    const lista = fichas.filter(f => f.status === 'Agendada');
    document.getElementById('badge-agenda').textContent = lista.length;
    const sub = document.getElementById('agenda-sub');

    if (!lista.length) {
      if (sub) sub.textContent = 'Nenhuma instalação agendada';
      box.innerHTML = '<div class="ag-vazio">Nenhuma instalação agendada.</div>';
      return;
    }

    const DIA = 86400000;
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const h0 = hoje.getTime();
    const atraso = [], semData = [], depois = [], porDia = new Map();
    lista.forEach(f => {
      const d = parseDataBR(f.data_instalacao);
      if (!d) { semData.push(f); return; }
      const t = d.getTime();
      if (t < h0) atraso.push(f);
      else if (t > h0 + 6 * DIA) depois.push(f);
      else { if (!porDia.has(t)) porDia.set(t, []); porDia.get(t).push(f); }
    });

    const sel = agendaSel || String(h0);
    const chips = [];
    const chip = (k, topo, meio, n, extra) => chips.push(
      `<button type="button" class="ag-chip${sel === k ? ' ativo' : ''}${extra || ''}" aria-pressed="${sel === k}" onclick="agendaSelecionar('${k}')"><span>${topo}</span><b>${meio}</b><span>${n}</span></button>`);
    if (atraso.length)  chip('atraso', 'Atraso', '!', atraso.length, ' alerta');
    if (semData.length) chip('semdata', 'Sem', '—', semData.length, ' alerta');
    const dowCurto = d => d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    for (let i = 0; i < 7; i++) {
      const d = new Date(h0 + i * DIA);
      const n = (porDia.get(d.getTime()) || []).length;
      chip(String(d.getTime()), i === 0 ? 'Hoje' : agEsc(dowCurto(d)), d.getDate(), n);
    }
    if (depois.length) chip('depois', 'Depois', '›', depois.length);

    let titulo = '', cartoes = '', mostrarData = false, grupos = [];
    const doDia = arr => {
      const g = AGENDA_PERIODOS.map(p => [agHora(p), arr.filter(f => f.periodo === p)]);
      const outros = arr.filter(f => !AGENDA_PERIODOS.includes(f.periodo));
      [...new Set(outros.map(f => f.periodo).filter(Boolean))].forEach(pa => g.push([agHora(pa) + ' (antigo)', outros.filter(f => f.periodo === pa)]));
      const semP = outros.filter(f => !f.periodo);
      if (semP.length) g.push(['Sem período definido', semP]);
      return g.filter(([, x]) => x.length);
    };
    const porData = arr => arr.slice().sort((x, y) => (parseDataBR(x.data_instalacao) || 0) - (parseDataBR(y.data_instalacao) || 0));

    if (sel === 'atraso')      { titulo = 'Atrasadas'; mostrarData = true; grupos = [['Data da instalação já passou · ' + atraso.length, porData(atraso)]]; }
    else if (sel === 'semdata'){ titulo = 'Sem data'; grupos = [['Sem data definida · ' + semData.length, semData]]; }
    else if (sel === 'depois') { titulo = 'Mais adiante'; mostrarData = true; grupos = [['Depois dos próximos 7 dias · ' + depois.length, porData(depois)]]; }
    else {
      const arr = porDia.get(Number(sel)) || [];
      const d = new Date(Number(sel));
      titulo = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
      titulo = titulo.charAt(0).toUpperCase() + titulo.slice(1);
      grupos = doDia(arr).map(([p, x]) => [p + ' · ' + x.length, x]);
    }
    const totalSel = grupos.reduce((s, [, x]) => s + x.length, 0);
    if (sub) sub.textContent = titulo + ' · ' + totalSel + (totalSel === 1 ? ' instalação' : ' instalações');

    cartoes = grupos.length
      ? grupos.map(([rot, arr]) => `<div class="ag-periodo">${agEsc(rot)}</div>` + arr.map(f => agCard(f, isAdmin, mostrarData)).join('')).join('')
      : '<div class="ag-vazio">Nenhuma instalação neste dia.</div>';

    box.innerHTML = `<div class="ag-chips" role="group" aria-label="Dias da agenda">${chips.join('')}</div>${cartoes}`;
  }

  // ══════════════════════════════════════════════════════════════
  // PAINEL GERENCIAL (admin) — visão profissional da operação.
  // Usa o MESMO filtro de período do Desempenho (filtroPeriodo e
  // datas personalizadas): mudar em um muda no outro. Só lê dados
  // que o app já tem; não grava nada.
  // ══════════════════════════════════════════════════════════════
  const PAINEL_DIAS_PENDENTE_ALERTA = 7;   // pendente há mais de N dias entra nos alertas
  const PAINEL_DIAS_CANCELADA_RECENTE = 7; // cancelada nos últimos N dias entra nos alertas

  function pnMoeda(v) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0); }
  function pnRec(f) { return normalizarMoedaNum(f.mensalidade); }
  function pnSoma(lista) { return lista.reduce((s, f) => s + pnRec(f), 0); }
  function pnPct(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }
  function pnBarras(itens, cor) {
    const max = Math.max(...itens.map(i => i.valor), 1);
    return itens.map(i => `
      <div class="bar-wrap">
        <div class="bar-label" title="${agEsc(i.rotulo)}">${agEsc(i.rotulo)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${(i.valor / max) * 100}%;background:${i.cor || cor || 'var(--grad)'}"></div></div>
        <div class="bar-val">${agEsc(i.texto != null ? i.texto : i.valor)}</div>
      </div>`).join('');
  }

  let painelVendedor = '';   // '' = equipe toda; senão, username do vendedor escolhido

  function painelTrocarVendedor(username) {
    painelVendedor = username || '';
    renderPainel();
  }

  function painelFichaDoVendedor(f, u, nome) {
    return String(f.username_vendedor || '').toLowerCase() === u ||
           (nome && normalizar(f.vendedor) === nome);
  }

  function selecionarPeriodoPainel(periodo) { selecionarPeriodo(periodo); }

  function aplicarPeriodoCustomPainel() {
    const de  = parseDataBR(document.getElementById('painel-de').value);
    const ate = parseDataBR(document.getElementById('painel-ate').value);
    if (!de || !ate) { showToast('⚠️ Informe as duas datas (DD/MM/AAAA)', 'warning'); return; }
    if (de > ate) { showToast('⚠️ A data inicial deve ser antes da final', 'warning'); return; }
    periodoCustomDe = de;
    periodoCustomAte = ate;
    // mantém o Desempenho em sincronia
    const d1 = document.getElementById('periodo-de'), d2 = document.getElementById('periodo-ate');
    if (d1) d1.value = document.getElementById('painel-de').value;
    if (d2) d2.value = document.getElementById('painel-ate').value;
    renderDashboard();
    renderPainel();
  }

  function renderPainel() {
    const root = document.getElementById('painel-conteudo');
    if (!root || !session || session.role !== 'admin') return;

    // Seletor de vendedor (equipe toda ou individual)
    const usuarios = getAllUsers().filter(u => u && u.username);
    const wrapSel = document.getElementById('painel-vendedor-wrap');
    if (wrapSel) {
      wrapSel.innerHTML = `<label for="painel-vendedor">Vendedor</label>
        <select id="painel-vendedor" onchange="painelTrocarVendedor(this.value)">
          <option value="">👥 Equipe toda</option>
          ${usuarios.map(u => `<option value="${agEsc(u.username)}" ${u.username === painelVendedor ? 'selected' : ''}>${agEsc(u.name || u.username)}</option>`).join('')}
        </select>`;
    }
    const uSel = usuarios.find(u => u.username === painelVendedor);
    if (painelVendedor && !uSel) painelVendedor = '';
    const selUser = painelVendedor ? painelVendedor.toLowerCase() : '';
    const selNome = uSel ? normalizar(uSel.name) : '';
    const individual = !!selUser;
    const nomeSel = uSel ? (uSel.name || uSel.username) : '';

    const range = getRangePeriodoAtual();
    const todasEquipe = fichas;
    const todas = individual ? fichas.filter(f => painelFichaDoVendedor(f, selUser, selNome)) : fichas;
    const lista = filtrarFichasPorRange(todas, range);
    const anterior = range ? filtrarFichasPorRange(todas, getRangeAnterior(range)) : [];
    const comp = !!range;

    const lblEl = document.getElementById('painel-label');
    if (lblEl) lblEl.textContent = range
      ? `📊 Mostrando: ${formatarDataCurta(range.inicio)} até ${formatarDataCurta(range.fim)}`
      : '📊 Mostrando: todo o histórico';

    const por = (arr, st) => arr.filter(f => f.status === st);
    const inst = por(lista, 'Instalada'), agen = por(lista, 'Agendada'), pend = por(lista, 'Pendente'), canc = por(lista, 'Cancelada');
    const instA = por(anterior, 'Instalada'), cancA = por(anterior, 'Cancelada');
    const recInst = pnSoma(inst), recAnd = pnSoma(agen) + pnSoma(pend);
    const recInstA = pnSoma(instA);
    const ticket = lista.length ? pnSoma(lista) / lista.length : 0;
    const ticketA = anterior.length ? pnSoma(anterior) / anterior.length : 0;
    const conv = pnPct(inst.length, lista.length);
    const convA = pnPct(instA.length, anterior.length);
    const taxaCanc = pnPct(canc.length, lista.length);

    // Meta da equipe (planilha META — mês corrente, não depende do filtro)
    let metaEq = 0, atingEq = 0, projEq = 0, diasU = 0, diasT = 0;
    const metasUsadas = individual
      ? metas.filter(m => { const v = normalizar(m.vendedor || m.VENDEDOR || ''); return v === selNome || v === normalizar(selUser); })
      : metas;
    metasUsadas.forEach(m => {
      // A planilha META tem uma linha "TOTAL" que já soma os vendedores —
      // ignorar aqui para não contar tudo em dobro.
      if (/^TOTAL/.test(normalizar(m.vendedor || m.VENDEDOR || ''))) return;
      metaEq  += normalizarMoedaNum(m.meta_receita ?? m['META RECEITA'] ?? m.META_RECEITA);
      atingEq += normalizarMoedaNum(m.atingimento ?? m.ATINGIMENTO);
      projEq  += normalizarMoedaNum(m.projecao ?? m.PROJECAO);
      diasU = Math.max(diasU, parseInt(m.dias_uteis ?? m['DIAS UTEIS'] ?? m.DIAS_UTEIS ?? 0, 10) || 0);
      diasT = Math.max(diasT, parseInt(m.dias_trabalhados ?? m['DIAS TRABALHADOS'] ?? m.DIAS_TRABALHADOS ?? 0, 10) || 0);
    });

    let html = '';

    // 1) CARTÕES
    html += `<div class="dash-grid">
      <div class="kpi-card verde"><div class="kpi-label">✅ Receita Instalada</div>
        <div class="kpi-value" style="font-size:1.3rem;">${pnMoeda(recInst)}</div>
        <div class="kpi-sub">${inst.length} instalada(s) no período</div>${trendHtml(recInst, recInstA, comp, true)}</div>
      <div class="kpi-card azul"><div class="kpi-label">⏳ Receita em Andamento</div>
        <div class="kpi-value" style="font-size:1.3rem;">${pnMoeda(recAnd)}</div>
        <div class="kpi-sub">${pend.length} pendente(s) + ${agen.length} agendada(s)</div></div>
      <div class="kpi-card"><div class="kpi-label">🧾 Vendas</div>
        <div class="kpi-value">${lista.length}</div>
        <div class="kpi-sub">fichas no período</div>${trendHtml(lista.length, anterior.length, comp)}</div>
      <div class="kpi-card rosa"><div class="kpi-label">🎫 Ticket Médio</div>
        <div class="kpi-value" style="font-size:1.3rem;">${pnMoeda(ticket)}</div>
        <div class="kpi-sub">receita por venda</div>${trendHtml(ticket, ticketA, comp, true)}</div>
      <div class="kpi-card verde"><div class="kpi-label">🔁 Conversão</div>
        <div class="kpi-value">${conv}%</div>
        <div class="kpi-sub">instaladas ÷ vendas</div>${trendHtml(conv, convA, comp, 'pp')}</div>
      <div class="kpi-card vermelho"><div class="kpi-label">🚫 Cancelamento</div>
        <div class="kpi-value">${taxaCanc}%</div>
        <div class="kpi-sub">${canc.length} cancelada(s)</div>${trendHtml(canc.length, cancA.length, comp)}</div>
    </div>`;

    // Meta da equipe
    if (metaEq > 0) {
      const p1 = pnPct(atingEq, metaEq), p2 = pnPct(atingEq + recAndMes_(todas), metaEq);
      html += `<div class="pn-box"><h3>🎯 ${individual ? 'Meta de ' + agEsc(nomeSel) : 'Meta da Equipe'} <small>(mês, planilha META)</small></h3>
        <div class="pn-meta-linha"><span>Atingimento <b>${pnMoeda(atingEq)}</b> de <b>${pnMoeda(metaEq)}</b></span><b>${p1}%</b></div>
        <div class="bar-track" style="height:14px;"><div class="bar-fill" style="width:${Math.min(p1,100)}%;background:${p1>=100?'#16a34a':'var(--grad)'}"></div></div>
        <div class="pn-meta-sub">Projeção da planilha: <b>${pnMoeda(projEq)}</b> (${pnPct(projEq, metaEq)}%) · Dias úteis: ${diasT}/${diasU} · Com pendentes + agendadas do mês: <b>${pnMoeda(atingEq + recAndMes_(todas))}</b> (${p2}%)</div>
      </div>`;
    }

    // 2) FUNIL
    const stat = [
      ['Pendentes', pend, '#2563eb'], ['Agendadas', agen, '#e67e22'], ['Instaladas', inst, '#16a34a'], ['Canceladas', canc, '#ef4444']
    ];
    html += `<div class="pn-box"><h3>🔽 Funil por Status</h3>` +
      pnBarras(stat.map(([r, arr, cor]) => ({ rotulo: r, valor: arr.length, cor, texto: `${arr.length} · ${pnMoeda(pnSoma(arr))}` }))) +
      `</div>`;

    // 3) RANKING DE VENDEDORES
    const mapaV = new Map();
    filtrarFichasPorRange(todasEquipe, range).forEach(f => {
      const nome = f.vendedor || f.username_vendedor || '—';
      if (!mapaV.has(nome)) mapaV.set(nome, { nome, vendas: 0, inst: 0, canc: 0, recInst: 0, recTotal: 0 });
      const o = mapaV.get(nome);
      o.vendas++; o.recTotal += pnRec(f);
      if (f.status === 'Instalada') { o.inst++; o.recInst += pnRec(f); }
      if (f.status === 'Cancelada') o.canc++;
    });
    const rank = Array.from(mapaV.values()).sort((a, b) => b.recInst - a.recInst || b.recTotal - a.recTotal);
    const metaDe = (nome) => {
      const m = metas.find(x => normalizar(x.vendedor || x.VENDEDOR || '') === normalizar(nome));
      return m ? normalizarMoedaNum(m.meta_receita ?? m['META RECEITA'] ?? m.META_RECEITA) : 0;
    };
    html += `<div class="pn-box"><h3>🏆 ${individual ? 'Posição na Equipe' : 'Ranking de Vendedores'}</h3>`;
    if (!rank.length) html += `<div class="ag-vazio">Sem vendas no período.</div>`;
    else html += `<div class="tabela-wrap"><table>
      <thead><tr><th>#</th><th>Vendedor</th><th>Vendas</th><th>Instaladas</th><th>Receita Inst.</th><th>Receita Total</th><th>Conv.</th><th>Canc.</th></tr></thead>
      <tbody>${rank.map((r, i) => `<tr ${individual && normalizar(r.nome) === selNome ? 'style="background:#fffbeb;font-weight:700;"' : ''}>
        <td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
        <td class="td-nome">${agEsc(r.nome)}</td><td>${r.vendas}</td><td>${r.inst}</td>
        <td class="td-valor">${pnMoeda(r.recInst)}</td><td class="td-valor">${pnMoeda(r.recTotal)}</td>
        <td>${pnPct(r.inst, r.vendas)}%</td><td>${pnPct(r.canc, r.vendas)}%</td></tr>`).join('')}</tbody></table></div>`;
    html += `</div>`;

    // 4) EVOLUÇÃO DIÁRIA
    const diasMap = new Map();
    let ini, fim;
    if (range) { ini = range.inicio; fim = range.fim; }
    else {
      fim = fimDoDia(new Date()); ini = inicioDoDia(new Date(fim.getTime() - 29 * 86400000));
    }
    const nDias = Math.min(Math.round((inicioDoDia(fim) - inicioDoDia(ini)) / 86400000) + 1, 62);
    const iniEf = inicioDoDia(new Date(fim.getTime() - (nDias - 1) * 86400000));
    for (let i = 0; i < nDias; i++) { const d = new Date(iniEf.getTime() + i * 86400000); diasMap.set(inicioDoDia(d).getTime(), { d, rec: 0, qtd: 0 }); }
    lista.forEach(f => {
      const d = parseDataCadastro(f.data_cadastro); if (!d) return;
      const o = diasMap.get(inicioDoDia(d).getTime()); if (!o) return;
      o.rec += pnRec(f); o.qtd++;
    });
    const dias = Array.from(diasMap.values());
    const maxRec = Math.max(...dias.map(x => x.rec), 1);
    const media = dias.length ? dias.reduce((s, x) => s + x.rec, 0) / dias.length : 0;
    const metaDia = (filtroPeriodo === 'mes' && metaEq > 0 && diasU > 0) ? metaEq / diasU : 0;
    const escala = Math.max(maxRec, metaDia, 1);
    html += `<div class="pn-box"><h3>📈 Evolução Diária <small>(receita vendida por dia${range ? '' : ' · últimos 30 dias'})</small></h3>
      <div class="pn-chart">
        ${media > 0 ? `<div class="pn-linha media" style="bottom:${(media / escala) * 100}%"><span>média ${pnMoeda(media)}</span></div>` : ''}
        ${metaDia > 0 ? `<div class="pn-linha meta" style="bottom:${(metaDia / escala) * 100}%"><span>ritmo da meta ${pnMoeda(metaDia)}/dia</span></div>` : ''}
        ${dias.map(x => `<div class="pn-col" title="${formatarDataCurta(x.d)} — ${x.qtd} venda(s) · ${pnMoeda(x.rec)}"><div class="pn-bar" style="height:${(x.rec / escala) * 100}%"></div></div>`).join('')}
      </div>
      <div class="pn-eixo"><span>${formatarDataCurta(dias[0].d)}</span><span>${formatarDataCurta(dias[dias.length - 1].d)}</span></div>
    </div>`;

    // 5) PONTOS DE ATENÇÃO (estado atual, não depende do filtro)
    const hoje0 = inicioDoDia(new Date());
    const idade = (f) => { const d = parseDataCadastro(f.data_cadastro); return d ? Math.floor((hoje0 - inicioDoDia(d)) / 86400000) : 0; };
    const pendVelhas = todas.filter(f => f.status === 'Pendente' && idade(f) > PAINEL_DIAS_PENDENTE_ALERTA).sort((a, b) => idade(b) - idade(a));
    const agAtras = todas.filter(f => { if (f.status !== 'Agendada') return false; const d = parseDataBR(f.data_instalacao); return d && d < hoje0; });
    const agSem = todas.filter(f => f.status === 'Agendada' && !parseDataBR(f.data_instalacao));
    const cancRec = todas.filter(f => f.status === 'Cancelada' && idade(f) <= PAINEL_DIAS_CANCELADA_RECENTE);
    const ckItensNao = f => [f.ck_dados_conferidos === 'NÃO' ? 'dados' : '', f.ck_tel_testado === 'NÃO' ? 'telefone' : '', f.ck_email_testado === 'NÃO' ? 'e-mail' : ''].filter(Boolean).join(', ');
    const ckComNao = todas.filter(f => (f.status === 'Pendente' || f.status === 'Agendada') && ckItensNao(f));
    const bloco = (titulo, arr, detalhe) => `<div class="pn-alerta"><div class="pn-alerta-t">${titulo} <span class="ag-tag ${arr.length ? 'atraso' : ''}">${arr.length}</span></div>` +
      (arr.length ? arr.slice(0, 8).map(f => `<div class="pn-alerta-i"><span>${agEsc(f.nome)} <small>${agEsc(f.vendedor || '')} · ${agEsc(detalhe(f))}</small></span>
        <button class="btn-regerar" onclick="editarFichaAdmin(${Number(f.id) || `'${agEsc(f.id)}'`})" title="Abrir ficha">✏️</button></div>`).join('') + (arr.length > 8 ? `<div class="pn-mais">+ ${arr.length - 8} outras</div>` : '')
        : `<div class="pn-ok">Tudo em dia ✅</div>`) + `</div>`;
    html += `<div class="pn-box"><h3>🚨 Pontos de Atenção <small>(situação atual)</small></h3><div class="pn-alertas">` +
      bloco(`Pendentes há mais de ${PAINEL_DIAS_PENDENTE_ALERTA} dias`, pendVelhas, f => idade(f) + ' dias') +
      bloco('Agendadas com data atrasada', agAtras, f => f.data_instalacao) +
      bloco('Agendadas sem data', agSem, f => 'definir data') +
      bloco(`Canceladas nos últimos ${PAINEL_DIAS_CANCELADA_RECENTE} dias`, cancRec, f => f.data_cadastro) +
      bloco('Checklist com resposta NÃO', ckComNao, f => 'não conferido: ' + ckItensNao(f)) +
      `</div></div>`;

    // 6) MIX DE PRODUTOS E CIDADES
    const prod = {};
    lista.forEach(f => {
      ['plano_banda', 'plano_controle', 'plano_pos', 'plano_tv', 'plano_fixo'].forEach(k => { if (f[k]) prod[f[k]] = (prod[f[k]] || 0) + 1; });
      if (f.plano_mesh) prod['Mesh ' + f.plano_mesh] = (prod['Mesh ' + f.plano_mesh] || 0) + 1;
    });
    const topProd = Object.entries(prod).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, v]) => ({ rotulo: r, valor: v }));
    const cid = {};
    lista.forEach(f => { const c = String(f.cidade || '').trim(); if (c) cid[c] = (cid[c] || 0) + 1; });
    const topCid = Object.entries(cid).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, v]) => ({ rotulo: r, valor: v }));
    const nBanda = lista.filter(f => f.plano_banda).length;
    const nControle = lista.filter(f => f.plano_controle).length;
    const nPos = lista.filter(f => f.plano_pos).length;
    const nMovel = nControle + nPos;
    const nTv = lista.filter(f => f.plano_tv).length;
    const tileProd = (ico, nome, n, sub) => `<div class="pn-prod"><div class="pn-prod-ico">${ico}</div><div class="pn-prod-n">${n}</div><div class="pn-prod-nome">${nome}</div>${sub ? `<div class="pn-prod-sub">${sub}</div>` : ''}</div>`;
    html += `<div class="pn-duas">
      <div class="pn-box"><h3>📦 Mix de Produtos</h3>${topProd.length ? pnBarras(topProd, '#2563eb') : '<div class="ag-vazio">Sem dados.</div>'}</div>
      <div class="pn-box"><h3>🧩 Produtos <small>(total vendido no período)</small></h3>
        <div class="pn-prods">
          ${tileProd('🌐', 'Banda Larga', nBanda, '')}
          ${tileProd('📱', 'Móvel', nMovel, `Controle ${nControle} · Pós ${nPos}`)}
          ${tileProd('📺', 'TV', nTv, '')}
        </div>
      </div>
      <div class="pn-box"><h3>📍 Cidades que Mais Vendem</h3>${topCid.length ? pnBarras(topCid, '#e67e22') : '<div class="ag-vazio">Sem dados.</div>'}</div>
    </div>`;

    // 7) INSTALAÇÕES DA SEMANA (próximos 7 dias)
    const sem = [];
    for (let i = 0; i < 7; i++) sem.push(new Date(hoje0.getTime() + i * 86400000));
    const agendadasTodas = todas.filter(f => f.status === 'Agendada');
    const linhas = sem.map(d => {
      const doDia = agendadasTodas.filter(f => { const x = parseDataBR(f.data_instalacao); return x && x.getTime() === d.getTime(); });
      const cel = (p) => doDia.filter(f => f.periodo === p).length;
      const outros = doDia.filter(f => !AGENDA_PERIODOS.includes(f.periodo)).length;
      return `<tr><td class="td-nome">${agEsc(d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }))}</td>
        ${AGENDA_PERIODOS.map(p => `<td>${cel(p) || '·'}</td>`).join('')}<td>${outros || '·'}</td><td><b>${doDia.length}</b></td></tr>`;
    }).join('');
    html += `<div class="pn-box"><h3>🗓️ Instalações da Semana <small>(próximos 7 dias)</small></h3><div class="tabela-wrap"><table>
      <thead><tr><th>Dia</th><th>08-12</th><th>13-16</th><th>16-19</th><th>Sem período / antigo</th><th>Total</th></tr></thead>
      <tbody>${linhas}</tbody></table></div></div>`;

    root.innerHTML = html;
  }

  // Receita Pendente + Agendada cadastrada no mês corrente (toda a equipe)
  function recAndMes_(lista) {
    const agora = new Date();
    return lista.reduce((s, f) => {
      if (f.status !== 'Pendente' && f.status !== 'Agendada') return s;
      const d = parseDataBR(String(f.data_cadastro || '').split(/[ ,T]/)[0]);
      if (!d || d.getMonth() !== agora.getMonth() || d.getFullYear() !== agora.getFullYear()) return s;
      return s + normalizarMoedaNum(f.mensalidade);
    }, 0);
  }

  function parseDataBR(str) {
    const p = String(str||'').split('/');
    if (p.length !== 3) return null;
    const d = parseInt(p[0],10), m = parseInt(p[1],10), y = parseInt(p[2],10);
    if (!d || !m || !y) return null;
    return new Date(y, m-1, d);
  }

  function aplicarPeriodoCustom() {
    const de  = parseDataBR(document.getElementById('periodo-de').value);
    const ate = parseDataBR(document.getElementById('periodo-ate').value);
    if (!de || !ate) { showToast('⚠️ Informe as duas datas (DD/MM/AAAA)','warning'); return; }
    if (de > ate) { showToast('⚠️ A data inicial deve ser antes da final','warning'); return; }
    periodoCustomDe = de;
    periodoCustomAte = ate;
    renderDashboard();
  }

  function formatarDataCurta(d) {
    return d.toLocaleDateString('pt-BR');
  }

  function atualizarLabelPeriodo(range) {
    const el = document.getElementById('periodo-label-atual');
    if (!el) return;
    if (!range) { el.textContent = '📊 Mostrando: todo o histórico'; return; }
    el.textContent = `📊 Mostrando: ${formatarDataCurta(range.inicio)} até ${formatarDataCurta(range.fim)}`;
  }

  // Monta o HTML de tendência (↑/↓/=) comparando valor atual vs anterior.
  // Se não há período de comparação (filtro = total) ou o anterior é 0
  // e o atual também é 0, não mostra nada.
  function trendHtml(atual, anterior, temComparacao, ehMoeda) {
    if (!temComparacao) return '';
    const dif = Math.round((atual - anterior) * 100) / 100;
    if (dif === 0) {
      if (atual === 0 && anterior === 0) return '';
      return `<div class="kpi-trend flat">— igual ao período anterior</div>`;
    }
    const cls = dif > 0 ? 'up' : 'down';
    const seta = dif > 0 ? '↑' : '↓';
    const abs = Math.abs(dif);
    if (ehMoeda === 'pp') return `<div class="kpi-trend ${cls}">${seta} ${abs} p.p. a ${dif > 0 ? 'mais' : 'menos'}</div>`;
    const valor = ehMoeda ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(abs) : String(abs);
    const texto = `${valor} a ${dif > 0 ? 'mais' : 'menos'}`;
    const pct = anterior > 0 ? ` (${Math.round(Math.abs(dif) / anterior * 100)}%)` : '';
    return `<div class="kpi-trend ${cls}">${seta} ${texto}${pct}</div>`;
  }

  function renderDashboard() {
    const minhasTodas = fichas.filter(f =>
      session.role==='admin' || f.username_vendedor===session.username
    );

    const range = getRangePeriodoAtual();
    const temComparacao = !!range; // só compara quando há um período definido (não em "Total")
    const minhas = filtrarFichasPorRange(minhasTodas, range);

    let minhasAnterior = [];
    if (temComparacao) {
      const rangeAnterior = getRangeAnterior(range);
      minhasAnterior = filtrarFichasPorRange(minhasTodas, rangeAnterior);
    }

    atualizarLabelPeriodo(range);

    document.getElementById('dash-sub').textContent =
      session.role === 'admin'
        ? `Visão geral de toda a equipe — ${minhas.length} ficha(s) no período`
        : `Olá, ${session.name.split(' ')[0]}! Aqui está seu resumo.`;

    const total      = minhas.length;
    const concluidas = minhas.filter(f => f.status==='Instalada').length;
    const agendadas  = minhas.filter(f => f.status==='Agendada').length;
    const canceladas = minhas.filter(f => f.status==='Cancelada').length;
    const pendentes  = minhas.filter(f => f.status==='Pendente').length;

    const totalAnt      = minhasAnterior.length;
    const concluidasAnt = minhasAnterior.filter(f => f.status==='Instalada').length;
    const agendadasAnt  = minhasAnterior.filter(f => f.status==='Agendada').length;
    const canceladasAnt = minhasAnterior.filter(f => f.status==='Cancelada').length;
    const pendentesAnt  = minhasAnterior.filter(f => f.status==='Pendente').length;

    const somarValor = (lista) => lista.reduce((sum, f) => {
      const valor = parseFloat(String(f.mensalidade || '0').replace(/[^\d.,]/g, '').replace(',','.'));
      return sum + (isNaN(valor) ? 0 : valor);
    }, 0);

    const valorTotal = somarValor(minhas);
    const valorConcluido = somarValor(minhas.filter(f => f.status==='Instalada'));
    const valorTotalAnt = somarValor(minhasAnterior);
    const valorConcluidoAnt = somarValor(minhasAnterior.filter(f => f.status==='Instalada'));

    const formatarMoeda = (val) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

    document.getElementById('kpis-vendedor').innerHTML = metaCardHtml() + `
      <div class="kpi-card">
        <div class="kpi-label">Total</div>
        <div class="kpi-value">${total}</div>
        <div class="kpi-sub">fichas cadastradas</div>
        ${trendHtml(total, totalAnt, temComparacao)}
      </div>
      <div class="kpi-card rosa">
        <div class="kpi-label">💰 Receita</div>
        <div class="kpi-value" style="font-size:1.3rem;">${formatarMoeda(valorTotal)}</div>
        <div class="kpi-sub">todas as vendas</div>
        ${trendHtml(valorTotal, valorTotalAnt, temComparacao, true)}
      </div>
      <div class="kpi-card verde">
        <div class="kpi-label">✅ Receita Instalada</div>
        <div class="kpi-value" style="font-size:1.3rem;">${formatarMoeda(valorConcluido)}</div>
        <div class="kpi-sub">${concluidas} fichas instaladas</div>
        ${trendHtml(valorConcluido, valorConcluidoAnt, temComparacao, true)}
      </div>
      <div class="kpi-card verde">
        <div class="kpi-label">Instaladas</div>
        <div class="kpi-value">${concluidas}</div>
        <div class="kpi-sub">${total ? Math.round(concluidas/total*100) : 0}% do total</div>
        ${trendHtml(concluidas, concluidasAnt, temComparacao)}
      </div>
      <div class="kpi-card laranja">
        <div class="kpi-label">Agendadas</div>
        <div class="kpi-value">${agendadas}</div>
        <div class="kpi-sub">aguardando instalação</div>
        ${trendHtml(agendadas, agendadasAnt, temComparacao)}
      </div>
      <div class="kpi-card azul">
        <div class="kpi-label">Pendentes</div>
        <div class="kpi-value">${pendentes}</div>
        <div class="kpi-sub">em análise</div>
        ${trendHtml(pendentes, pendentesAnt, temComparacao)}
      </div>
      <div class="kpi-card vermelho">
        <div class="kpi-label">Canceladas</div>
        <div class="kpi-value">${canceladas}</div>
        <div class="kpi-sub">não efetivadas</div>
        ${trendHtml(canceladas, canceladasAnt, temComparacao)}
      </div>
    `;

    const statusData = [
      { label:'Instaladas', count: concluidas, color:'#16a34a' },
      { label:'Agendadas',  count: agendadas,  color:'#e67e22' },
      { label:'Pendentes',  count: pendentes,  color:'#2563eb' },
      { label:'Canceladas', count: canceladas, color:'#ef4444' },
    ];
    const maxStatus = Math.max(...statusData.map(d=>d.count), 1);
    document.getElementById('bars-status').innerHTML = statusData.map(d => `
      <div class="bar-wrap">
        <div class="bar-label">${d.label}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${d.count/maxStatus*100}%;background:${d.color}"></div></div>
        <div class="bar-val">${d.count}</div>
      </div>`).join('');

    const prodCount = {};
    minhas.forEach(f => {
      ['plano_banda','plano_controle','plano_pos','plano_tv','plano_fixo'].forEach(k => {
        if (f[k]) { prodCount[f[k]] = (prodCount[f[k]]||0) + 1; }
      });
      if (f.plano_mesh) { prodCount['Mesh ' + f.plano_mesh] = (prodCount['Mesh ' + f.plano_mesh]||0) + 1; }
    });
    const prods = Object.entries(prodCount).sort((a,b)=>b[1]-a[1]).slice(0,6);
    const maxProd = prods.length ? prods[0][1] : 1;
    document.getElementById('bars-produtos').innerHTML = prods.length
      ? prods.map(([nome, cnt]) => `
        <div class="bar-wrap">
          <div class="bar-label">${nome}</div>
          <div class="bar-track"><div class="bar-fill" style="width:${cnt/maxProd*100}%"></div></div>
          <div class="bar-val">${cnt}</div>
        </div>`).join('')
      : '<p style="color:var(--muted);font-size:.82rem;text-align:center;padding:20px 0">Nenhum produto registrado ainda.</p>';

    if (session.role === 'admin') renderRankingAdmin(minhas);
    renderDashboardFaltasAdiantamentos();
  }

  function renderRankingAdmin(minhasNoPeriodo) {
    const porVendedor = {};
    minhasNoPeriodo.forEach(f => {
      const key = f.username_vendedor || f.vendedor || '?';
      if (!porVendedor[key]) porVendedor[key] = { name: f.vendedor||key, total:0, concluidas:0 };
      porVendedor[key].total++;
      if (f.status === 'Instalada') porVendedor[key].concluidas++;
    });
    const ranking = Object.values(porVendedor).sort((a,b) => b.total - a.total);
    const posClasses = ['gold','silver','bronze'];
    const posEmojis  = ['🥇','🥈','🥉'];
    const existing = document.getElementById('ranking-admin');
    const section = existing || document.createElement('div');
    section.id = 'ranking-admin';
    section.className = 'dash-section';
    if (!ranking.length) {
      section.innerHTML = `<h3>🏆 Ranking da Equipe</h3><p style="color:var(--muted);font-size:.82rem;text-align:center;padding:20px 0">Nenhuma ficha no período selecionado.</p>`;
    } else {
      section.innerHTML = `
        <h3>🏆 Ranking da Equipe</h3>
        <div class="rank-list">
          ${ranking.map((v, i) => `
            <div class="rank-item">
              <div class="rank-pos ${posClasses[i]||'other'}">${posEmojis[i]||i+1}</div>
              <div class="rank-name">${v.name}</div>
              <div class="rank-meta">${v.concluidas} instalada(s)</div>
              <div class="rank-val">${v.total} fichas</div>
            </div>`).join('')}
        </div>`;
    }
    if (!existing) document.getElementById('page-dashboard').insertBefore(section, document.querySelector('#page-dashboard .dash-divider'));
  }

  function renderUsuarios() {
    const users = getAllUsers();
    const grid = document.getElementById('usuarios-grid');
    if (!users.length) {
      grid.innerHTML = `<div class="empty-state"><div class="icon">👥</div><p>Carregando usuários da planilha...</p></div>`;
      return;
    }
    grid.innerHTML = users.map(u => {
      const fichasU = fichas.filter(f => f.username_vendedor === u.username);
      const avatarBg = u.role === 'admin' ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'linear-gradient(135deg,#000000,#D4AF37)';
      return `
        <div class="user-card">
          <div class="user-card-top">
            <div class="user-card-avatar" style="background:${avatarBg}">${(u.name||u.username).charAt(0).toUpperCase()}</div>
            <div>
              <div class="user-card-name">${u.name||u.username}</div>
              <div class="user-card-user">@${u.username}</div>
            </div>
          </div>
          <span class="role-badge ${u.role}" style="align-self:flex-start">${u.role === 'admin' ? 'Administrador' : 'Vendedor'}</span>
          <div class="user-card-stats">
            <div class="user-stat"><div class="user-stat-val">${fichasU.length}</div><div class="user-stat-lbl">Fichas</div></div>
            <div class="user-stat"><div class="user-stat-val">${fichasU.filter(f=>f.status==='Instalada').length}</div><div class="user-stat-lbl">Instaladas</div></div>
          </div>
          <button class="btn-del-user" onclick="removerUsuario('${u.username}')">🗑 Remover</button>
        </div>`;
    }).join('');
  }

  async function adicionarUsuario() {
    const name     = document.getElementById('new-name').value.trim();
    const username = document.getElementById('new-user').value.trim().toLowerCase();
    const password = document.getElementById('new-pass').value;
    const role     = document.getElementById('new-role').value;
    if (!name || !username || !password) { showToast('⚠️ Preencha todos os campos','warning'); return; }
    if (getAllUsers().some(u => u.username === username)) { showToast('⚠️ Usuário já existe','warning'); return; }

    const btn = document.querySelector('.btn-add-user');
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

    try {
      // POST: a senha não aparece mais na URL.
      const dados = await apiPost('addUsuario', { username, password, name, role });

      if (dados.status === 'ok') {
        ['new-name','new-user','new-pass'].forEach(id => document.getElementById(id).value = '');
        showToast('✅ Usuário ' + name + ' adicionado na planilha!');
        await carregarUsuarios();
        renderUsuarios();
        preencherSelectsVendedor();
      } else {
        showToast('❌ ' + (dados.msg || 'Não foi possível criar o usuário.'), 'error');
      }
    } catch (e) {
      showToast('❌ Falha de conexão ao criar usuário.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '➕ Adicionar Usuário'; }
    }
  }

  async function removerUsuario(username) {
    if (!(await vkConfirm(`O usuário @${username} será removido da planilha. Esta ação não pode ser desfeita.`, { titulo: 'Remover usuário?', ok: 'Remover', perigo: true }))) return;
    try {
      const dados = await apiPost('deletarUsuario', { username });
      if (dados.status === 'ok') {
        showToast('🗑 Usuário removido da planilha');
        await carregarUsuarios();
        renderUsuarios();
        preencherSelectsVendedor();
      } else {
        showToast('❌ ' + (dados.msg || 'Não foi possível remover.'), 'error');
      }
    } catch (e) {
      showToast('❌ Falha de conexão ao remover usuário.', 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════
  // LOGINS — tela admin-only com local/horário de login da equipe.
  // Busca sob demanda (não vem no bootstrap) e o servidor confere
  // se quem está pedindo é admin de verdade — ver handleListarLogins
  // no Code.gs. Se um vendedor tentar acessar direto pela URL, o
  // servidor devolve lista vazia mesmo assim.
  // ══════════════════════════════════════════════════════════════
  async function renderLogins() {
    const container = document.getElementById('tabela-logins');
    const badge = document.getElementById('badge-logins');
    if (!container) return;

    if (session.role !== 'admin') {
      container.innerHTML = `<div class="empty-state"><div class="icon">🔒</div><p>Acesso restrito.</p></div>`;
      return;
    }

    container.innerHTML = `<div class="empty-state"><div class="icon">📍</div><p>Carregando...</p></div>`;

    try {
      const dados = await apiPost('logins');

      if (dados.status !== 'ok' || !Array.isArray(dados.logins)) {
        container.innerHTML = `<div class="empty-state"><div class="icon">⚠️</div><p>${dados.msg || 'Não foi possível carregar.'}</p></div>`;
        return;
      }

      const logins = dados.logins;
      if (badge) badge.textContent = logins.length;

      if (!logins.length) {
        container.innerHTML = `<div class="empty-state"><div class="icon">📍</div><p>Nenhum login com localização registrado ainda.</p></div>`;
        return;
      }

      container.innerHTML = `<div class="tabela-wrap"><table>
          <thead>
            <tr><th>Vendedor</th><th>Usuário</th><th>Data/Hora</th><th>Local</th></tr>
          </thead>
          <tbody>
            ${logins.map(l => {
              const mapUrl = `https://maps.google.com/maps?q=${l.lat},${l.lng}&z=16`;
              return `
                <tr>
                  <td>${l.vendedor || '—'}</td>
                  <td>@${l.username || '—'}</td>
                  <td>${l.data_hora || '—'}</td>
                  <td><a href="${mapUrl}" target="_blank" rel="noopener">🗺 Ver no mapa</a></td>
                </tr>`;
            }).join('')}
          </tbody>
        </table></div>`;
    } catch (e) {
      container.innerHTML = `<div class="empty-state"><div class="icon">❌</div><p>Falha de conexão ao carregar os logins.</p></div>`;
    }
  }

  function exportarExcel(ctx) {
    const lista = ctx === 'todas' ? fichas
      : fichas.filter(f => session.role==='admin' || f.username_vendedor===session.username);
    if (!lista.length) { showToast('⚠️ Nenhuma ficha para exportar','warning'); return; }
    const cols = ['data_cadastro','vendedor','status','criar_hp','contrato','data_instalacao','nome','cpf','cnpj','nascimento','mae',
      'celular','tel1_whatsapp','tel1_sms','sms','tel2_whatsapp','tel2_sms','email',
      'rua','numero','complemento','bairro','cidade','cep',
      'promocao','plano_banda','plano_mesh','plano_controle','plano_pos','dep_gratis','dep_pago','portabilidade','plano_tv','ponto_adicional','plano_fixo',
      'mensalidade','debito','periodo',
      'tecnico_nome','tecnico_tel','ck_dados_conferidos','ck_tel_testado','ck_email_testado',
      'obs','checkin_url'];
    const headers = ['Data','Vendedor','Status','Criar HP','Contrato','Data de Instalação','Nome','CPF','CNPJ','Nascimento','Mãe',
      'Tel. de Contato','Tel. 1 WhatsApp','Tel. 1 SMS','Tel. de Contato 2','Tel. 2 WhatsApp','Tel. 2 SMS','E-mail',
      'Rua','Número','Complemento','Bairro','Cidade','CEP',
      'Promoção','Banda Larga','Mesh','Controle','Pós','Dep. Grátis','Dep. Pago','Portabilidade','TV','Ponto Adicional','Fixo',
      'Receita','Valor do Plano','Período',
      'Recebe o Técnico','Tel. do Técnico','Conferiu Dados','Telefone Testado','E-mail Testado',
      'Observações','Localização'];
    const data = [headers, ...lista.map(f => cols.map(c => f[c]||''))];
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws['!cols'] = headers.map(() => ({ wch: 18 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fichas');
    XLSX.writeFile(wb, `carrera_${ctx}_${new Date().toISOString().slice(0,10)}.xlsx`);
    showToast('📥 Excel baixado!');
  }

  // ══════════════════════════════════════════════════════════════
  // FALTAS / ADIANTAMENTOS
  // ══════════════════════════════════════════════════════════════
  function preencherSelectsVendedor() {
    const users = getAllUsers();
    const opts = users.map(u => `<option value="${u.username}">${u.name}</option>`).join('');
    const selF = document.getElementById('falta-vendedor');
    const selA = document.getElementById('adiant-vendedor');
    if (selF) selF.innerHTML = opts;
    if (selA) selA.innerHTML = opts;
  }
  function getVendedorSelecionado(selectId) {
    const sel = document.getElementById(selectId);
    const username = sel ? sel.value : session.username;
    const users = getAllUsers();
    const user = users.find(u => u.username === username);
    return { username: username || session.username, nome: user ? user.name : session.name };
  }

  function salvarFaltasLocal() { localStorage.setItem('venko_faltas', JSON.stringify(faltas)); }
  function salvarAdiantamentosLocal() { localStorage.setItem('venko_adiantamentos', JSON.stringify(adiantamentos)); }
  function salvarFilaFaltas() { localStorage.setItem('venko_fila_faltas', JSON.stringify(filaFaltas)); }
  function salvarFilaAdiantamentos() { localStorage.setItem('venko_fila_adiantamentos', JSON.stringify(filaAdiantamentos)); }

  // CORREÇÃO: GET (querystring) → POST (body) — mesmo motivo do
  // enviarParaSheets acima (URLs longas podiam falhar em sinal fraco).
  async function enviarRegistroSheets(action, registro) {
    const params = new URLSearchParams();
    params.append('action', action);
    params.append('token', session?.token || '');
    params.append('editor_username', session?.username || '');
    Object.entries(registro).forEach(([k, v]) => params.append(k, v || ''));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeout);
      const dados = await resp.json();
      return !!(dados && dados.status === 'ok');
    } catch (err) {
      clearTimeout(timeout);
      return false;
    }
  }

  function adicionarFalta() {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem registrar faltas.', 'warning'); return; }
    const data   = vl('falta-data');
    const motivo = up(vl('falta-motivo'));
    if (!data) { showToast('⚠️ Informe a data da falta', 'warning'); return; }
    const alvo = getVendedorSelecionado('falta-vendedor');
    const registro = {
      id: Date.now(),
      data_registro: new Date().toLocaleDateString('pt-BR'),
      username: alvo.username,
      vendedor: up(alvo.nome),
      data, motivo
    };
    faltas.push(registro);
    salvarFaltasLocal();
    document.getElementById('falta-data').value = '';
    document.getElementById('falta-motivo').value = '';
    renderFaltasAdiantamentos();
    renderDashboardFaltasAdiantamentos();
    showToast('✅ Falta registrada!');
    enviarRegistroSheets('addFalta', registro).then(ok => {
      if (!ok && !filaFaltas.find(f => String(f.id) === String(registro.id))) {
        filaFaltas.push(registro); salvarFilaFaltas();
        showToast('⚠️ Falta salva — será reenviada automaticamente.', 'warning');
      }
    });
  }

  function adicionarAdiantamento() {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem registrar adiantamentos.', 'warning'); return; }
    const data  = vl('adiant-data');
    const valor = vl('adiant-valor');
    const obs   = up(vl('adiant-obs'));
    if (!data || !valor) { showToast('⚠️ Informe a data e o valor', 'warning'); return; }
    const alvo = getVendedorSelecionado('adiant-vendedor');
    const registro = {
      id: Date.now(),
      data_registro: new Date().toLocaleDateString('pt-BR'),
      username: alvo.username,
      vendedor: up(alvo.nome),
      data, valor, obs
    };
    adiantamentos.push(registro);
    salvarAdiantamentosLocal();
    document.getElementById('adiant-data').value = '';
    document.getElementById('adiant-valor').value = '';
    document.getElementById('adiant-obs').value = '';
    renderFaltasAdiantamentos();
    renderDashboardFaltasAdiantamentos();
    showToast('✅ Adiantamento registrado!');
    enviarRegistroSheets('addAdiantamento', registro).then(ok => {
      if (!ok && !filaAdiantamentos.find(f => String(f.id) === String(registro.id))) {
        filaAdiantamentos.push(registro); salvarFilaAdiantamentos();
        showToast('⚠️ Adiantamento salvo — será reenviado automaticamente.', 'warning');
      }
    });
  }

  // Mesma correção da fila de fichas: trava contra execuções simultâneas
  // e remoção apenas dos ids realmente enviados (nunca "fila = nova").
  let reenviandoFaltas = false;
  async function reenviarFilaFaltas() {
    if (reenviandoFaltas || !filaFaltas.length) return;
    reenviandoFaltas = true;
    const enviados = new Set();
    try {
      for (const r of filaFaltas.slice()) {
        if (await enviarRegistroSheets('addFalta', r)) enviados.add(String(r.id));
      }
    } finally {
      filaFaltas = filaFaltas.filter(r => !enviados.has(String(r.id)));
      salvarFilaFaltas();
      reenviandoFaltas = false;
    }
  }

  let reenviandoAdiant = false;
  async function reenviarFilaAdiantamentos() {
    if (reenviandoAdiant || !filaAdiantamentos.length) return;
    reenviandoAdiant = true;
    const enviados = new Set();
    try {
      for (const r of filaAdiantamentos.slice()) {
        if (await enviarRegistroSheets('addAdiantamento', r)) enviados.add(String(r.id));
      }
    } finally {
      filaAdiantamentos = filaAdiantamentos.filter(r => !enviados.has(String(r.id)));
      salvarFilaAdiantamentos();
      reenviandoAdiant = false;
    }
  }

  function mesclarFaltas(remotas) {
    const remotoIds = new Set(remotas.map(f => String(f.id)));
    const pendentesIds = new Set(filaFaltas.map(f => String(f.id)));
    const mapa = new Map();
    faltas.forEach(f => { if (remotoIds.has(String(f.id)) || pendentesIds.has(String(f.id))) mapa.set(String(f.id), f); });
    remotas.forEach(f => mapa.set(String(f.id), { ...mapa.get(String(f.id)), ...f }));
    faltas = Array.from(mapa.values());
    salvarFaltasLocal();
  }
  function mesclarAdiantamentos(remotas) {
    const remotoIds = new Set(remotas.map(f => String(f.id)));
    const pendentesIds = new Set(filaAdiantamentos.map(f => String(f.id)));
    const mapa = new Map();
    adiantamentos.forEach(f => { if (remotoIds.has(String(f.id)) || pendentesIds.has(String(f.id))) mapa.set(String(f.id), f); });
    remotas.forEach(f => mapa.set(String(f.id), { ...mapa.get(String(f.id)), ...f }));
    adiantamentos = Array.from(mapa.values());
    salvarAdiantamentosLocal();
  }

  // (atualizarFaltasAdiantamentosDoSheets removida — faltas e
  // adiantamentos agora chegam junto no bootstrap único)

  async function deletarFalta(id) {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem excluir.', 'warning'); return; }
    if (!(await vkConfirm('Este registro de falta será excluído.', { titulo: 'Excluir falta?', ok: 'Excluir', perigo: true }))) return;
    try {
      const dados = await apiPost('deletarFalta', { id });
      if (dados.status === 'ok') {
        faltas = faltas.filter(f => String(f.id) !== String(id));
        salvarFaltasLocal(); renderFaltasAdiantamentos(); renderDashboardFaltasAdiantamentos();
        showToast('🗑 Falta excluída!');
      } else { showToast('❌ Não foi possível excluir.', 'error'); }
    } catch (e) { showToast('❌ Falha de conexão ao excluir.', 'error'); }
  }
  async function deletarAdiantamento(id) {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem excluir.', 'warning'); return; }
    if (!(await vkConfirm('Este registro de adiantamento será excluído.', { titulo: 'Excluir adiantamento?', ok: 'Excluir', perigo: true }))) return;
    try {
      const dados = await apiPost('deletarAdiantamento', { id });
      if (dados.status === 'ok') {
        adiantamentos = adiantamentos.filter(f => String(f.id) !== String(id));
        salvarAdiantamentosLocal(); renderFaltasAdiantamentos(); renderDashboardFaltasAdiantamentos();
        showToast('🗑 Adiantamento excluído!');
      } else { showToast('❌ Não foi possível excluir.', 'error'); }
    } catch (e) { showToast('❌ Falha de conexão ao excluir.', 'error'); }
  }

  function renderFaltasAdiantamentos() {
    document.getElementById('faltas-sub').textContent = session.role === 'admin'
      ? 'Registre e acompanhe faltas e adiantamentos de toda a equipe'
      : `Acompanhe aqui suas faltas e adiantamentos registrados pelo administrador, ${session.name.split(' ')[0]}.`;

    const minhasFaltas = faltas.filter(f => session.role==='admin' || f.username===session.username);
    const meusAdiant    = adiantamentos.filter(f => session.role==='admin' || f.username===session.username);
    const podeExcluir = session.role === 'admin';

    document.getElementById('badge-faltas').textContent = minhasFaltas.length;
    document.getElementById('badge-adiant').textContent = meusAdiant.length;

    const wrapF = document.getElementById('tabela-faltas');
    if (!minhasFaltas.length) {
      wrapF.innerHTML = `<div class="empty-state"><div class="icon">📅</div><p>Nenhuma falta registrada.</p></div>`;
    } else {
      const rows = minhasFaltas.slice().reverse().map(f => `<tr>
        <td>${f.data}</td>
        ${session.role==='admin' ? `<td>${f.vendedor}</td>` : ''}
        <td>${f.motivo || '—'}</td>
        <td>${f.data_registro}</td>
        ${podeExcluir ? `<td><button class="btn-del" onclick="deletarFalta(${f.id})" title="Excluir">✕</button></td>` : ''}
      </tr>`).join('');
      wrapF.innerHTML = `<div class="tabela-wrap"><table>
        <thead><tr><th>Data</th>${session.role==='admin'?'<th>Vendedor</th>':''}<th>Motivo</th><th>Registrado em</th>${podeExcluir?'<th></th>':''}</tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    }

    const wrapA = document.getElementById('tabela-adiantamentos');
    if (!meusAdiant.length) {
      wrapA.innerHTML = `<div class="empty-state"><div class="icon">💵</div><p>Nenhum adiantamento registrado.</p></div>`;
    } else {
      const rows = meusAdiant.slice().reverse().map(f => `<tr>
        <td>${f.data}</td>
        ${session.role==='admin' ? `<td>${f.vendedor}</td>` : ''}
        <td class="td-valor">${f.valor}</td>
        <td>${f.obs || '—'}</td>
        <td>${f.data_registro}</td>
        ${podeExcluir ? `<td><button class="btn-del" onclick="deletarAdiantamento(${f.id})" title="Excluir">✕</button></td>` : ''}
      </tr>`).join('');
      wrapA.innerHTML = `<div class="tabela-wrap"><table>
        <thead><tr><th>Data</th>${session.role==='admin'?'<th>Vendedor</th>':''}<th>Valor</th><th>Obs.</th><th>Registrado em</th>${podeExcluir?'<th></th>':''}</tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    }
  }

  // Segundo dashboard: resumo de faltas/adiantamentos dentro da aba Desempenho
function renderDashboardFaltasAdiantamentos() {
  const minhasFaltas = faltas.filter(f => session.role==='admin' || f.username===session.username);
  const meusAdiant    = adiantamentos.filter(f => session.role==='admin' || f.username===session.username);
  const formatarMoeda = (val) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

  const hoje = new Date();
  const mesAtual = hoje.getMonth() + 1, anoAtual = hoje.getFullYear();

  const faltasMes = minhasFaltas.filter(f => {
    const p = (f.data||'').split('/');
    return p.length === 3 && parseInt(p[1]) === mesAtual && parseInt(p[2]) === anoAtual;
  }).length;

  // Adiantamentos do mês corrente — mesma lógica de filtro do faltasMes acima.
  // O detalhado (tabela-adiantamentos, renderFaltasAdiantamentos) continua
  // mostrando TODO o período; só este card-resumo é restrito ao mês.
  const adiantMes = meusAdiant.filter(f => {
    const p = (f.data||'').split('/');
    return p.length === 3 && parseInt(p[1]) === mesAtual && parseInt(p[2]) === anoAtual;
  });
  const totalAdiantMes = adiantMes.reduce((sum, f) => {
    const v = parseFloat(String(f.valor||'0').replace(/[^\d.,]/g,'').replace(',','.'));
    return sum + (isNaN(v) ? 0 : v);
  }, 0);

  const existing = document.getElementById('kpis-faltas-resumo');
  const section = existing || document.createElement('div');
  section.id = 'kpis-faltas-resumo';
  section.className = 'dash-section';
  section.innerHTML = `
    <h3>📆 Faltas &amp; Adiantamentos</h3>
    <div class="dash-grid">
      <div class="kpi-card laranja">
        <div class="kpi-label">Faltas este mês</div>
        <div class="kpi-value">${faltasMes}</div>
        <div class="kpi-sub">${minhasFaltas.length} no total</div>
      </div>
      <div class="kpi-card vermelho">
        <div class="kpi-label">💵 Adiantamentos este mês</div>
        <div class="kpi-value" style="font-size:1.3rem;">${formatarMoeda(totalAdiantMes)}</div>
        <div class="kpi-sub">${adiantMes.length} registro(s) — ${meusAdiant.length} no total</div>
      </div>
    </div>`;
  if (!existing) document.getElementById('page-dashboard').insertBefore(section, document.querySelector('#page-dashboard .dash-divider'));
}
  // ══════════════════════════════════════════════════════════════
  // METAS
  // ══════════════════════════════════════════════════════════════
  function normalizarMoedaNum(v) {
    const n = parseFloat(String(v || '0').replace(/[^\d.,\-]/g,'').replace(',', '.'));
    return isNaN(n) ? 0 : n;
  }
  function formatarMoedaMetas(val) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  }

  // (carregarMetas removida — metas agora chegam junto no bootstrap único)

  // Cartão "Meta do mês" do Desempenho — usa a MESMA fonte da tela Metas (aba META da planilha):
  // META RECEITA, ATINGIMENTO (receita instalada, calculada pela planilha) e dias úteis.
  // Não recalcula nada; se não houver meta cadastrada para o usuário, não mostra o cartão.
  function metaCardHtml() {
    const m = getMinhaMeta();
    if (!m) return '';
    const meta  = normalizarMoedaNum(m.meta_receita ?? m['META RECEITA'] ?? m.META_RECEITA);
    if (!(meta > 0)) return '';
    const ating = normalizarMoedaNum(m.atingimento ?? m.ATINGIMENTO);
    const diasT = parseInt(m.dias_trabalhados ?? m['DIAS TRABALHADOS'] ?? m.DIAS_TRABALHADOS ?? 0, 10) || 0;
    const diasU = parseInt(m.dias_uteis ?? m['DIAS UTEIS'] ?? m.DIAS_UTEIS ?? 0, 10) || 0;
    const pct = Math.round((ating / meta) * 100);
    const falta = meta - ating, restam = diasU - diasT;
    let frase;
    if (falta <= 0) frase = '<b>Meta batida!</b> Você já atingiu ou superou a meta do mês.';
    else if (restam <= 0) frase = `<b>Faltam ${formatarMoedaMetas(falta)}.</b> Não há mais dias úteis no período.`;
    else frase = `<b>Faltam ${formatarMoedaMetas(falta)}.</b> Para chegar lá, são ${formatarMoedaMetas(falta / restam)} por dia útil nos próximos ${restam} dias úteis.`;
    const R = 34, C = 2 * Math.PI * R, cheio = Math.min(Math.max(pct, 0), 100);
    const cor = pct >= 100 ? '#15803D' : '#EA580C';
    return `<div class="meta-card" style="grid-column:1/-1;">
      <div class="meta-topo">
        <svg class="meta-anel" viewBox="0 0 80 80" width="84" height="84" role="img" aria-label="${pct}% da meta">
          <circle cx="40" cy="40" r="${R}" fill="none" stroke="#E7E4E0" stroke-width="9"/>
          <circle cx="40" cy="40" r="${R}" fill="none" stroke="${cor}" stroke-width="9" stroke-linecap="round"
            stroke-dasharray="${(C * cheio / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 40 40)"/>
          <text x="40" y="44" text-anchor="middle" font-size="17" font-weight="800" fill="currentColor">${pct}%</text>
        </svg>
        <div>
          <div class="meta-tit">Meta do mês</div>
          <div class="meta-val">${formatarMoedaMetas(ating)}</div>
          <div class="meta-de">de ${formatarMoedaMetas(meta)} · receita instalada</div>
        </div>
      </div>
      <div class="meta-frase">${frase}</div>
    </div>`;
  }

  function getMinhaMeta() {
    // tenta casar pelo nome de exibição (como está na planilha META),
    // com fallback pro username, caso a coluna VENDEDOR use o login.
    return metas.find(m => {
      const v = m.vendedor || m.VENDEDOR || '';
      return normalizar(v) === normalizar(session.name) || normalizar(v) === normalizar(session.username);
    });
  }

  // Receita ainda "em andamento" (Pendente + Agendada) de um vendedor no mês
  // atual. Usada no Ritmo com potencial: Atingimento (instaladas, vindo da
  // planilha META) + o que ainda pode virar instalação.
  function receitaEmAndamento(nomeOuUser, usernameOpcional) {
    const alvos = [nomeOuUser, usernameOpcional].filter(Boolean).map(normalizar);
    const agora = new Date();
    let total = 0, qtd = 0;
    fichas.forEach(f => {
      if (f.status !== 'Pendente' && f.status !== 'Agendada') return;
      const v = normalizar(f.vendedor), u = normalizar(f.username_vendedor);
      if (!alvos.some(x => x && (x === v || x === u))) return;
      const d = parseDataBR(String(f.data_cadastro || '').split(/[ ,T]/)[0]);
      if (!d || d.getMonth() !== agora.getMonth() || d.getFullYear() !== agora.getFullYear()) return;
      total += normalizarMoedaNum(f.mensalidade);
      qtd++;
    });
    return { total, qtd };
  }

  function renderMetas() {
    document.getElementById('metas-sub').textContent = session.role === 'admin'
      ? 'Acompanhamento de metas de toda a equipe'
      : `Acompanhe sua meta de receita, ${session.name.split(' ')[0]}.`;

    const minha = getMinhaMeta();
    const kpisWrap = document.getElementById('kpis-metas');

    if (!minha) {
      kpisWrap.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><div class="icon">🎯</div><p>Nenhuma meta cadastrada ainda${session.role==='admin' ? '' : ' pro seu usuário'}.</p></div>`;
    } else {
      const meta        = normalizarMoedaNum(minha.meta_receita ?? minha['META RECEITA'] ?? minha.META_RECEITA);
      const atingimento = normalizarMoedaNum(minha.atingimento ?? minha.ATINGIMENTO);
      const diasTrab    = parseInt(minha.dias_trabalhados ?? minha['DIAS TRABALHADOS'] ?? minha.DIAS_TRABALHADOS ?? 0, 10) || 0;
      const diasUteis   = parseInt(minha.dias_uteis ?? minha['DIAS UTEIS'] ?? minha.DIAS_UTEIS ?? 0, 10) || 0;
      const projecao    = normalizarMoedaNum(minha.projecao ?? minha.PROJECAO);
      const pct         = meta > 0 ? Math.round((atingimento / meta) * 100) : 0;
      const pctProj     = meta > 0 ? Math.round((projecao / meta) * 100) : 0;

      // ── RITMO DA META: quanto falta vender por dia útil restante ──
      const diasRestantes = diasUteis - diasTrab;
      const faltaVender = meta - atingimento;
      let ritmoHtml;
      if (faltaVender <= 0) {
        ritmoHtml = `
          <div class="kpi-card verde">
            <div class="kpi-label">🚀 Ritmo da Meta</div>
            <div class="kpi-value" style="font-size:1.3rem;">Meta batida! 🎉</div>
            <div class="kpi-sub">você já atingiu ou superou a meta</div>
          </div>`;
      } else if (diasRestantes <= 0) {
        ritmoHtml = `
          <div class="kpi-card vermelho">
            <div class="kpi-label">🚀 Ritmo da Meta</div>
            <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(faltaVender)}</div>
            <div class="kpi-sub">sem dias úteis restantes no período — falta bater</div>
          </div>`;
      } else {
        const necessarioPorDia = faltaVender / diasRestantes;
        ritmoHtml = `
          <div class="kpi-card roxo">
            <div class="kpi-label">🚀 Ritmo da Meta</div>
            <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(necessarioPorDia)}</div>
            <div class="kpi-sub">por dia útil, nos ${diasRestantes} dia(s) restante(s)</div>
          </div>`;
      }

      // ── RITMO COM POTENCIAL: considera também Pendentes + Agendadas ──
      const emAnd = receitaEmAndamento(session.name, session.username);
      const potencial = atingimento + emAnd.total;
      const pctPot = meta > 0 ? Math.round((potencial / meta) * 100) : 0;
      const faltaPot = meta - potencial;
      let ritmoPotHtml;
      if (emAnd.qtd === 0) {
        ritmoPotHtml = `
          <div class="kpi-card azul">
            <div class="kpi-label">🚀 Ritmo c/ Pend. + Agend.</div>
            <div class="kpi-value" style="font-size:1.3rem;">—</div>
            <div class="kpi-sub">nenhuma ficha pendente ou agendada no mês</div>
          </div>`;
      } else if (faltaPot <= 0) {
        ritmoPotHtml = `
          <div class="kpi-card verde">
            <div class="kpi-label">🚀 Ritmo c/ Pend. + Agend.</div>
            <div class="kpi-value" style="font-size:1.3rem;">Meta garantida 🎉</div>
            <div class="kpi-sub">se as ${emAnd.qtd} ficha(s) em andamento instalarem: ${formatarMoedaMetas(potencial)} (${pctPot}%)</div>
          </div>`;
      } else if (diasRestantes <= 0) {
        ritmoPotHtml = `
          <div class="kpi-card vermelho">
            <div class="kpi-label">🚀 Ritmo c/ Pend. + Agend.</div>
            <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(faltaPot)}</div>
            <div class="kpi-sub">sem dias úteis restantes — potencial ${formatarMoedaMetas(potencial)} (${pctPot}%)</div>
          </div>`;
      } else {
        ritmoPotHtml = `
          <div class="kpi-card azul">
            <div class="kpi-label">🚀 Ritmo c/ Pend. + Agend.</div>
            <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(faltaPot / diasRestantes)}</div>
            <div class="kpi-sub">por dia útil · potencial ${formatarMoedaMetas(potencial)} (${pctPot}%) com ${emAnd.qtd} ficha(s) em andamento</div>
          </div>`;
      }

      kpisWrap.innerHTML = `
        <div class="kpi-card roxo">
          <div class="kpi-label">🎯 Meta de Receita</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(meta)}</div>
          <div class="kpi-sub">meta do período</div>
        </div>
        <div class="kpi-card verde">
          <div class="kpi-label">✅ Atingimento</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(atingimento)}</div>
          <div class="kpi-sub">${pct}% da meta</div>
        </div>
        <div class="kpi-card azul">
          <div class="kpi-label">📈 Projeção</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(projecao)}</div>
          <div class="kpi-sub">${pctProj}% da meta projetado</div>
        </div>
        <div class="kpi-card azul">
          <div class="kpi-label">📈 Projeção c/ Pend. + Agend.</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatarMoedaMetas(projecao + emAnd.total)}</div>
          <div class="kpi-sub">${meta > 0 ? Math.round(((projecao + emAnd.total) / meta) * 100) : 0}% da meta · projeção + ${formatarMoedaMetas(emAnd.total)} em andamento</div>
        </div>
        <div class="kpi-card laranja">
          <div class="kpi-label">📅 Dias Trabalhados</div>
          <div class="kpi-value">${diasTrab}/${diasUteis}</div>
          <div class="kpi-sub">dias úteis no período</div>
        </div>
        ${ritmoHtml}
        ${ritmoPotHtml}
        <div style="grid-column:1/-1;background:var(--white);padding:18px 20px;border-radius:var(--radius);box-shadow:var(--shadow);">
          <div class="bar-wrap" style="margin-bottom:0;">
            <div class="bar-label">Meta</div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.min(pct,100)}%;background:${pct>=100?'#16a34a':'var(--grad)'}"></div></div>
            <div class="bar-val">${pct}%</div>
          </div>
        </div>
      `;
    }

    if (session.role === 'admin') {
      document.getElementById('badge-metas').textContent = metas.length;
      const wrap = document.getElementById('tabela-metas');
      if (!metas.length) {
        wrap.innerHTML = `<div class="empty-state"><div class="icon">🎯</div><p>Nenhuma meta cadastrada na planilha.</p></div>`;
        return;
      }
      const rows = metas.map(m => {
        const nome        = m.vendedor || m.VENDEDOR || '—';
        const meta        = normalizarMoedaNum(m.meta_receita ?? m['META RECEITA'] ?? m.META_RECEITA);
        const atingimento = normalizarMoedaNum(m.atingimento ?? m.ATINGIMENTO);
        const diasTrab    = parseInt(m.dias_trabalhados ?? m['DIAS TRABALHADOS'] ?? m.DIAS_TRABALHADOS ?? 0, 10) || 0;
        const diasUteis   = parseInt(m.dias_uteis ?? m['DIAS UTEIS'] ?? m.DIAS_UTEIS ?? 0, 10) || 0;
        const projecao    = normalizarMoedaNum(m.projecao ?? m.PROJECAO);
        const pct         = meta > 0 ? Math.round((atingimento / meta) * 100) : 0;
        const diasRestantes = diasUteis - diasTrab;
        const faltaVender = meta - atingimento;
        const ritmo = faltaVender <= 0 ? '✅ Batida'
          : diasRestantes <= 0 ? '⚠️ Sem dias'
          : formatarMoedaMetas(faltaVender / diasRestantes) + '/dia';
        const andM = receitaEmAndamento(nome);
        const faltaPotM = meta - (atingimento + andM.total);
        const ritmoPot = andM.qtd === 0 ? '—'
          : faltaPotM <= 0 ? '✅ Garantida'
          : diasRestantes <= 0 ? '⚠️ Sem dias'
          : formatarMoedaMetas(faltaPotM / diasRestantes) + '/dia';
        return `<tr>
          <td class="td-nome">${nome}</td>
          <td class="td-valor">${formatarMoedaMetas(meta)}</td>
          <td class="td-valor">${formatarMoedaMetas(atingimento)}</td>
          <td>${pct}%</td>
          <td>${diasTrab}/${diasUteis}</td>
          <td class="td-valor">${formatarMoedaMetas(projecao)}</td>
          <td class="td-valor">${andM.qtd ? formatarMoedaMetas(projecao + andM.total) : '—'}</td>
          <td class="td-valor">${ritmo}</td>
          <td class="td-valor">${ritmoPot} <span style="color:var(--muted);font-size:.7rem;">(${andM.qtd})</span></td>
        </tr>`;
      }).join('');
      wrap.innerHTML = `<div class="tabela-wrap"><table>
        <thead><tr><th>Vendedor</th><th>Meta</th><th>Atingimento</th><th>%</th><th>Dias</th><th>Projeção</th><th>Proj. c/ Pend.+Agend.</th><th>Ritmo/dia</th><th>Ritmo c/ Pend.+Agend.</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
    }

    atualizarMiniResumo();
  }

  // ══════════════════════════════════════════════════════════════
  // MINI-RESUMO — cards clicáveis no topo da Nova Ficha, dão uma
  // prévia do Desempenho/Metas sem precisar trocar de aba.
  // ══════════════════════════════════════════════════════════════
  function atualizarMiniResumo() {
    if (!session) return;
    const minha = getMinhaMeta();
    const elMeta = document.getElementById('mini-meta-pct');
    if (elMeta) {
      if (minha) {
        const meta = normalizarMoedaNum(minha.meta_receita ?? minha['META RECEITA'] ?? minha.META_RECEITA);
        const atingimento = normalizarMoedaNum(minha.atingimento ?? minha.ATINGIMENTO);
        const pct = meta > 0 ? Math.round((atingimento / meta) * 100) : 0;
        elMeta.textContent = pct + '%';
      } else {
        elMeta.textContent = '—';
      }
    }

    const minhas = fichas.filter(f => session.role==='admin' || f.username_vendedor===session.username);
    const elConcluidas = document.getElementById('mini-concluidas');
    if (elConcluidas) elConcluidas.textContent = minhas.filter(f => f.status==='Instalada').length;

    const elSemana = document.getElementById('mini-fichas-semana');
    if (elSemana) {
      const seteDiasAtras = Date.now() - 7*24*60*60*1000;
      const naSemana = minhas.filter(f => (Number(f.id)||0) >= seteDiasAtras).length;
      elSemana.textContent = naSemana;
    }
  }


  // ══════════════════════════════════════════════════════════════
  // WIZARD DE ETAPAS — Nova Ficha (Cliente → Endereço → Plano → Revisão)
  //
  // Não muda nenhum dado nem o formato de envio: os 4 painéis
  // (.wizard-panel, ids wizard-panel-1..4) continuam com os MESMOS
  // campos/IDs de sempre, só escondidos/mostrados com CSS.
  // atualizarProgresso(), buscarPreco(), gerarTexto() e
  // enviarFicha() seguem funcionando normalmente.
  // ══════════════════════════════════════════════════════════════
  const TOTAL_ETAPAS = 4;
  let etapaAtual = 1;

  function irParaEtapa(n) {
    etapaAtual = n;
    document.querySelectorAll('.wizard-panel').forEach(p => {
      p.classList.toggle('ativo', p.id === 'wizard-panel-' + n);
    });
    document.querySelectorAll('.wizard-step-item').forEach(el => {
      const step = Number(el.dataset.step);
      el.classList.toggle('ativo', step === n);
      el.classList.toggle('concluido', step < n);
    });
    if (n === 3) buscarPreco();   // garante que a promoção Oferta Natal apareça ao entrar no Plano
    if (n === TOTAL_ETAPAS) renderResumoRevisao();
    window.scrollTo({top:0, behavior:'smooth'});
  }

  function marcarInvalido(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('campo-invalido');
    return el;
  }

  // Nenhuma etapa exige mais preenchimento para avançar — o vendedor
  // pode seguir mesmo com campos vazios. (O único bloqueio que sobra é
  // o de CPF preenchido porém inválido, tratado no index.html.)
  function validarEtapaAtual() {
    return true;
  }

  function avancarEtapa() {
    if (!validarEtapaAtual()) return;
    irParaEtapa(Math.min(etapaAtual + 1, TOTAL_ETAPAS));
  }

  function voltarEtapa() {
    irParaEtapa(Math.max(etapaAtual - 1, 1));
  }

  // Monta o resumo visual da etapa de Revisão, lido direto dos
  // campos do formulário — cada bloco tem um botão "Editar" que
  // volta pra etapa correspondente.
  function renderResumoRevisao() {
    const wrap = document.getElementById('resumo-revisao');
    if (!wrap) return;

    const linha = (label, valor, destaque) => `
      <div class="resumo-linha${destaque ? ' resumo-valor' : ''}">
        <span>${label}</span><strong>${valor || '—'}</strong>
      </div>`;

    const flagsRes = (w, sm) => [vl(w) === 'SIM' ? 'WhatsApp' : '', vl(sm) === 'SIM' ? 'SMS' : ''].filter(Boolean).join(' + ');
    const telComFlags = (campo, w, sm) => vl(campo) ? vl(campo) + (flagsRes(w, sm) ? ' (' + flagsRes(w, sm) + ')' : '') : '';
    const statusTxt = document.getElementById('status')?.selectedOptions?.[0]?.textContent || vl('status');

    const blocoCliente = `
      <div class="resumo-bloco">
        <div class="resumo-bloco-header">
          <span>👤 Cliente</span>
          <button class="resumo-editar" onclick="irParaEtapa(1)">✏️ Editar</button>
        </div>
        ${linha('Vendedor', vl('vendedor'))}
        ${linha('Status', statusTxt)}
        ${vl('contrato') ? linha('Contrato', vl('contrato')) : ''}
        ${vl('data_instalacao') ? linha('Data de Instalação', vl('data_instalacao')) : ''}
        ${linha('Nome', vl('nome'))}
        ${linha('CPF', vl('cpf'))}
        ${vl('cnpj') ? linha('CNPJ', vl('cnpj')) : ''}
        ${linha('Tel. de Contato', telComFlags('celular', 'tel1_whatsapp', 'tel1_sms'))}
        ${vl('sms') ? linha('Tel. de Contato 2', telComFlags('sms', 'tel2_whatsapp', 'tel2_sms')) : ''}
        ${linha('E-mail', vl('email'))}
      </div>`;

    const enderecoResumo = [vl('rua'), vl('numero')].filter(Boolean).join(', ');
    const blocoEndereco = `
      <div class="resumo-bloco">
        <div class="resumo-bloco-header">
          <span>📍 Endereço</span>
          <button class="resumo-editar" onclick="irParaEtapa(2)">✏️ Editar</button>
        </div>
        ${linha('Endereço', enderecoResumo)}
        ${linha('Bairro', vl('bairro'))}
        ${linha('Cidade', vl('cidade'))}
        ${linha('CEP', vl('cep'))}
      </div>`;

    const servicos = [
      ['🎄 Promoção',    nomePromo(vl('plano_promo'))],
      ['🌐 Banda Larga', vl('plano_banda')],
      ['🔀 Mesh',        vl('plano_mesh') ? vl('plano_mesh') + ' UN' : ''],
      ['📱 Controle',    vl('plano_controle')],
      ['📱 Pós',         vl('plano_pos')],
      ['📺 TV',          vl('plano_tv')],
      ['☎️ Fixo',        vl('plano_fixo')],
    ].filter(([, v]) => v);

    const servicosHtml = servicos.length
      ? servicos.map(([label, val]) => linha(label, val)).join('')
      : `<div class="resumo-vazio">Nenhum serviço selecionado ainda</div>`;

    // Detalhamento do preço: de onde vem cada valor (cálculo automático
    // pela tabela de preços — os campos não são mais editáveis à mão).
    let detalheHtml = '';
    if (detalhePreco.length) {
      detalheHtml = detalhePreco.map(([rotulo, valor, soPlano]) =>
        linha(soPlano ? rotulo + ' (só no Valor do Plano)' : rotulo, formatarValor(valor))
      ).join('');
    }

    const blocoPlano = `
      <div class="resumo-bloco">
        <div class="resumo-bloco-header">
          <span>📡 Plano</span>
          <button class="resumo-editar" onclick="irParaEtapa(3)">✏️ Editar</button>
        </div>
        ${servicosHtml}
        ${detalheHtml}
        ${linha('Receita', vl('mensalidade'), true)}
        ${linha('Valor do Plano', vl('debito'), true)}
        ${vl('valor_promocional') ? linha('Valor 6 Meses', vl('valor_promocional'), true) : ''}
        ${linha('Período de Instalação', vl('periodo'))}
      </div>`;

    const faltando = [];
    if (!vl('nome')) faltando.push('Nome do cliente');
    if (!vl('celular')) faltando.push('Tel. de Contato');
    if (!vl('mensalidade') && !vl('debito')) faltando.push('Valor do plano');
    const alertaHtml = faltando.length
      ? `<div class="resumo-bloco" style="background:#fffbeb;border:1px solid #fde68a;color:#92400e;">⚠️ Antes de enviar, confira: ${faltando.join(', ')}.</div>`
      : '';

    // Resumo curto (3 cartões) + todos os dados dentro de "Ver todos os dados".
    // Mesmos valores de antes — só muda como são apresentados.
    const esc2 = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const cartao = (titulo, etapa, grande, pequeno) => `
      <div class="resumo-card">
        <div class="resumo-card-topo">
          <span class="resumo-card-tit">${titulo}</span>
          <button type="button" class="resumo-editar" onclick="irParaEtapa(${etapa})">Editar</button>
        </div>
        <div class="resumo-card-grande">${esc2(grande) || '—'}</div>
        ${pequeno ? `<div class="resumo-card-pequeno">${esc2(pequeno)}</div>` : ''}
      </div>`;
    const planoGrande = servicos.map(([, val]) => val).join(' + ');
    const planoPequeno = [vl('mensalidade') ? 'Receita ' + vl('mensalidade') : '', vl('debito') ? 'Valor do Plano ' + vl('debito') : ''].filter(Boolean).join(' · ');
    const curto =
      cartao('Cliente', 1, vl('nome'), [vl('cpf') || vl('cnpj'), vl('celular')].filter(Boolean).join(' · ')) +
      cartao('Endereço', 2, enderecoResumo, [vl('bairro'), vl('cidade'), vl('cep')].filter(Boolean).join(' · ')) +
      cartao('Plano', 3, planoGrande, planoPequeno);
    const abertoAntes = wrap.querySelector('details.resumo-detalhes')?.open ? ' open' : '';
    wrap.innerHTML = alertaHtml + curto +
      `<details class="resumo-detalhes"${abertoAntes}><summary>Ver todos os dados</summary>${blocoCliente + blocoEndereco + blocoPlano}</details>`;
  }

  // ══════════════════════════════════════════════════════════════
  // EDIÇÃO DE FICHA DIRETO NO APP (admin)
  //
  // Até aqui, corrigir uma ficha exigia abrir a planilha do Google
  // Sheets manualmente. Agora o admin pode abrir "Todas as Fichas",
  // tocar em ✏️ e editar os campos no próprio app — ao salvar, a
  // MESMA linha na planilha é atualizada (ação action=atualizarFicha
  // no Code.gs), sem criar uma ficha duplicada.
  //
  // Importante: o botão ↩ (reGerarFicha) continua existindo só na
  // aba "Minhas Vendas" do vendedor, com o comportamento antigo de
  // reabrir os dados pra reenviar/duplicar. Já ✏️ (editarFichaAdmin)
  // só aparece pro admin em "Todas as Fichas" e faz uma edição real.
  // ══════════════════════════════════════════════════════════════
  let modoEdicao = false;
  let idEmEdicao = null;
  let fichaEditOriginal = null;

  function preencherFormularioComFicha(f) {
    const map = ['vendedor','status','data_instalacao','contrato','nome','cpf','cnpj','celular','sms','email','mae','rua','numero','complemento','bairro','cidade','cep','plano_banda','plano_mesh','plano_controle','plano_pos','dep_gratis','dep_pago','portabilidade','plano_tv','ponto_adicional','plano_fixo','mensalidade','debito','periodo','obs','tel1_whatsapp','tel1_sms','tel2_whatsapp','tel2_sms','ck_dados_conferidos','ck_tel_testado','ck_email_testado','tecnico_nome','tecnico_tel'];
    map.forEach(k => {
      const el = document.getElementById(k);
      if (!el) return;
      if ((k === 'status' || k === 'data_instalacao' || k === 'contrato') && session.role !== 'admin') return;
      if (k === 'periodo') garantirOpcaoPeriodo(f[k]);
      el.value = f[k] || '';
    });
    document.getElementById('criar_hp').value = f.criar_hp || '';
    document.getElementById('hp-sim').className = 'hp-btn' + (f.criar_hp === 'Sim' ? ' ativo-sim' : '');
    document.getElementById('hp-nao').className = 'hp-btn' + (f.criar_hp === 'Não' ? ' ativo-nao' : '');
    restaurarPill('plano_banda',    'pills-banda');
    restaurarMesh();
    restaurarPill('plano_controle', 'pills-controle');
    restaurarPill('plano_pos',      'pills-pos');
    restaurarPill('plano_tv',       'pills-tv');
    restaurarPill('plano_fixo',     'pills-fixo');
    restaurarPromoDaFicha(f);
    atualizarProgresso();
    if (typeof window.atualizarBarraPlano === 'function') window.atualizarBarraPlano();
    if (typeof window.atualizarChecklistUI === 'function') window.atualizarChecklistUI();
  }

  function mostrarBannerEdicao(f) {
    removerBannerEdicao();
    const pagina = document.getElementById('page-formulario');
    const referencia = document.getElementById('mini-resumo');
    if (!pagina || !referencia) return;
    const banner = document.createElement('div');
    banner.id = 'banner-edicao';
    banner.style.cssText = 'background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:.78rem;display:flex;justify-content:space-between;align-items:center;gap:10px;';
    banner.innerHTML = `<span>✏️ Editando ficha de <strong>${f.nome || '—'}</strong> — ao salvar, a mesma linha da planilha é atualizada.</span>
      <button onclick="cancelarEdicao()" style="background:none;border:1px solid #92400e;color:#92400e;border-radius:6px;padding:4px 10px;font-size:.72rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;">Cancelar</button>`;
    pagina.insertBefore(banner, referencia);
  }

  function removerBannerEdicao() {
    document.getElementById('banner-edicao')?.remove();
  }

  // Aviso (não bloqueia): mostra se já existe ficha com o mesmo CPF.
  // Vendedor só enxerga as fichas dele; admin enxerga todas.
  function avisarCPFDuplicado() {
    const box = document.getElementById('cpf-aviso');
    if (!box) return;
    const digitos = String(document.getElementById('cpf')?.value || '').replace(/\D/g, '');
    box.style.display = 'none';
    if (digitos.length !== 11) return;
    const achadas = fichas.filter(f =>
      String(f.cpf || '').replace(/\D/g, '') === digitos &&
      !(modoEdicao && String(f.id) === String(idEmEdicao)));
    if (!achadas.length) return;
    const f = achadas[achadas.length - 1];
    const detalhe = [f.nome, f.data_cadastro, f.status, session.role === 'admin' ? f.vendedor : ''].filter(Boolean).join(' • ');
    box.textContent = '⚠️ Já existe ' + (achadas.length > 1 ? achadas.length + ' fichas' : 'uma ficha') + ' com este CPF (' + detalhe + '). Pode continuar se for outra venda.';
    box.style.display = 'block';
  }

  function editarFichaAdmin(id) {
    if (session.role !== 'admin') { showToast('⚠️ Apenas administradores podem editar fichas diretamente no app.', 'warning'); return; }
    const f = fichas.find(x => String(x.id) === String(id));
    if (!f) { showToast('❌ Ficha não encontrada.', 'error'); return; }

    modoEdicao = true;
    idEmEdicao = f.id;
    fichaEditOriginal = f;
    fichaAtual = null;
    checkinCoords = f.checkin_lat ? { lat: f.checkin_lat, lng: f.checkin_lng } : null;

    preencherFormularioComFicha(f);
    mostrarBannerEdicao(f);

    const btn = document.getElementById('btn-enviar');
    if (btn) btn.innerHTML = '💾 SALVAR ALTERAÇÕES';
    const btnCheckin = document.getElementById('btn-checkin');
    if (btnCheckin) btnCheckin.style.display = 'none';

    mudarAba('formulario');
    irParaEtapa(1);
    showToast('✏️ Editando a ficha de ' + (f.nome || '') + ' — as alterações vão para a mesma linha da planilha.', 'info', 4500);
  }

  // Cancela a edição SEM salvar — limpa o formulário por completo
  // pra evitar que os dados da ficha antiga fiquem no ar e sejam
  // enviados sem querer como uma ficha NOVA (duplicando o cliente).
  function cancelarEdicao() {
    limpar();
    showToast('Edição cancelada.', 'info');
  }

  async function enviarEdicaoParaSheets(ficha) {
    const params = new URLSearchParams();
    Object.entries(ficha).forEach(([k, v]) => params.append(k, v || ''));
    params.set('action', 'atualizarFicha');
    params.set('token', session.token || '');
    params.set('editor_username', session.username);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(SHEETS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeout);
      const dados = await resp.json();
      return { ok: !!(dados && dados.status === 'ok'), msg: dados?.msg || '' };
    } catch (err) {
      clearTimeout(timeout);
      return { ok: false, msg: 'Falha de conexão.' };
    }
  }

  async function salvarEdicaoFicha() {
    const btn = document.getElementById('btn-enviar');
    gerarTexto();
    if (!fichaAtual) return;

    btn.innerHTML = '⏳ Salvando...';
    btn.disabled = true;
    setSyncStatus('loading', '⏳ Salvando alterações na planilha...');

    const resultado = await enviarEdicaoParaSheets(fichaAtual);

    if (resultado.ok) {
      const idx = fichas.findIndex(f => String(f.id) === String(fichaAtual.id));
      if (idx >= 0) fichas[idx] = fichaAtual; else fichas.push(fichaAtual);
      salvarFichas();
      setSyncStatus('ok', '✅ Ficha atualizada na planilha!');
      showToast('✅ Ficha de ' + fichaAtual.nome + ' atualizada!');
      renderTabelaMinhas();
      renderTabelaTodas();
      renderDashboard();
      limpar(); // sai do modo edição e limpa o formulário
    } else {
      setSyncStatus('erro',
        '❌ Não foi possível salvar as alterações. ' +
        '<button onclick="salvarEdicaoFicha()" style="background:none;border:none;color:#991b1b;font-weight:700;cursor:pointer;text-decoration:underline;padding:0;font-family:inherit">Tentar novamente</button>'
      );
      showToast('❌ ' + (resultado.msg || 'Falha ao salvar a edição.'), 'error', 5000);
      btn.innerHTML = '💾 SALVAR ALTERAÇÕES';
      btn.disabled = false;
    }

    setTimeout(() => hideSyncStatus(), 8000);
  }

  // ══════════════════════════════════════════════════════════════
  // REENVIO AUTOMÁTICO DAS FILAS (fichas, faltas, adiantamentos)
  //
  // Antes a fila só era reenviada ao abrir o app (3s depois) ou ao
  // tocar em "Atualizar"/"Tentar reenviar" — com o app aberto o dia
  // todo, a ficha ficava parada até alguém lembrar. Agora tenta
  // sozinho, para qualquer usuário (vendedor ou admin):
  //   • logo ao abrir o app e após o login
  //   • a cada 30 segundos
  //   • quando a internet volta ("online")
  //   • quando o app volta para a tela (PWA reaberto do 2º plano)
  // ══════════════════════════════════════════════════════════════
  function tentarReenvioAutomatico() {
    if (!session || !session.token) return;
    if (navigator.onLine === false) return;
    if (filaReenvio.length)       reenviarFila();
    if (filaFaltas.length)        reenviarFilaFaltas();
    if (filaAdiantamentos.length) reenviarFilaAdiantamentos();
  }
  setInterval(tentarReenvioAutomatico, 30000);
  window.addEventListener('online', tentarReenvioAutomatico);
  window.addEventListener('pageshow', tentarReenvioAutomatico);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tentarReenvioAutomatico();
  });
  setTimeout(tentarReenvioAutomatico, 500);   // logo ao abrir (init() já terá rodado)

  init();
  iniciarRotas();
