// ============================================
// CARRERA TELECOM - Google Apps Script (FINAL + LOGIN + DELETAR + FALTAS/ADIANTAMENTOS + METAS + LOGINS + CNPJ + DATA DE INSTALAÇÃO)
// ============================================
// Publicar como: Qualquer pessoa (até anônimos)
// Abas esperadas na planilha:
//   - "Fichas"         -> dados das vendas
//   - "USUARIOS"       -> Username | Password | Name | Role
//   - "Precos"         -> TIPO | OPCAO | GRUPO | VALOR_SOZINHO | VALOR_COM_MOVEL | VALOR_COM_TV | VALOR_COM_MOVEL_E_TV
//   - "CIDADES"        -> CIDADE | GRUPO
//   - "FALTAS"         -> ID | DATA_REGISTRO | USERNAME | VENDEDOR | DATA | MOTIVO
//   - "ADIANTAMENTOS"  -> ID | DATA_REGISTRO | USERNAME | VENDEDOR | DATA | VALOR | OBS
//   - "META"           -> VENDEDOR | META RECEITA | ATINGIMENTO | DIAS TRABALHADOS | DIAS UTEIS | PROJEÇÃO
//   - "LOGINS"         -> ID | DATA_HORA | USERNAME | VENDEDOR | LAT | LNG
// ============================================

const SHEET_ID    = "1SoLmRCyNsnIRPu9uJNrsL52HQA59f-Av2Elh_dZ3H10";
const SHEET_NAME  = "Fichas";
const USERS_SHEET = "USUARIOS";
const CIDADES_SHEET = "CIDADES";
const FALTAS_SHEET = "FALTAS";
const ADIANTAMENTOS_SHEET = "ADIANTAMENTOS";
const META_SHEET = "META";
const LOGINS_SHEET = "LOGINS";

// ══════════════════════════════════════════════════════════════
// ESCRITA SEGURA CONTRA FILTRO — substitui sheet.appendRow().
//
// PROBLEMA: sheet.appendRow() resolve internamente "qual é a próxima
// linha útil" olhando para o estado de exibição da planilha. Quando
// existe um FILTRO COMUM (Dados > Criar um filtro, diferente de
// "Modo de exibição de filtro") ativo na aba e, no momento da
// chamada, ele deixa ZERO linhas visíveis, appendRow() FALHA
// SILENCIOSAMENTE: não lança erro, não escreve nada — a linha some
// antes de chegar na planilha. Foi isso que causava fichas do dia
// "sumindo" quando alguém deixava a planilha filtrada.
//
// SOLUÇÃO: calcular explicitamente a próxima linha via getLastRow()
// (que reflete a última linha com conteúdo real, e É imune a
// filtro/linhas ocultas) e escrever com setValues() num range
// absoluto — isso nunca depende do estado de exibição da planilha.
// ══════════════════════════════════════════════════════════════
// Se a aba tiver menos colunas do que a linha a gravar, o setValues() daria erro
// ("coordenadas fora das dimensões") e a ficha NÃO entraria. Isto cria as que faltam.
function garantirColunas_(sheet, quantidade) {
  const atual = sheet.getMaxColumns();
  if (atual < quantidade) sheet.insertColumnsAfter(atual, quantidade - atual);
}

function appendRowSeguro_(sheet, rowData) {
  garantirColunas_(sheet, rowData.length);
  const proximaLinha = sheet.getLastRow() + 1;
  sheet.getRange(proximaLinha, 1, 1, rowData.length).setValues([rowData]);
}

// ══════════════════════════════════════════════════════════════
// CACHE DE USUÁRIOS — evita reabrir a planilha a cada login.
// TTL de 5 minutos: qualquer criação/remoção de usuário já invalida
// o cache na hora (ver invalidarCacheUsuarios_), então o único
// "atraso" possível é ver um usuário novo só depois de até 5 min
// SE o cache não tiver sido invalidado por algum motivo.
// ══════════════════════════════════════════════════════════════
const CACHE_KEY_USUARIOS = "usuarios_raw_v1";
const CACHE_TTL_USUARIOS = 300; // segundos (5 min)

// OTIMIZAÇÃO: aceita opcionalmente "ss" (a planilha já aberta pelo
// chamador, ex: handleBootstrap). Se não vier, abre normalmente —
// mantém compatibilidade com todas as chamadas isoladas que já
// existiam (login, action=usuarios, etc.).
function getUsuariosRaw_(ss) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEY_USUARIOS);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* cache corrompido, recarrega abaixo */ }
  }

  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(USERS_SHEET);
  if (!sheet) return [];

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const idxUser = headers.indexOf("username");
  const idxPass = headers.indexOf("password");
  const idxRole = headers.indexOf("role");
  const idxNome = headers.indexOf("name");

  const usuarios = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    usuarios.push({
      linha: i + 1, // linha real na planilha, útil pra migração de senha
      username: String(row[idxUser] || "").trim().toLowerCase(),
      password: String(row[idxPass] || ""),
      name: row[idxNome] || "",
      role: String(row[idxRole] || "vendor").trim().toLowerCase()
    });
  }

  try {
    cache.put(CACHE_KEY_USUARIOS, JSON.stringify(usuarios), CACHE_TTL_USUARIOS);
  } catch (e) {
    // Se a lista for grande demais pro cache (>100KB), simplesmente
    // segue sem cachear — não quebra o login, só não acelera.
  }

  return usuarios;
}

function invalidarCacheUsuarios_() {
  CacheService.getScriptCache().remove(CACHE_KEY_USUARIOS);
}

// ══════════════════════════════════════════════════════════════
// CACHE DO BOOTSTRAP — o bootstrap faz 7 leituras completas de
// planilha (fichas, precos, cidades, usuarios, faltas, adiant.,
// metas). Sem cache, TODO login e TODO clique em "Atualizar"
// refaz isso do zero — essa era a causa da lentidão no login.
// TTL curto (45s): rápido pra buscas simultâneas (ex: vários
// vendedores logando de manhã), e invalidado na hora em qualquer
// escrita (ver invalidarCacheBootstrap_ chamado nos handlers de
// inserir/deletar/addUsuario/addFalta/addAdiantamento), então
// ninguém vê dado desatualizado por mais que alguns segundos.
// ══════════════════════════════════════════════════════════════
const CACHE_KEY_BOOTSTRAP = "bootstrap_raw_v1";
const CACHE_TTL_BOOTSTRAP = 45; // segundos

function invalidarCacheBootstrap_() {
  CacheService.getScriptCache().remove(CACHE_KEY_BOOTSTRAP);
}

// Devolve o role (minúsculo) de um username, usando o cache de
// usuários já existente. Usado pra proteger endpoints admin-only
// (ex: listagem de LOGINS) sem depender do que o front-end alega
// ser — o front manda o username, o servidor confere o role real.
function getRoleDoUsuario_(username) {
  const u = String(username || "").trim().toLowerCase();
  if (!u) return null;
  const usuarios = getUsuariosRaw_();
  const found = usuarios.find(x => x.username === u);
  return found ? found.role : null;
}

// ══════════════════════════════════════════════════════════════
// AUTENTICAÇÃO POR TOKEN DE SESSÃO
//
// Antes, o servidor confiava no "username" que o app dizia ser (e várias
// ações — listar, deletar, addUsuario, faltas, adiantamentos, metas — nem
// conferiam nada). Agora:
//   • No login o servidor gera um token aleatório (guardado no cache com o
//     usuário) e devolve ao app.
//   • O app manda o token em toda chamada; o servidor descobre QUEM é e
//     QUAL o perfil (admin/vendor) pelo token — nunca pelo que o app diz.
//   • O token vale 6h e é renovado a cada uso (expira só após 6h parado).
//
// EXIGIR_TOKEN = false  → modo de TRANSIÇÃO: quem manda token é validado
//   de verdade; quem não manda (app antigo ainda em cache nos aparelhos)
//   continua funcionando como antes. Use enquanto atualiza o app/login.
// EXIGIR_TOKEN = true   → TODA chamada precisa de token válido. Só mude
//   para true depois que login.html e app.js novos estiverem publicados
//   e testados.
// ══════════════════════════════════════════════════════════════
const EXIGIR_TOKEN = true;
const CACHE_PREFIX_TOKEN = "tok_";
const TTL_TOKEN = 21600;            // 6h (máximo do CacheService), renovado a cada uso
const MAX_TENTATIVAS_LOGIN = 8;     // erros de senha por usuário...
const JANELA_TENTATIVAS_LOGIN = 600; // ...dentro de 10 minutos

