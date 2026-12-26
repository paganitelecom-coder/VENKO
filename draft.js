// Rascunho automático da ficha — LIGADO.
// - Salva sozinho enquanto o vendedor preenche (um rascunho por usuário, neste aparelho).
// - Ao abrir o app de novo, mostra "Continuar a ficha de X?" com Continuar / Descartar.
// - Restaura pelo MESMO caminho da edição (preencherFormularioComFicha), então
//   botões de plano, Mesh, promoção Natal, preço e progresso são recalculados pelo app.js
//   com as regras de sempre. Este arquivo não calcula preço nem mexe em regra nenhuma.
// - Apaga ao enviar a ficha e ao limpar o formulário (app.js chama window.limparRascunho).
// - Não salva durante a edição de uma ficha existente (modo admin).
(function () {
  const PREFIXO = 'venko_draft_v2_';
  const VALIDADE_MS = 12 * 60 * 60 * 1000; // 12 horas
  const CAMPOS = ['nome','cpf','cnpj','nascimento','celular','sms','email','mae','rua','numero','complemento',
    'bairro','cidade','cep','plano_banda','plano_mesh','plano_controle','plano_pos','dep_gratis','dep_pago',
    'portabilidade','plano_tv','ponto_adicional','plano_fixo','mensalidade','debito','periodo','obs',
    'tel1_whatsapp','tel1_sms','tel2_whatsapp','tel2_sms','ck_dados_conferidos','ck_tel_testado',
    'ck_email_testado','tecnico_nome','tecnico_tel'];
  // Campos que identificam "tem ficha em andamento" (evita salvar formulário vazio)
  const CHAVES_CONTEUDO = ['nome','cpf','cnpj','celular','email','mae','rua','cidade','cep'];

  let timer = null;
  let ativo = false;

  function usuario() {
    try {
      const s = JSON.parse(sessionStorage.getItem('venko_session') || 'null');
      return s && s.username ? String(s.username) : '';
    } catch (e) { return ''; }
  }
  function chave() { const u = usuario(); return u ? PREFIXO + u : ''; }
  function el(id) { return document.getElementById(id); }

  function removerAntigos() {
    try { localStorage.removeItem('venko_draft_v1'); } catch (e) {}
  }

  function limpar() {
    clearTimeout(timer);
    const k = chave();
    try { if (k) localStorage.removeItem(k); } catch (e) {}
    removerBanner();
  }
  window.limparRascunho = limpar;

  function removerBanner() {
    const b = el('banner-rascunho');
    if (b) b.remove();
  }

  function emEdicao() {
    try { return typeof modoEdicao !== 'undefined' && modoEdicao === true; } catch (e) { return false; }
  }

  function coletar() {
    const f = {};
    CAMPOS.forEach(id => { const e = el(id); if (e) f[id] = e.value || ''; });
    f.criar_hp = (el('criar_hp') || {}).value || '';
    f.promocao = (el('plano_promo') || {}).value || '';
    return f;
  }

  function temConteudo(f) {
    return CHAVES_CONTEUDO.some(k => String(f[k] || '').trim() !== '');
  }

  function salvar() {
    const k = chave();
    if (!k || !ativo || emEdicao()) return;
    const f = coletar();
    if (!temConteudo(f)) { try { localStorage.removeItem(k); } catch (e) {} return; }
    let etapa = 1;
    try { if (typeof etapaAtual !== 'undefined') etapa = etapaAtual; } catch (e) {}
    try {
      localStorage.setItem(k, JSON.stringify({ t: Date.now(), etapa: etapa, f: f }));
    } catch (e) {}
  }

  function agendar() {
    if (!ativo) return;
    clearTimeout(timer);
    timer = setTimeout(salvar, 700);
  }

  function ler() {
    const k = chave();
    if (!k) return null;
    try {
      const d = JSON.parse(localStorage.getItem(k) || 'null');
      if (!d || !d.f || !d.t) return null;
      if (Date.now() - d.t > VALIDADE_MS) { localStorage.removeItem(k); return null; }
      return d;
    } catch (e) { return null; }
  }

  function restaurar(d) {
    try {
      preencherFormularioComFicha(d.f);
      if (typeof buscarPreco === 'function') { try { buscarPreco(); } catch (e) {} }
      if (typeof irParaEtapa === 'function' && d.etapa > 1) irParaEtapa(d.etapa);
    } catch (e) {
      console.warn('Rascunho: falha ao restaurar', e);
    }
  }

  function mostrarBanner(d) {
    const pagina = el('page-formulario');
    if (!pagina || el('banner-rascunho')) return;
    const quem = (d.f.nome || '').trim();
    const b = document.createElement('div');
    b.id = 'banner-rascunho';
    b.setAttribute('role', 'region');
    b.setAttribute('aria-label', 'Rascunho salvo');
    b.style.cssText = 'background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:.82rem;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;';
    const txt = document.createElement('span');
    txt.style.flex = '1 1 180px';
    txt.textContent = '📝 Você tem uma ficha em andamento' + (quem ? ' de ' + quem : '') + '. Continuar de onde parou?';
    const bts = document.createElement('span');
    bts.style.cssText = 'display:flex;gap:8px;';
    const bOk = document.createElement('button');
    bOk.type = 'button';
    bOk.textContent = 'Continuar';
    bOk.style.cssText = 'background:#1d4ed8;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:.8rem;font-weight:700;cursor:pointer;font-family:inherit;min-height:40px;';
    bOk.onclick = function () { removerBanner(); restaurar(d); };
    const bNo = document.createElement('button');
    bNo.type = 'button';
    bNo.textContent = 'Descartar';
    bNo.style.cssText = 'background:none;border:1px solid #1e3a8a;color:#1e3a8a;border-radius:8px;padding:8px 14px;font-size:.8rem;font-weight:700;cursor:pointer;font-family:inherit;min-height:40px;';
    bNo.onclick = function () { limpar(); };
    bts.appendChild(bOk); bts.appendChild(bNo);
    b.appendChild(txt); b.appendChild(bts);
    const ref = el('mini-resumo');
    if (ref && ref.parentNode === pagina) pagina.insertBefore(b, ref);
    else pagina.insertBefore(b, pagina.firstChild);
  }

  function iniciar() {
    removerAntigos();
    if (!chave()) return; // sem sessão (tela de login): nada a fazer
    ativo = true;
    const pagina = el('page-formulario');
    if (!pagina) return;
    ['input', 'change', 'click'].forEach(ev => pagina.addEventListener(ev, agendar, true));
    // Garante o salvamento ao sair/trocar de aba do navegador
    document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(timer); salvar(); } });
    window.addEventListener('pagehide', () => { clearTimeout(timer); salvar(); });

    const d = ler();
    if (d && !emEdicao()) mostrarBanner(d);
  }

  // app.js e init() rodam depois deste arquivo: espera a página carregar por completo.
  if (document.readyState === 'complete') setTimeout(iniciar, 300);
  else window.addEventListener('load', function () { setTimeout(iniciar, 300); });
})();