// Ações que NÃO exigem login
const ACOES_PUBLICAS_ = ["login", "logout"];
// Ações que exigem perfil ADMIN. Qualquer ação fora das duas listas
// (usuarios, precos, cidades, bootstrap, addLoginCheckin e o envio de
// ficha) exige apenas estar logado.
const ACOES_ADMIN_ = [
  "listar", "deletar", "atualizarFicha", "atualizarDataInstalacao", "atualizarStatus",
  "addUsuario", "deletarUsuario",
  "faltas", "addFalta", "deletarFalta",
  "adiantamentos", "addAdiantamento", "deletarAdiantamento",
  "metas", "logins", "limparLogins"
];

function criarToken_(username) {
  const token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  CacheService.getScriptCache().put(
    CACHE_PREFIX_TOKEN + token,
    JSON.stringify({ username: String(username || "").trim().toLowerCase(), criado: Date.now() }),
    TTL_TOKEN
  );
  return token;
}

// Devolve { username, role } do dono do token, ou null se o token não
// existe/expirou/o usuário foi removido. O perfil vem SEMPRE da aba
// USUARIOS (via cache), então mudar um perfil ou remover um usuário
// vale na hora, mesmo com token ainda ativo.
function autenticar_(params) {
  const token = String((params && params.token) || "").trim();
  if (!token) return null;

  const cache = CacheService.getScriptCache();
  const raw = cache.get(CACHE_PREFIX_TOKEN + token);
  if (!raw) return null;

  let info;
  try { info = JSON.parse(raw); } catch (e) { return null; }

  const role = getRoleDoUsuario_(info.username);
  if (!role) { cache.remove(CACHE_PREFIX_TOKEN + token); return null; }

  cache.put(CACHE_PREFIX_TOKEN + token, raw, TTL_TOKEN); // renova (janela deslizante)
  return { username: info.username, role: role };
}

function erroAuth_(semPermissao) {
  return jsonOut({
    success: false,
    status: "erro",
    erro: semPermissao ? "SEM_PERMISSAO" : "AUTH",
    msg: semPermissao
      ? "Você não tem permissão para fazer isso."
      : "Sessão expirada. Saia e entre novamente."
  });
}

// null = pode seguir; senão devolve a resposta de erro.
function exigirLogado_(params) {
  if (autenticar_(params)) return null;
  if (!EXIGIR_TOKEN && !(params && params.token)) return null; // transição: app antigo
  return erroAuth_(false);
}

function exigirAdmin_(params) {
  const auth = autenticar_(params);
  if (auth) return auth.role === "admin" ? null : erroAuth_(true);
  if (!EXIGIR_TOKEN && !(params && params.token)) return null; // transição: app antigo
  return erroAuth_(false);
}

function verificarAcesso_(action, params) {
  if (ACOES_PUBLICAS_.indexOf(action) >= 0) return null;
  if (ACOES_ADMIN_.indexOf(action) >= 0) return exigirAdmin_(params);
  return exigirLogado_(params);
}

function handleLogout(params) {
  const token = String((params && params.token) || "").trim();
  if (token) CacheService.getScriptCache().remove(CACHE_PREFIX_TOKEN + token);
  return jsonOut({ status: "ok" });
}

// Para os testes manuais no editor: gera um token válido de um usuário real.
// Ex.: handleListarLogins({ token: tokenTeste_("paulo") })
function tokenTeste_(username) {
  return criarToken_(username || "paulo");
}

function doGet(e) {
  try {
    const params = e.parameter || {};
    const action = params.action;

    const bloqueio = verificarAcesso_(action, params);
    if (bloqueio) return bloqueio;

    if (action === "login")    return handleLogin(params);
    if (action === "logout")   return handleLogout(params);
    if (action === "precos")   return handlePrecos_();
    if (action === "cidades")  return handleCidades();
    if (action === "listar")   return handleListar();
    if (action === "deletar")  return handleDeletar(params);
    if (action === "atualizarFicha") return handleAtualizarFicha(params);
    if (action === "atualizarDataInstalacao") return handleAtualizarDataInstalacao(params);
    if (action === "atualizarStatus") return handleAtualizarStatus(params);

    // Usuários
    if (action === "usuarios")        return handleListarUsuarios();
    if (action === "addUsuario")      return handleAddUsuario(params);
    if (action === "deletarUsuario")  return handleDeletarUsuario(params);

    // Faltas / Adiantamentos
    if (action === "faltas")               return handleListarFaltas();
    if (action === "addFalta")             return handleAddFalta(params);
    if (action === "deletarFalta")         return handleDeletarFalta(params);
    if (action === "adiantamentos")        return handleListarAdiantamentos();
    if (action === "addAdiantamento")      return handleAddAdiantamento(params);
    if (action === "deletarAdiantamento")  return handleDeletarAdiantamento(params);

    // Metas
    if (action === "metas")    return handleListarMetas();

    // Logins (check-in automático de acesso)
    if (action === "addLoginCheckin")  return handleAddLoginCheckin(params);
    if (action === "logins")           return handleListarLogins(params);
    if (action === "limparLogins")     return handleLimparLogins(params);

    // Bootstrap — carrega tudo que o app precisa numa única chamada
    if (action === "bootstrap") return handleBootstrap(params);

    // Caso não seja nenhuma "action" conhecida, trata como envio de ficha
    return handleInserirFicha(params);

  } catch (error) {
    return jsonOut({
      success: false,
      status: "erro",
      msg: "Erro no servidor: " + error.message,
      erro: "SERVER_ERROR"
    });
  }
}

// doPost espelha o doGet — o front-end pode enviar por POST (form-urlencoded)
// para as ações sensíveis (login, addUsuario, envio de ficha) sem expor
// dados na URL/logs. e.parameter funciona igual em POST x-www-form-urlencoded.
function doPost(e) {
  return doGet(e);
}

// ============================================
// LOGIN (agora usando cache — ver getUsuariosRaw_ acima)
// ============================================
function handleLogin(params) {
  const username = String(params.username || "").trim().toLowerCase();
  const password = String(params.password || "");

  if (!username || !password) {
    return jsonOut({ status: "erro", msg: "Usuário e senha são obrigatórios." });
  }

  // Limite de tentativas: após MAX_TENTATIVAS_LOGIN erros em 10 min, bloqueia
  // o login desse usuário por alguns minutos (freia adivinhação de senha).
  const cacheLogin = CacheService.getScriptCache();
  const chaveTentativas = "tent_" + username;
  const tentativas = parseInt(cacheLogin.get(chaveTentativas) || "0", 10);
  if (tentativas >= MAX_TENTATIVAS_LOGIN) {
    return jsonOut({ status: "erro", msg: "Muitas tentativas. Aguarde alguns minutos e tente de novo." });
  }

  const usuarios = getUsuariosRaw_();
  if (!usuarios.length) {
    return jsonOut({ status: "erro", msg: "Aba 'USUARIOS' não encontrada ou vazia." });
  }

  const passHash = hashPassword_(password);

  for (const u of usuarios) {
    if (u.username !== username) continue;

    // Aceita hash (novo padrão) OU texto puro (contas antigas ainda não migradas)
    const bateHash = u.password === passHash;
    const batePuro = u.password === password;

    if (bateHash || batePuro) {
      // Auto-migração silenciosa: se ainda estava em texto puro, grava o
      // hash agora. Esse é o único caso em que reabrimos a planilha
      // durante o login — e só acontece uma vez por usuário antigo.
      if (batePuro && !bateHash) {
        try {
          const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(USERS_SHEET);
          sheet.getRange(u.linha, 2).setValue(passHash); // coluna 2 = Password
          invalidarCacheUsuarios_();
        } catch (migErr) {
          console.log("Falha ao migrar senha para hash: " + migErr.message);
        }
      }
      cacheLogin.remove(chaveTentativas);
      const token = criarToken_(u.username);
      return jsonOut({
        status: "ok",
        token: token,
        user: {
          username: u.username,
          name: u.name || u.username,
          role: u.role,
          token: token
        }
      });
    }
  }

  cacheLogin.put(chaveTentativas, String(tentativas + 1), JANELA_TENTATIVAS_LOGIN);
  return jsonOut({ status: "erro", msg: "Usuário ou senha inválidos." });
}

// Gera hash SHA-256 em hexadecimal de uma string (usado pra senha)
function hashPassword_(texto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(texto), Utilities.Charset.UTF_8);
  return bytes.map(b => {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

// ══════════════════════════════════════════════════════════════
// USUÁRIOS — action=usuarios / addUsuario / deletarUsuario
// ══════════════════════════════════════════════════════════════
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver getUsuariosRaw_ acima.
function handleListarUsuarios(ss) {
  const usuarios = getUsuariosRaw_(ss).map(u => ({
    username: u.username,
    name: u.name,
    role: u.role
  }));
  return jsonOut({ status: "ok", usuarios: usuarios });
}

function handleAddUsuario(params) {
  const username = String(params.username || "").trim().toLowerCase();
  const password = String(params.password || "");
  const name     = String(params.name || "").trim();
  const role     = String(params.role || "vendor").trim().toLowerCase();

  if (!username || !password || !name) {
    return jsonOut({ status: "erro", msg: "Usuário, senha e nome são obrigatórios." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(USERS_SHEET);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'USUARIOS' não encontrada." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    const values = sheet.getDataRange().getValues();
    const headers = values[0].map(h => String(h).trim().toLowerCase());
    const idxUser = headers.indexOf("username");

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][idxUser] || "").trim().toLowerCase() === username) {
        return jsonOut({ status: "erro", msg: "Esse nome de usuário já existe." });
      }
    }

    // Ordem fixa: Username | Password | Name | Role — senha gravada como hash
    appendRowSeguro_(sheet, [username, hashPassword_(password), name, role]);
    invalidarCacheUsuarios_();
    invalidarCacheBootstrap_();

    const timestamp = new Date().toLocaleString('pt-BR');
    console.log(`👤 [${timestamp}] Usuário criado: ${username} (${role})`);

    return jsonOut({ status: "ok", msg: "Usuário criado com sucesso.", username: username });
  } finally {
    lock.releaseLock();
  }
}

function handleDeletarUsuario(params) {
  const username = String(params.username || "").trim().toLowerCase();
  if (!username) return jsonOut({ status: "erro", msg: "Usuário não informado para exclusão." });

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(USERS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'USUARIOS' não encontrada." });

  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const idxUser = headers.indexOf("username");

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idxUser] || "").trim().toLowerCase() === username) {
      sheet.deleteRow(i + 1);
      invalidarCacheUsuarios_();
      invalidarCacheBootstrap_();
      return jsonOut({ status: "ok", msg: "Usuário excluído com sucesso.", username: username });
    }
  }

  return jsonOut({ status: "erro", msg: "Usuário não encontrado (username: " + username + ")." });
}

// ══════════════════════════════════════════════════════════════
// NOVA LÓGICA DE PREÇOS — action=precos
// ══════════════════════════════════════════════════════════════
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador, ex: handleBootstrap) em vez de sempre abrir de novo.
function handlePrecos_(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName('Precos');

  if (!sheet) {
    return jsonOut({
      status: 'erro',
      msg: 'Aba "Precos" não encontrada. Verifique o nome da aba na planilha.'
    });
  }

  const dados = sheet.getDataRange().getValues();
  if (dados.length < 2) {
    return jsonOut({ status: 'ok', precos: [] });
  }

  const cabecalho = dados[0].map(h => String(h).trim().toUpperCase());
  const precos = [];

  for (let i = 1; i < dados.length; i++) {
    const linha = dados[i];
    if (linha.every(c => c === '' || c === null)) continue;

    const obj = {};
    cabecalho.forEach((nomeCol, idx) => {
      obj[nomeCol] = linha[idx];
    });
    precos.push(obj);
  }

  return jsonOut({ status: 'ok', precos: precos });
}

// ============================================
// CIDADES
// ============================================
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver comentário em handlePrecos_ acima.
function handleCidades(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(CIDADES_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'CIDADES' não encontrada.", cidades: [] });

  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h).trim());
  const cidades = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    headers.forEach((h, idx) => obj[h] = row[idx]);
    cidades.push(obj);
  }

  return jsonOut({ status: "ok", cidades: cidades });
}

// ============================================
// LISTAR FICHAS
// ============================================
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver comentário em handlePrecos_ acima.
function handleListar(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(SHEET_NAME);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'Fichas' não encontrada.", fichas: [] });

  const values = sheet.getDataRange().getDisplayValues();
  const fichas = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    COLUNAS_FICHA.forEach((chave, idx) => obj[chave] = row[idx]);
    fichas.push(obj);
  }

  return jsonOut({ status: "ok", fichas: fichas });
}

// ============================================
// DELETAR FICHA (exclusão real na planilha)
// ============================================
// OTIMIZADO: em vez de ler a planilha inteira (todas as colunas de
// todas as linhas) só para achar o ID, lê apenas a coluna do ID.
// Muito mais rápido conforme o histórico de fichas cresce.
function handleDeletar(params) {
  const id = String(params.id || "").trim();

  if (!id) {
    return jsonOut({ status: "erro", msg: "ID não informado para exclusão." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'Fichas' não encontrada." });
  }

  const idIndex = COLUNAS_FICHA.indexOf("id");
  if (idIndex < 0) {
    return jsonOut({ status: "erro", msg: "Coluna 'id' não configurada em COLUNAS_FICHA." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }

  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      // Lê SÓ a coluna do id (1 coluna) em vez da planilha inteira.
      const idColValues = sheet.getRange(2, idIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idColValues.length; i++) {
        if (String(idColValues[i][0]) === id) {
          sheet.deleteRow(i + 2); // +2: idColValues começa na linha 2 da planilha
          invalidarCacheBootstrap_();

          const timestamp = new Date().toLocaleString('pt-BR');
          console.log(`🗑 [${timestamp}] Ficha excluída da planilha - ID: ${id}`);

          return jsonOut({
            status: "ok",
            msg: "Ficha excluída com sucesso.",
            id: id
          });
        }
      }
    }

    return jsonOut({ status: "erro", msg: "Ficha não encontrada na planilha (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ============================================
// EDITAR FICHA (atualização em linha — admin only)
// ============================================
// Diferente de handleInserirFicha (que sempre faz appendRow numa
// linha NOVA), esta função ATUALIZA a linha existente que já tem o
// mesmo "id" — usada pelo botão ✏️ "Editar" no app (aba "Todas as
// Fichas"), pra corrigir uma ficha sem precisar abrir a planilha
// manualmente e sem duplicar o registro do cliente.
//
// Segurança: exige params.editor_username e confere pelo cache de
// usuários (getRoleDoUsuario_) que quem está chamando é realmente
// admin — não confia no que o front-end alega ser.
function handleAtualizarFicha(params) {
  const role = getRoleDoUsuario_(params.editor_username);
  if (role !== "admin") {
    return jsonOut({ status: "erro", msg: "Apenas administradores podem editar fichas diretamente no app." });
  }

  const id = String(params.id || "").trim();
  if (!id) {
    return jsonOut({ status: "erro", msg: "ID não informado para edição." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'Fichas' não encontrada." });
  }

  const idIndex = COLUNAS_FICHA.indexOf("id");
  if (idIndex < 0) {
    return jsonOut({ status: "erro", msg: "Coluna 'id' não configurada em COLUNAS_FICHA." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }

  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const idColValues = sheet.getRange(2, idIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idColValues.length; i++) {
        if (String(idColValues[i][0]) === id) {
          const linhaReal = i + 2; // +2: idColValues começa na linha 2 da planilha
          const dadosAtualizados = obterDadosOrdenados(params);
          garantirColunas_(sheet, COLUNAS_FICHA.length);
          sheet.getRange(linhaReal, 1, 1, COLUNAS_FICHA.length).setValues([dadosAtualizados]);
          invalidarCacheBootstrap_();

          const timestamp = new Date().toLocaleString('pt-BR');
          console.log(`✏️ [${timestamp}] Ficha editada pelo app - ID: ${id} | Editor: ${params.editor_username}`);

          return jsonOut({
            status: "ok",
            msg: "Ficha atualizada com sucesso.",
            id: id
          });
        }
      }
    }

    return jsonOut({ status: "erro", msg: "Ficha não encontrada na planilha (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ============================================
// ATUALIZAR SÓ A DATA DE INSTALAÇÃO (admin only)
// ============================================
// Atalho usado pelo campo de data na lista "Todas as Fichas": grava
// APENAS a célula da coluna DATA_INSTALACAO na linha da ficha (achada
// pelo "id"), sem tocar em nenhuma outra coluna e sem criar linha nova.
// Segurança: confere pelo cache de usuários que quem chamou é admin.
// Janelas de instalação aceitas ao gravar o período pela Agenda.
const PERIODOS_VALIDOS = ["08:00-12:00", "13:00-16:00", "16:00-19:00"];

function handleAtualizarDataInstalacao(params) {
  const role = getRoleDoUsuario_(params.editor_username);
  if (role !== "admin") {
    return jsonOut({ status: "erro", msg: "Apenas administradores podem definir a data de instalação." });
  }

  const id = String(params.id || "").trim();
  if (!id) {
    return jsonOut({ status: "erro", msg: "ID não informado." });
  }

  const data = String(params.data_instalacao || "").trim();
  if (data && !/^\d{2}\/\d{2}\/\d{4}$/.test(data)) {
    return jsonOut({ status: "erro", msg: "Data inválida — use DD/MM/AAAA." });
  }

  // PERÍODO (opcional): só é gravado se vier no pedido. Vazio = limpa.
  const temPeriodo = Object.prototype.hasOwnProperty.call(params, "periodo");
  const periodo = String(params.periodo || "").trim();
  if (temPeriodo && periodo && PERIODOS_VALIDOS.indexOf(periodo) < 0) {
    return jsonOut({ status: "erro", msg: "Período inválido." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'Fichas' não encontrada." });
  }

  const idIndex  = COLUNAS_FICHA.indexOf("id");
  const dataIndex = COLUNAS_FICHA.indexOf("data_instalacao");
  const periodoIndex = COLUNAS_FICHA.indexOf("periodo");
  if (idIndex < 0 || dataIndex < 0) {
    return jsonOut({ status: "erro", msg: "Colunas 'id' / 'data_instalacao' não configuradas em COLUNAS_FICHA." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }

  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const idColValues = sheet.getRange(2, idIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idColValues.length; i++) {
        if (String(idColValues[i][0]) === id) {
          // Formato texto ("@") para a planilha NÃO reinterpretar 05/09/2026
          // como data no formato de outro país — grava exatamente o que foi digitado.
          sheet.getRange(i + 2, dataIndex + 1).setNumberFormat("@").setValue(data);
          if (temPeriodo && periodoIndex >= 0) {
            sheet.getRange(i + 2, periodoIndex + 1).setNumberFormat("@").setValue(periodo);
          }
          invalidarCacheBootstrap_();

          const timestamp = new Date().toLocaleString('pt-BR');
          console.log(`📅 [${timestamp}] Data de instalação atualizada - ID: ${id} | Data: ${data || '(vazia)'} | Editor: ${params.editor_username}`);

          return jsonOut({ status: "ok", msg: "Data de instalação salva.", id: id, data_instalacao: data });
        }
      }
    }

    return jsonOut({ status: "erro", msg: "Ficha não encontrada na planilha (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ============================================
// ATUALIZAR SÓ O STATUS DA FICHA (admin only)
// ============================================
// Usado pelo seletor de status da lista "Todas as Fichas": grava APENAS
// a célula da coluna STATUS na linha da ficha (achada pelo "id"), sem
// tocar em nenhuma outra coluna e sem criar linha nova.
const STATUS_VALIDOS = ["Agendada", "Instalada", "Pendente", "Cancelada"];

function handleAtualizarStatus(params) {
  const role = getRoleDoUsuario_(params.editor_username);
  if (role !== "admin") {
    return jsonOut({ status: "erro", msg: "Apenas administradores podem alterar o status." });
  }

  const id = String(params.id || "").trim();
  if (!id) {
    return jsonOut({ status: "erro", msg: "ID não informado." });
  }

  const novoStatus = String(params.novo_status || "").trim();
  if (STATUS_VALIDOS.indexOf(novoStatus) < 0) {
    return jsonOut({ status: "erro", msg: "Status inválido: " + novoStatus });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'Fichas' não encontrada." });
  }

  const idIndex     = COLUNAS_FICHA.indexOf("id");
  const statusIndex = COLUNAS_FICHA.indexOf("status");
  if (idIndex < 0 || statusIndex < 0) {
    return jsonOut({ status: "erro", msg: "Colunas 'id' / 'status' não configuradas em COLUNAS_FICHA." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }

  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const idColValues = sheet.getRange(2, idIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idColValues.length; i++) {
        if (String(idColValues[i][0]) === id) {
          sheet.getRange(i + 2, statusIndex + 1).setValue(novoStatus);
          invalidarCacheBootstrap_();

          const timestamp = new Date().toLocaleString('pt-BR');
          console.log(`🔄 [${timestamp}] Status atualizado - ID: ${id} | Novo status: ${novoStatus} | Editor: ${params.editor_username}`);

          return jsonOut({ status: "ok", msg: "Status atualizado.", id: id, novo_status: novoStatus });
        }
      }
    }

    return jsonOut({ status: "erro", msg: "Ficha não encontrada na planilha (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ============================================
// INSERIR FICHA
// ============================================
// OTIMIZADO: a checagem de duplicata agora lê SÓ a coluna do ID
// (1 coluna) em vez da planilha inteira (33 colunas), que era o
// principal motivo do envio de fichas ficar mais lento conforme o
// histórico crescia.
//
// CORREÇÃO (fila de reenvio): antes exigia "nome" E "id". Se o vendedor
// enviasse uma ficha com o nome em branco, o servidor recusava para
// sempre ("Dados incompletos") e a ficha ficava presa na fila de
// reenvio do app. Agora só o "id" é obrigatório — a ficha entra na
// planilha mesmo sem nome (o admin vê e corrige).
function handleInserirFicha(params) {
  if (!params || Object.keys(params).length === 0) {
    return jsonOut({
      success: false,
      msg: "Acesso negado - Dados obrigatórios ausentes",
      erro: "ACESSO_INVALIDO"
    });
  }

  if (!params.id) {
    return jsonOut({
      success: false,
      msg: "Dados incompletos - id é obrigatório",
      erro: "DADOS_INCOMPLETOS"
    });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) {
    return jsonOut({
      success: false,
      msg: "Aba 'Fichas' não encontrada na planilha",
      erro: "ABA_NAO_ENCONTRADA"
    });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({
      success: false,
      msg: "Servidor ocupado, tente novamente em alguns segundos",
      erro: "LOCK_TIMEOUT"
    });
  }

  try {
    const idIndex = COLUNAS_FICHA.indexOf("id"); // 0-based
    const lastRow = sheet.getLastRow();

    if (idIndex >= 0 && lastRow > 1) {
      const idColValues = sheet.getRange(2, idIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idColValues.length; i++) {
        if (String(idColValues[i][0]) === String(params.id)) {
          return jsonOut({
            success: true,
            msg: "Ficha já estava salva (reenvio identificado)",
            id: params.id,
            nome: params.nome || "",
            duplicata: true
          });
        }
      }
    }

    // DATA DE INSTALAÇÃO — só administradores podem definir. O servidor
    // confere o role REAL (pelo username_vendedor que veio na ficha) e
    // descarta o valor se quem enviou não for admin, mesmo que alguém
    // tenha burlado o bloqueio do formulário no navegador.
    // Com token válido, a identidade e o perfil vêm do TOKEN (não do que a
    // ficha alega): o dono da ficha é sempre quem está logado, e só admin
    // pode definir status diferente de "Pendente" e a data de instalação.
    // Sem token (modo de transição), mantém o comportamento antigo.
    const auth = autenticar_(params);
    const ehAdmin = auth ? auth.role === "admin"
                         : getRoleDoUsuario_(params.username_vendedor) === "admin";
    const paramsSeguros = Object.assign({}, params, {
      data_instalacao: ehAdmin ? (params.data_instalacao || "") : ""
    });
    if (auth) {
      paramsSeguros.username_vendedor = auth.username;
      if (!ehAdmin) paramsSeguros.status = "Pendente";
    }

    const orderedData = obterDadosOrdenados(paramsSeguros);
    appendRowSeguro_(sheet, orderedData);
    invalidarCacheBootstrap_();

    const timestamp = new Date().toLocaleString('pt-BR');
    console.log(`✅ [${timestamp}] Ficha inserida: ${params.nome || '(sem nome)'} (ID: ${params.id}) | Vendedor: ${params.vendedor || 'N/A'}`);

    return jsonOut({
      success: true,
      msg: "Ficha recebida com sucesso",
      id: params.id,
      nome: params.nome || "",
      timestamp: new Date().toISOString(),
      linhas_totais: lastRow
    });
  } finally {
    lock.releaseLock();
  }
}

// ══════════════════════════════════════════════════════════════
// COLUNAS_FICHA — mapeia por POSIÇÃO as colunas da aba "Fichas".
// IMPORTANTE: novas colunas SEMPRE entram no final da lista, nunca
// no meio — inserir no meio desalinharia (deslocaria) os dados já
// gravados nas linhas antigas da planilha, que foram escritos com
// a ordem anterior. "dep_gratis" e "dep_pago" foram adicionados no
// final por esse motivo, mesmo aparecendo no formulário entre Pós
// e Portabilidade. "ponto_adicional" foi adicionado pelo mesmo
// motivo, mesmo aparecendo dentro do serviço TV no formulário.
// Ao usar essas chaves aqui, crie também as colunas "DEP_GRATIS",
// "DEP_PAGO" e "PONTO_ADICIONAL" no final da aba "Fichas" na
// planilha (depois da última coluna existente).
//
// "data_edicao" e "editado_por" (histórico de quem editou a ficha no
// app) NÃO estão nesta lista porque essas colunas não existem na aba
// "Fichas" desta planilha. Como a lista é lida por POSIÇÃO, uma chave
// aqui sem coluna correspondente desloca todas as seguintes (foi o que
// fez a DATA_INSTALACAO ir parar na coluna errada). Se um dia quiser
// esse histórico: crie as colunas "DATA_EDICAO" e "EDITADO_POR" no FINAL
// da aba (depois de DATA_INSTALACAO) e acrescente as duas chaves no FINAL
// desta lista, nessa mesma ordem.
//
// NOVO: "cnpj" — campo de pessoa jurídica na ficha. Pelo mesmo
// motivo de sempre, entrou no FINAL da lista, mesmo aparecendo no
// formulário logo abaixo do CPF. Crie a coluna "CNPJ" como ÚLTIMA
// coluna da aba "Fichas" (e faça isso com a planilha SEM filtro
// aplicado).
//
// NOVO: "data_instalacao" — data da instalação, definida só por
// administradores (ver handleInserirFicha). Entrou no FINAL da lista
// (depois de "cnpj"), mesmo aparecendo no formulário ao lado de
// "Criar HP". Posição na planilha: CNPJ = coluna AL (38) e
// DATA_INSTALACAO = coluna AM (39), a última da aba "Fichas".
//
// NOVO (formulário com checklist e Tel. de Contato): 10 colunas no FINAL,
// colunas AN a AX (40 a 50), nesta ordem:
//   AN PROMOCAO           nome da Oferta Natal escolhida (vazio se nenhuma)
//   AO TEL1_WHATSAPP      SIM/NÃO — o Tel. de Contato tem WhatsApp?
//   AP TEL1_SMS           SIM/NÃO — o Tel. de Contato recebe SMS?
//   AQ TEL2_WHATSAPP      SIM/NÃO — o Tel. de Contato 2 tem WhatsApp?
//   AR TEL2_SMS           SIM/NÃO — o Tel. de Contato 2 recebe SMS?
//   AS CK_DADOS_CONFERIDOS  SIM/NÃO — conferiu nome, CPF e telefone com o cliente?
//   AT CK_TEL_TESTADO       SIM/NÃO — telefone recebe SMS e ligação? testou?
//   AU CK_EMAIL_TESTADO     SIM/NÃO — e-mail válido? testou?
//   AV TECNICO_NOME       quem vai receber o técnico
//   AW TECNICO_TEL        telefone de quem vai receber o técnico
//   AX CK_ENDERECO_CONFERIDO  SIM/NÃO — conferiu o endereço de instalação com o cliente?
// Rode UMA vez no editor: prepararColunasFichas() — cria os cabeçalhos.
// "Valor 6 Meses" continua FORA do Sheets (decisão anterior).
// ══════════════════════════════════════════════════════════════
const COLUNAS_FICHA = [
  "data_cadastro",
  "vendedor",
  "status",
  "criar_hp",
  "nome",
  "cpf",
  "rg",
  "nascimento",
  "mae",
  "celular",
  "sms",
  "email",
  "rua",
  "numero",
  "complemento",
  "bairro",
  "cidade",
  "cep",
  "plano_banda",
  "plano_controle",
  "plano_pos",
  "portabilidade",
  "plano_tv",
  "plano_fixo",
  "mensalidade",
  "debito",
  "taxa",
  "vencimento",
  "periodo",
  "obs",
  "checkin_url",
  "id",
  "username_vendedor",
  "plano_mesh",
  "dep_gratis",
  "dep_pago",
  "ponto_adicional",
  "cnpj",
  "data_instalacao",
  "promocao",
  "tel1_whatsapp",
  "tel1_sms",
  "tel2_whatsapp",
  "tel2_sms",
  "ck_dados_conferidos",
  "ck_tel_testado",
  "ck_email_testado",
  "tecnico_nome",
  "tecnico_tel",
  "ck_endereco_conferido"
];

function obterDadosOrdenados(params) {
  return COLUNAS_FICHA.map(chave => params[chave] || "");
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ══════════════════════════════════════════════════════════════
// FALTAS
// ══════════════════════════════════════════════════════════════
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver comentário em handlePrecos_ acima.
function handleListarFaltas(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(FALTAS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'FALTAS' não encontrada.", faltas: [] });

  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return jsonOut({ status: "ok", faltas: [] });

  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const faltas = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    headers.forEach((h, idx) => obj[h] = row[idx]);
    faltas.push(obj);
  }

  return jsonOut({ status: "ok", faltas: faltas });
}

function handleAddFalta(params) {
  if (!params.id || !params.data) {
    return jsonOut({ status: "erro", msg: "Dados incompletos para registrar falta." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(FALTAS_SHEET);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'FALTAS' não encontrada." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === String(params.id)) {
        return jsonOut({ status: "ok", msg: "Falta já estava registrada (reenvio identificado).", id: params.id, duplicata: true });
      }
    }

    appendRowSeguro_(sheet, [
      params.id,
      params.data_registro || new Date().toLocaleDateString('pt-BR'),
      params.username || "",
      params.vendedor || "",
      params.data || "",
      params.motivo || ""
    ]);
    invalidarCacheBootstrap_();

    const timestamp = new Date().toLocaleString('pt-BR');
    console.log(`📅 [${timestamp}] Falta registrada - Vendedor: ${params.vendedor || 'N/A'} | Data: ${params.data}`);

    return jsonOut({ status: "ok", msg: "Falta registrada com sucesso.", id: params.id });
  } finally {
    lock.releaseLock();
  }
}

function handleDeletarFalta(params) {
  const id = String(params.id || "").trim();
  if (!id) return jsonOut({ status: "erro", msg: "ID não informado para exclusão." });

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(FALTAS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'FALTAS' não encontrada." });

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === id) {
        sheet.deleteRow(i + 1);
        invalidarCacheBootstrap_();
        return jsonOut({ status: "ok", msg: "Falta excluída com sucesso.", id: id });
      }
    }
    return jsonOut({ status: "erro", msg: "Registro de falta não encontrado (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ══════════════════════════════════════════════════════════════
// ADIANTAMENTOS
// ══════════════════════════════════════════════════════════════
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver comentário em handlePrecos_ acima.
function handleListarAdiantamentos(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(ADIANTAMENTOS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'ADIANTAMENTOS' não encontrada.", adiantamentos: [] });

  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return jsonOut({ status: "ok", adiantamentos: [] });

  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const adiantamentos = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    headers.forEach((h, idx) => obj[h] = row[idx]);
    adiantamentos.push(obj);
  }

  return jsonOut({ status: "ok", adiantamentos: adiantamentos });
}

function handleAddAdiantamento(params) {
  if (!params.id || !params.data || !params.valor) {
    return jsonOut({ status: "erro", msg: "Dados incompletos para registrar adiantamento." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(ADIANTAMENTOS_SHEET);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'ADIANTAMENTOS' não encontrada." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === String(params.id)) {
        return jsonOut({ status: "ok", msg: "Adiantamento já estava registrado (reenvio identificado).", id: params.id, duplicata: true });
      }
    }

    appendRowSeguro_(sheet, [
      params.id,
      params.data_registro || new Date().toLocaleDateString('pt-BR'),
      params.username || "",
      params.vendedor || "",
      params.data || "",
      params.valor || "",
      params.obs || ""
    ]);
    invalidarCacheBootstrap_();

    const timestamp = new Date().toLocaleString('pt-BR');
    console.log(`💵 [${timestamp}] Adiantamento registrado - Vendedor: ${params.vendedor || 'N/A'} | Valor: ${params.valor}`);

    return jsonOut({ status: "ok", msg: "Adiantamento registrado com sucesso.", id: params.id });
  } finally {
    lock.releaseLock();
  }
}

function handleDeletarAdiantamento(params) {
  const id = String(params.id || "").trim();
  if (!id) return jsonOut({ status: "erro", msg: "ID não informado para exclusão." });

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(ADIANTAMENTOS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'ADIANTAMENTOS' não encontrada." });

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === id) {
        sheet.deleteRow(i + 1);
        invalidarCacheBootstrap_();
        return jsonOut({ status: "ok", msg: "Adiantamento excluído com sucesso.", id: id });
      }
    }
    return jsonOut({ status: "erro", msg: "Registro de adiantamento não encontrado (ID: " + id + ")." });
  } finally {
    lock.releaseLock();
  }
}

// ══════════════════════════════════════════════════════════════
// METAS — action=metas
// ══════════════════════════════════════════════════════════════
// OTIMIZAÇÃO: aceita opcionalmente "ss" (planilha já aberta pelo
// chamador). Ver comentário em handlePrecos_ acima.
function handleListarMetas(ss) {
  const sheet = (ss || SpreadsheetApp.openById(SHEET_ID)).getSheetByName(META_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'META' não encontrada.", metas: [] });

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return jsonOut({ status: "ok", metas: [] });

  const headers = values[0].map(h =>
    String(h).trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '_')
  );

  const metas = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    headers.forEach((h, idx) => obj[h] = row[idx]);
    metas.push(obj);
  }

  return jsonOut({ status: "ok", metas: metas });
}

// ══════════════════════════════════════════════════════════════
// LOGINS — action=addLoginCheckin / logins / limparLogins
// ══════════════════════════════════════════════════════════════
function handleAddLoginCheckin(params) {
  const username = String(params.username || "").trim().toLowerCase();
  const lat = String(params.lat || "").trim();
  const lng = String(params.lng || "").trim();

  if (!username || !lat || !lng) {
    return jsonOut({ status: "ok", msg: "Sem dados de localização — nada registrado.", registrado: false });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(LOGINS_SHEET);
  if (!sheet) {
    return jsonOut({ status: "erro", msg: "Aba 'LOGINS' não encontrada." });
  }

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }
  try {
    appendRowSeguro_(sheet, [
      Utilities.getUuid(),
      new Date().toLocaleString('pt-BR'),
      username,
      params.vendedor || "",
      lat,
      lng
    ]);
    return jsonOut({ status: "ok", msg: "Login registrado.", registrado: true });
  } finally {
    lock.releaseLock();
  }
}

function handleListarLogins(params) {
  const role = getRoleDoUsuario_(params.username);
  if (role !== "admin") {
    return jsonOut({ status: "erro", msg: "Acesso restrito ao administrador.", logins: [] });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(LOGINS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'LOGINS' não encontrada.", logins: [] });

  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return jsonOut({ status: "ok", logins: [] });

  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const logins = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === "")) continue;
    const obj = {};
    headers.forEach((h, idx) => obj[h] = row[idx]);
    logins.push(obj);
  }

  logins.reverse();

  return jsonOut({ status: "ok", logins: logins });
}

function handleLimparLogins(params) {
  const role = getRoleDoUsuario_(params.username);
  if (role !== "admin") {
    return jsonOut({ status: "erro", msg: "Acesso restrito ao administrador." });
  }

  const dias = parseInt(params.dias, 10);
  if (!dias || dias <= 0) {
    return jsonOut({ status: "erro", msg: "Informe quantos dias de histórico manter (parâmetro 'dias', ex: dias=180)." });
  }

  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(LOGINS_SHEET);
  if (!sheet) return jsonOut({ status: "erro", msg: "Aba 'LOGINS' não encontrada." });

  const lock = LockService.getScriptLock();
  const conseguiuLock = lock.tryLock(10000);
  if (!conseguiuLock) {
    return jsonOut({ status: "erro", msg: "Servidor ocupado, tente novamente em alguns segundos.", erro: "LOCK_TIMEOUT" });
  }

  try {
    const values = sheet.getDataRange().getValues();
    if (values.length < 2) {
      return jsonOut({ status: "ok", msg: "Nenhum registro para limpar.", removidos: 0 });
    }

    const headers = values[0].map(h => String(h).trim().toLowerCase());
    const idxData = headers.indexOf("data_hora");
    if (idxData < 0) {
      return jsonOut({ status: "erro", msg: "Coluna 'DATA_HORA' não encontrada na aba LOGINS." });
    }

    const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    let removidos = 0;

    for (let i = values.length - 1; i >= 1; i--) {
      const dataStr = values[i][idxData];
      const data = new Date(dataStr);
      if (isNaN(data.getTime())) continue;
      if (data < limite) {
        sheet.deleteRow(i + 1);
        removidos++;
      }
    }

    const timestamp = new Date().toLocaleString('pt-BR');
    console.log(`🧹 [${timestamp}] Limpeza de LOGINS: ${removidos} registro(s) removido(s) (mais de ${dias} dias).`);

    return jsonOut({ status: "ok", msg: `${removidos} registro(s) removido(s).`, removidos: removidos });
  } finally {
    lock.releaseLock();
  }
}

// ══════════════════════════════════════════════════════════════
// BOOTSTRAP — action=bootstrap
// ══════════════════════════════════════════════════════════════
// CACHEADO (45s) + FILTRO POR VENDEDOR: admin recebe tudo; vendedor
// recebe todas as fichas dele que estão na planilha. O "limite" de
// período é a própria planilha: na virada do mês a aba Fichas é
// arquivada e deixada em branco, então o vendedor passa a ver só o
// mês novo — sem depender do relógio do servidor.
//
// OTIMIZAÇÃO (a que resolveu a lentidão de ~4s no login): antes,
// cada uma das 7 chamadas abaixo (handleListar, handlePrecos_,
// handleCidades, handleListarUsuarios, handleListarFaltas,
// handleListarAdiantamentos, handleListarMetas) fazia seu próprio
// SpreadsheetApp.openById(SHEET_ID) — ou seja, a planilha era aberta
// 7 VEZES seguidas. Agora a planilha é aberta UMA ÚNICA VEZ aqui
// (const ss) e passada pra cada função — elas aceitam esse "ss"
// opcional e, se vier preenchido, reaproveitam em vez de reabrir.
// Chamadas isoladas (action=listar, action=precos etc.) continuam
// funcionando normalmente, pois "ss" fica undefined nesses casos.
function handleBootstrap(params) {
  params = params || {};
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEY_BOOTSTRAP);
  let resultado = null;

  if (cached) {
    try { resultado = JSON.parse(cached); } catch (e) { resultado = null; }
  }

  if (!resultado) {
    const t0 = Date.now();
    try {
      const ss = SpreadsheetApp.openById(SHEET_ID); // abre a planilha UMA vez só

      resultado = {
        status: "ok",
        fichas:        JSON.parse(handleListar(ss).getContent()).fichas || [],
        precos:        JSON.parse(handlePrecos_(ss).getContent()).precos || [],
        cidades:       JSON.parse(handleCidades(ss).getContent()).cidades || [],
        usuarios:      JSON.parse(handleListarUsuarios(ss).getContent()).usuarios || [],
        faltas:        JSON.parse(handleListarFaltas(ss).getContent()).faltas || [],
        adiantamentos: JSON.parse(handleListarAdiantamentos(ss).getContent()).adiantamentos || [],
        metas:         JSON.parse(handleListarMetas(ss).getContent()).metas || []
      };

      try {
        cache.put(CACHE_KEY_BOOTSTRAP, JSON.stringify(resultado), CACHE_TTL_BOOTSTRAP);
      } catch (e) { /* payload grande demais pro cache — segue sem cachear */ }

      console.log("⏱ Bootstrap sem cache levou " + (Date.now() - t0) + "ms — fichas:" +
        resultado.fichas.length + " precos:" + resultado.precos.length +
        " usuarios:" + resultado.usuarios.length);
    } catch (error) {
      return jsonOut({ status: "erro", msg: "Erro ao montar bootstrap: " + error.message });
    }
  }

  // ══════════════════════════════════════════════════════════════
  // FILTRO POR VENDEDOR (SEM filtro de data).
  // Admin continua recebendo TODAS as fichas (precisa pra "Todas as
  // Fichas"). Vendedor só recebe as fichas dele (username_vendedor).
  // Não refaz a leitura da planilha — usa o mesmo "resultado" já
  // cacheado acima, só corta o que é devolvido nesta chamada.
  // ══════════════════════════════════════════════════════════════
  // Com token válido, quem pediu e o perfil vêm do TOKEN — não dá mais para
  // ver as fichas de outro vendedor só digitando o login dele.
  const auth = autenticar_(params);
  const role = auth ? auth.role : getRoleDoUsuario_(params.username);
  if (role !== "admin") {
    const username = String((auth ? auth.username : params.username) || "").trim().toLowerCase();

    const fichasFiltradas = (resultado.fichas || []).filter(f =>
      String(f.username_vendedor || "").trim().toLowerCase() === username
    );

    return jsonOut(Object.assign({}, resultado, { fichas: fichasFiltradas }));
  }

  return jsonOut(resultado);
}

// ══════════════════════════════════════════════════════════════
// MIGRAÇÃO DE STATUS — rode UMA vez pelo editor:
//   migrarStatusConcluidaParaInstalada()
// Troca "Concluída" por "Instalada" na coluna STATUS da aba Fichas.
// ══════════════════════════════════════════════════════════════
function migrarStatusConcluidaParaInstalada() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) { console.error("❌ Aba 'Fichas' não encontrada."); return; }

  const col = COLUNAS_FICHA.indexOf("status") + 1;
  const last = sheet.getLastRow();
  if (last < 2) { console.log("Nada para migrar."); return; }

  const rng = sheet.getRange(2, col, last - 1, 1);
  let n = 0;
  const novos = rng.getValues().map(r => {
    if (String(r[0]).trim() === "Conclu\u00edda") { n++; return ["Instalada"]; }
    return r;
  });
  rng.setValues(novos);
  invalidarCacheBootstrap_();
  console.log("✅ " + n + " ficha(s) migrada(s) de Concluída para Instalada.");
}

// ══════════════════════════════════════════════════════════════
// ITEM 5 — VERIFICAÇÃO DIÁRIA DE CONFIGURAÇÃO COM ALERTA POR E-MAIL
// ══════════════════════════════════════════════════════════════
function listarAbasFaltantes_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const esperadas = ["Fichas", "USUARIOS", "Precos", "CIDADES", "FALTAS", "ADIANTAMENTOS", "META", "LOGINS"];
  return esperadas.filter(nome => !ss.getSheetByName(nome));
}

function verificarConfiguracaoDiaria_() {
  try {
    const faltando = listarAbasFaltantes_();
    const timestamp = new Date().toLocaleString('pt-BR');

    if (faltando.length === 0) {
      console.log(`✅ [${timestamp}] Verificação diária: todas as abas OK.`);
      return;
    }

    const destinatario = Session.getEffectiveUser().getEmail();
    const corpo =
      `⚠️ VENKO — Verificação diária de configuração\n\n` +
      `[${timestamp}] As seguintes abas esperadas NÃO foram encontradas na planilha:\n\n` +
      faltando.map(n => "- " + n).join("\n") +
      `\n\nPlanilha: https://docs.google.com/spreadsheets/d/${SHEET_ID}\n\n` +
      `Isso costuma acontecer quando uma aba é renomeada ou excluída por engano. ` +
      `Os recursos do VENKO que dependem dessa(s) aba(s) vão parar de funcionar até isso ser corrigido.`;

    MailApp.sendEmail(destinatario, "⚠️ VENKO — Aba(s) ausente(s) na planilha", corpo);
    console.log(`⚠️ [${timestamp}] Alerta enviado para ${destinatario} — abas ausentes: ${faltando.join(', ')}`);
  } catch (err) {
    console.error("❌ Erro na verificação diária de configuração: " + err.message);
  }
}

function configurarTriggerVerificacaoDiaria() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'verificarConfiguracaoDiaria_') ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('verificarConfiguracaoDiaria_')
    .timeBased()
    .everyDays(1)
    .atHour(7)
    .create();

  console.log("✅ Trigger diário configurado — verificarConfiguracaoDiaria_ vai rodar todo dia por volta das 7h e avisar por e-mail se alguma aba sumir.");
}

// ============================================
// TESTES MANUAIS (executar pelo editor)
// ============================================
// ATENÇÃO: NUNCA coloque senhas reais aqui. Use um usuário de teste
// dedicado (ex: "teste2" abaixo) — nunca a conta real do paulo.
function testarLogin() {
  const result = handleLogin({ username: "teste2", password: "SENHA_DE_TESTE_AQUI" });
  console.log(result.getContent());
}

function testarListarUsuarios() {
  const result = handleListarUsuarios();
  console.log(result.getContent());
}

function testarAddUsuario() {
  const result = handleAddUsuario({
    username: "teste2",
    password: "teste2@26",
    name: "Teste 2",
    role: "vendedor"
  });
  console.log(result.getContent());
}

function testarEnvio() {
  const testParams = {
    id: String(Date.now()),
    data_cadastro: new Date().toLocaleDateString('pt-BR'),
    username_vendedor: "admin",
    vendedor: "Admin Teste",
    status: "Teste",
    nome: "Cliente Teste - " + new Date().toLocaleTimeString(),
    cpf: "123.456.789-00",
    celular: "(47) 99999-9999",
    email: "teste@email.com",
    rua: "Rua Teste",
    numero: "123",
    bairro: "Centro",
    cidade: "Blumenau",
    cep: "88010-000",
    plano_banda: "300 MB",
    mensalidade: "R$ 99,90"
  };

  const result = handleInserirFicha(testParams);
  console.log(result.getContent());
}

// Teste específico do campo novo: envia uma ficha PJ com CNPJ
// preenchido — confira depois na planilha se a coluna "CNPJ"
// recebeu o valor.
function testarEnvioComCnpj() {
  const testParams = {
    id: String(Date.now()),
    data_cadastro: new Date().toLocaleDateString('pt-BR'),
    username_vendedor: "admin",
    vendedor: "Admin Teste",
    status: "Teste",
    nome: "EMPRESA TESTE LTDA - " + new Date().toLocaleTimeString(),
    cpf: "",
    cnpj: "12.345.678/0001-90",
    celular: "(47) 99999-9999",
    cidade: "Blumenau",
    plano_banda: "500MB",
    mensalidade: "R$ 129,90",
    debito: "R$ 129,90"
  };
  const result = handleInserirFicha(testParams);
  console.log(result.getContent());
}

// Teste da DATA DE INSTALAÇÃO (rode pelo editor e confira a aba Fichas):
//   • ficha enviada por um ADMIN  -> a coluna DATA_INSTALACAO deve vir preenchida
//   • ficha enviada por um VENDEDOR -> a coluna DATA_INSTALACAO deve vir VAZIA
// Ajuste os dois usernames abaixo para um admin e um vendedor reais da
// aba USUARIOS (o role é conferido no servidor, não no que o app alega).
function testarDataInstalacao() {
  const base = {
    data_cadastro: new Date().toLocaleDateString('pt-BR'),
    status: "Teste",
    cidade: "Blumenau",
    plano_banda: "500MB",
    mensalidade: "R$ 129,90",
    data_instalacao: "25/09/2026"
  };

  const comoAdmin = handleInserirFicha(Object.assign({}, base, {
    id: String(Date.now()),
    username_vendedor: "paulo",            // <- um ADMIN real
    vendedor: "Admin Teste",
    nome: "TESTE DATA INSTALACAO (ADMIN) - " + new Date().toLocaleTimeString()
  }));
  console.log("ADMIN: " + comoAdmin.getContent());

  const comoVendedor = handleInserirFicha(Object.assign({}, base, {
    id: String(Date.now() + 1),
    username_vendedor: "mailton",          // <- um VENDEDOR real
    vendedor: "Vendedor Teste",
    nome: "TESTE DATA INSTALACAO (VENDEDOR) - " + new Date().toLocaleTimeString()
  }));
  console.log("VENDEDOR: " + comoVendedor.getContent());
}

// ══════════════════════════════════════════════════════════════
// PREPARAR COLUNAS NOVAS — rode UMA vez pelo editor: prepararColunasFichas()
// Cria (se faltar) as colunas AN:AW e escreve os cabeçalhos, copiando a
// formatação do cabeçalho da coluna AM. Não mexe em nenhuma coluna existente
// e não apaga nada. Pode rodar de novo sem problema.
// ══════════════════════════════════════════════════════════════
const CABECALHOS_NOVOS_FICHA_ = {
  promocao: "PROMOCAO",
  tel1_whatsapp: "TEL1_WHATSAPP",
  tel1_sms: "TEL1_SMS",
  tel2_whatsapp: "TEL2_WHATSAPP",
  tel2_sms: "TEL2_SMS",
  ck_dados_conferidos: "CK_DADOS_CONFERIDOS",
  ck_tel_testado: "CK_TEL_TESTADO",
  ck_email_testado: "CK_EMAIL_TESTADO",
  tecnico_nome: "TECNICO_NOME",
  tecnico_tel: "TECNICO_TEL",
  ck_endereco_conferido: "CK_ENDERECO_CONFERIDO"
};

function prepararColunasFichas() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) { console.error("❌ Aba 'Fichas' não encontrada."); return; }

  garantirColunas_(sheet, COLUNAS_FICHA.length);

  const colRef = COLUNAS_FICHA.indexOf("data_instalacao") + 1;   // AM: referência de formatação
  const chaves = Object.keys(CABECALHOS_NOVOS_FICHA_);
  let criados = 0;

  chaves.forEach(chave => {
    const col = COLUNAS_FICHA.indexOf(chave) + 1;
    if (col < 1) { console.error("❌ '" + chave + "' não está em COLUNAS_FICHA."); return; }
    const cel = sheet.getRange(1, col);
    const atual = String(cel.getValue()).trim();
    if (atual === "") {
      sheet.getRange(1, colRef).copyTo(cel, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      cel.setValue(CABECALHOS_NOVOS_FICHA_[chave]);
      criados++;
    } else if (atual.toUpperCase() !== CABECALHOS_NOVOS_FICHA_[chave]) {
      console.warn("⚠️ Coluna " + col + " já tem o cabeçalho '" + atual + "' (esperado '" + CABECALHOS_NOVOS_FICHA_[chave] + "'). Confira se ela está livre antes de usar o app novo.");
    }
  });

  invalidarCacheBootstrap_();
  console.log("✅ Colunas preparadas — " + criados + " cabeçalho(s) criado(s). Total de colunas esperado: " + COLUNAS_FICHA.length + ".");
}

// OPCIONAL — rode só se quiser que os cabeçalhos tenham os mesmos nomes do formulário.
// Só troca o TEXTO do cabeçalho (as posições não mudam, o app continua igual).
// ATENÇÃO: se alguma fórmula/aba (ex.: META) procura a coluna pelo NOME do
// cabeçalho, confira antes de rodar.
//   celular → TEL_CONTATO · sms → TEL_CONTATO_2 · mensalidade → RECEITA · debito → VALOR_DO_PLANO
function renomearCabecalhosFichas() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) { console.error("❌ Aba 'Fichas' não encontrada."); return; }
  const novos = { celular: "TEL_CONTATO", sms: "TEL_CONTATO_2", mensalidade: "RECEITA", debito: "VALOR_DO_PLANO" };
  Object.keys(novos).forEach(chave => {
    const col = COLUNAS_FICHA.indexOf(chave) + 1;
    const cel = sheet.getRange(1, col);
    console.log("Coluna " + col + ": '" + cel.getValue() + "' → '" + novos[chave] + "'");
    cel.setValue(novos[chave]);
  });
  invalidarCacheBootstrap_();
}

// Teste dos campos novos: envia uma ficha com checklist, Whats/SMS e técnico.
// Confira depois, na aba Fichas, as colunas AN:AW.
function testarEnvioComChecklist() {
  const result = handleInserirFicha({
    id: String(Date.now()),
    data_cadastro: new Date().toLocaleDateString('pt-BR'),
    username_vendedor: "admin",
    vendedor: "Admin Teste",
    status: "Teste",
    nome: "CLIENTE TESTE CHECKLIST - " + new Date().toLocaleTimeString(),
    celular: "(47) 99999-9999",
    sms: "(47) 98888-8888",
    cidade: "Blumenau",
    plano_banda: "600MB",
    plano_pos: "60GB",
    mensalidade: "R$ 99,90",
    debito: "R$ 99,90",
    promocao: "NATAL 60GB",
    tel1_whatsapp: "SIM", tel1_sms: "SIM",
    tel2_whatsapp: "NÃO", tel2_sms: "SIM",
    ck_dados_conferidos: "SIM", ck_endereco_conferido: "SIM", ck_tel_testado: "SIM", ck_email_testado: "NÃO",
    tecnico_nome: "MARIA TESTE", tecnico_tel: "(47) 97777-7777"
  });
  console.log(result.getContent());
}

function testarDeletar() {
  const result = handleDeletar({ id: "1786914882152" });
  console.log(result.getContent());
}

function testarAtualizarFicha() {
  // Ajuste o "id" abaixo pra um ID real já existente na aba Fichas
  // antes de rodar este teste.
  const result = handleAtualizarFicha({
    editor_username: "paulo",
    id: "1786914882152",
    data_cadastro: "01/01/2026",
    vendedor: "ADMIN TESTE",
    status: "Instalada",
    nome: "CLIENTE TESTE EDITADO",
    cpf: "123.456.789-00",
    cnpj: "",
    celular: "(47) 99999-9999",
    cidade: "BLUMENAU",
    mensalidade: "R$ 120,00"
  });
  console.log(result.getContent());
}

function testarPrecos() {
  const result = handlePrecos_();
  console.log(result.getContent());
}

function testarAddFalta() {
  const result = handleAddFalta({
    id: String(Date.now()),
    data_registro: new Date().toLocaleDateString('pt-BR'),
    username: "mailton",
    vendedor: "MAILTON DANTAS",
    data: "04/07/2026",
    motivo: "TESTE"
  });
  console.log(result.getContent());
}

function testarAddAdiantamento() {
  const result = handleAddAdiantamento({
    id: String(Date.now()),
    data_registro: new Date().toLocaleDateString('pt-BR'),
    username: "mailton",
    vendedor: "MAILTON DANTAS",
    data: "04/07/2026",
    valor: "R$ 200,00",
    obs: "TESTE"
  });
  console.log(result.getContent());
}

function testarMetas() {
  const result = handleListarMetas();
  console.log(result.getContent());
}

function testarAddLoginCheckin() {
  const result = handleAddLoginCheckin({
    username: "paulo",
    vendedor: "Paulo",
    lat: "-26.9155",
    lng: "-48.6737"
  });
  console.log(result.getContent());
}

function testarListarLogins() {
  const result = handleListarLogins({ username: "paulo" });
  console.log(result.getContent());
}

function testarLimparLogins() {
  const result = handleLimparLogins({ username: "paulo", dias: 180 });
  console.log(result.getContent());
}

function testarBootstrap() {
  const result = handleBootstrap();
  console.log(result.getContent());
}

function testarVerificacaoDiaria() {
  verificarConfiguracaoDiaria_();
}

function testarNovaFichaComDep() {
  const testParams = {
    id: String(Date.now()),
    data_cadastro: new Date().toLocaleDateString('pt-BR'),
    username_vendedor: "admin",
    vendedor: "Admin Teste",
    status: "Teste",
    nome: "Cliente Teste Dep - " + new Date().toLocaleTimeString(),
    cpf: "123.456.789-00",
    celular: "(47) 99999-9999",
    cidade: "Blumenau",
    plano_banda: "300 MB",
    dep_gratis: "1",
    dep_pago: "2",
    mensalidade: "R$ 209,90",
    debito: "R$ 194,90"
  };
  const result = handleInserirFicha(testParams);
  console.log(result.getContent());
}

function verifyConfiguration() {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    ["Fichas", "USUARIOS", "Precos", "CIDADES", "FALTAS", "ADIANTAMENTOS", "META", "LOGINS"].forEach(name => {
      const sheet = ss.getSheetByName(name);
      console.log(name + ": " + (sheet ? "✅ encontrada" : "❌ NÃO ENCONTRADA"));
    });
  } catch (err) {
    console.error("❌ ERRO NA CONFIGURAÇÃO: " + err.message);
  }
}

// ============================================
// DIAGNÓSTICO — rode pelo editor: diagnosticarVendedor()
// ============================================
// Mostra, nos logs, por que as fichas de um vendedor podem não aparecer
// para o admin. Troque 'mateus' e 'paulo' se precisar.
function diagnosticarVendedor() {
  const nomeParcial = 'mateus';      // parte do nome ou do login do vendedor
  const usernameAdmin = 'paulo';     // um admin real da aba USUARIOS

  const ss = SpreadsheetApp.openById(SHEET_ID);
  const values = ss.getSheetByName(SHEET_NAME).getDataRange().getDisplayValues();

  const iVend = COLUNAS_FICHA.indexOf('vendedor');
  const iUser = COLUNAS_FICHA.indexOf('username_vendedor');
  const iId   = COLUNAS_FICHA.indexOf('id');
  const iNome = COLUNAS_FICHA.indexOf('nome');
  const iData = COLUNAS_FICHA.indexOf('data_cadastro');

  const contagemId = {};
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][iId]).trim();
    contagemId[id] = (contagemId[id] || 0) + 1;
  }

  const doVendedor = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if ((r[iVend] + ' ' + r[iUser]).toLowerCase().indexOf(nomeParcial) < 0) continue;
    const id = String(r[iId]).trim();
    doVendedor.push('linha ' + (i + 1) + ' | id="' + id + '" (aparece ' + (contagemId[id] || 0) + 'x)' +
      ' | username_vendedor="' + r[iUser] + '" | vendedor="' + r[iVend] + '"' +
      ' | cliente="' + r[iNome] + '" | data=' + r[iData]);
  }

  const semId = values.slice(1).filter(r => r.some(c => c !== '') && !String(r[iId]).trim()).length;
  const repetidos = Object.keys(contagemId).filter(k => k !== '' && contagemId[k] > 1);

  console.log('Linhas de dados na aba Fichas: ' + (values.length - 1));
  console.log('Linhas do vendedor "' + nomeParcial + '": ' + doVendedor.length);
  doVendedor.forEach(l => console.log(l));
  console.log('Linhas SEM id: ' + semId);
  console.log('IDs repetidos: ' + (repetidos.length ? repetidos.join(', ') : 'nenhum'));

  const boot = JSON.parse(handleBootstrap({ username: usernameAdmin }).getContent());
  console.log('Bootstrap como admin (' + usernameAdmin + ') devolve ' + (boot.fichas || []).length + ' fichas');
}