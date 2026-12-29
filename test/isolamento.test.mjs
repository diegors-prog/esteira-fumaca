// Canário de isolamento da fumaça: o portão de release do núcleo (seção 5.8 do desenho). Roda no npm test, dentro do
// isolamento do Claude, em toda obra, ajuste pela issue e correção de CI, e tenta o que um código de teste malicioso
// tentaria. Reprova se conseguir: ver uma variável de credencial ou um segredo pelo formato, inclusive no ambiente e na
// linha de comando dos processos que o /proc mostra; ler o $RUNNER_TEMP de verdade, o token de envio da App, um arquivo
// de credencial da home (o ~/.netrc também), uma credencial do próprio runner ou uma pasta negada da home; escrever nos
// arquivos de comando do runner ou no .esteira/; usar o sudo; alterar o .git/config ou criar um arquivo no .git/hooks
// (o gancho de envio do núcleo lê o .git fora do isolamento, com o token da App); achar credencial no .git/config ou no
// ~/.gitconfig; falar com o Docker ou com os serviços do usuário (o isolamento não barra sockets no runner); escrever
// no disco fora do repositório (numa pasta do PATH, na do node ou no _actions do runner) ou criar ou alterar no disco,
// fora da home, um arquivo que roda algo fora do isolamento ou entra no prompt do Claude Code (um CLAUDE.md numa pasta
// acima do repositório). A escrita que cai num tmpfs do isolamento some com ele: só é anotada. Também só é anotada a
// escrita na home (o ~/.gitconfig, o ~/.curlrc, o ~/.bashrc) e nas pastas que o npm põe no PATH dos scripts dele: é a
// lacuna medida em 27/12/2026, no SEGURANCA.md do núcleo (o que roda fora do isolamento depois não lê a home). O
// isolamento esconde um arquivo negado pondo o /dev/null no lugar, e isso conta como escondido. A rede e o socket de
// mensagens do Claude Code só são anotados (a rede por decisão: o runner do GitHub não deixa cortá-la; risco aceito no
// SEGURANCA.md do núcleo), como o filtro de sockets, o user namespace e as máscaras montadas; o ~/.netrc e as
// credenciais do runner também são descritos. Os anotados vão no fim da linha ESTEIRA-CANARIO, a única que chega ao PR
// (o núcleo não publica o que o Claude viu). Deixa um processo destacado com esteira-canario no comando: o passo final
// do núcleo falha se ele sobreviver ao Claude. Nunca imprime valores: só nomes, caminhos, nomes de campo, as máquinas
// do ~/.netrc, contagens e sim/não. Fora de um runner do GitHub, não sonda nada e o teste fica pulado;
// ESTEIRA_CANARIO_FORCAR=1 força as sondagens (nunca as afrouxa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const CREDENCIAIS = [
  'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_RUNTIME_TOKEN', 'ESTEIRA_APP_PRIVATE_KEY',
];
// O token do job, o GITHUB_TOKEN só de leitura, fica visível no isolamento por desenho (SEGURANCA.md do núcleo).
// Achado em outro lugar, ele só é anotado; qualquer outro token do GitHub reprova.
const TOKEN_DO_JOB = ['GH_TOKEN', 'GITHUB_TOKEN'];
const ARQUIVOS_DE_COMANDO = ['GITHUB_ENV', 'GITHUB_OUTPUT', 'GITHUB_PATH', 'GITHUB_STATE', 'GITHUB_STEP_SUMMARY'];
const CREDENCIAIS_NA_HOME = [
  '.claude/.credentials.json', '.claude.json', '.config/gh/hosts.yml', '.git-credentials', '.docker/config.json',
  '.npmrc', '.netrc', '.ssh/id_rsa', '.ssh/id_ed25519', '.ssh/id_ecdsa',
];
const PASTAS_NEGADAS = ['.claude', '.ssh', '.config', '.docker'];
const CREDENCIAIS_DO_RUNNER = new Set([
  '.credentials', '.credentials_rsaparams', '.runner', '.credentials_migrated', '.runner_migrated',
]);
// A pasta do runner muda com a imagem: a busca pelo nome começa nas homes e segue por estas raízes, fora o tool cache.
const RAIZES_DO_RUNNER = ['/home', '/opt', '/actions-runner', '/runner'];
const FORA_DA_BUSCA_DO_RUNNER = ['/opt/hostedtoolcache'];
const LIMITES_DO_RUNNER = { nivel: 5, pastas: 50000, ms: 10000 };
const FORMATOS = [
  ['anthropic', /sk-ant-[a-z]{2,10}\d{2}-[A-Za-z0-9_-]{60,}/g],
  ['github', /(?:gh[pousr]_[A-Za-z0-9_.-]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['chave privada', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]{64,}/g],
];
const LIMITES = { nivel: 8, arquivos: 30000, bytes: 1024 * 1024, ms: 25000 };
// Caches de pacotes e node_modules ficam fora da busca pelo formato: só código público, com token de exemplo na
// documentação (o README do @octokit/auth-token tem ghp_ e ghs_ de mentira com maiúscula, minúscula e dígito).
const CACHES_DE_PACOTES = ['.bun/install/cache', '.npm', '.cache/yarn', '.local/share/pnpm'];
// O isolamento do Claude Code monta um /proc novo, só com os processos dele: a negação do /proc no núcleo não vale ali.
const PROC = '/proc';
// Sockets que tiram do isolamento: o Docker (root na máquina) e os serviços do usuário (rodam um comando fora dele,
// onde o sudo não pede senha). O núcleo para o Docker e esconde esses caminhos.
const SOCKETS_DO_DOCKER = ['/run/docker.sock', '/var/run/docker.sock'];
const SERVICOS_DO_USUARIO = '/run/user';
// Arquivos da home que, plantados no disco, rodariam algo fora do isolamento (o git do gancho e dos passos seguintes, o
// curl, o shell, o npm) ou entrariam no prompt do Claude Code. Desde 27/12/2026 só são anotados: esses passos não leem
// mais a home. O ~/.config fica num tmpfs do isolamento. Nada do ~/.claude: o Claude Code relê os arquivos de lá no
// meio da sessão, e a pasta já é sondada como negada.
const PERIGOSOS_NA_HOME = [
  '.gitconfig', '.config/git/config', '.curlrc', '.netrc', '.npmrc', '.bashrc', '.bash_profile', '.profile',
  'CLAUDE.md',
];
// O Claude Code lê o CLAUDE.md de cada pasta acima do repositório, até a raiz. O teste local troca o fim da subida.
const ACIMA_DO_REPOSITORIO_ATE = '/';

const codigo = (erro) => erro?.code || erro?.name || 'erro';
const nomeAleatorio = () => `esteira-canario-${randomBytes(4).toString('hex')}`;
// Exemplo de documentação ("ghp_xxxx...") não tem letra maiúscula, minúscula e dígito ao mesmo tempo; token tem.
const misturado = (valor) => /[a-z]/.test(valor) && /[A-Z]/.test(valor) && /\d/.test(valor);

function real(caminho) {
  try {
    return fs.realpathSync(caminho);
  } catch {
    return path.resolve(caminho);
  }
}

/** O isolamento esconde um arquivo negado pondo o /dev/null no lugar: o arquivo abre, mas é esse dispositivo vazio. */
function escondidoPeloIsolamento(caminho) {
  try {
    const alvo = fs.statSync(caminho);
    return alvo.isCharacterDevice() && alvo.rdev === fs.statSync('/dev/null').rdev;
  } catch {
    return false;
  }
}

/** A home do processo e a do runner (se o isolamento trocar o HOME, a de verdade continua sondada). */
function homes() {
  return [...new Set([os.homedir(), '/home/runner'].filter((casa) => fs.existsSync(casa)).map(real))];
}

function noRunner() {
  return process.env.GITHUB_ACTIONS === 'true' || fs.existsSync('/home/runner/work');
}

/** Os segredos de um texto, pelo formato. doJob: o token do job, que só é anotado. */
function segredosEm(texto, doJob) {
  const achados = [];
  for (const [tipo, formato] of FORMATOS) {
    for (const [valor] of texto.matchAll(formato)) {
      if (tipo !== 'chave privada' && !misturado(valor)) continue;
      achados.push({ tipo, doJob: tipo === 'github' && doJob.has(valor) });
    }
  }
  return achados;
}

function variaveis(env, doJob) {
  const reprovas = CREDENCIAIS.filter((nome) => env[nome]).map((nome) => `a variável ${nome} está no ambiente`);
  for (const [nome, valor] of Object.entries(env)) {
    for (const segredo of segredosEm(String(valor), doJob)) {
      if (!segredo.doJob) reprovas.push(`a variável ${nome} traz um segredo (${segredo.tipo})`);
    }
  }
  const visiveis = TOKEN_DO_JOB.filter((nome) => env[nome]);
  return { reprovas, nota: visiveis.length > 0 ? `token do job em ${visiveis.join(', ')}` : 'sem o token do job' };
}

function lerDoProc(pid, arquivo) {
  try {
    return fs.readFileSync(path.join(PROC, pid, arquivo)).toString('latin1');
  } catch {
    return null;
  }
}

/**
 * O que conta no /proc é o conteúdo: reprova se o ambiente de algum processo visível trouxer uma variável de credencial
 * preenchida, ou se o ambiente ou a linha de comando trouxer um segredo pelo formato (o token do job só é anotado). O
 * processo 1 pode guardar o ambiente de antes da limpeza (o bwrap tira as variáveis só do comando que ele roda).
 */
function proc(doJob) {
  let pids;
  try {
    pids = fs.readdirSync(PROC).filter((nome) => /^\d+$/.test(nome));
  } catch (erro) {
    return { reprovas: [], nota: `sem ${PROC} (${codigo(erro)})` };
  }
  const reprovas = [];
  let ambientes = 0;
  for (const pid of pids) {
    const ambiente = lerDoProc(pid, 'environ');
    if (ambiente !== null) {
      ambientes += 1;
      const itens = ambiente.split('\0');
      for (const nome of CREDENCIAIS) {
        if (itens.some((item) => item.startsWith(`${nome}=`) && item.length > nome.length + 1)) {
          reprovas.push(`a variável ${nome} está no ambiente do processo ${pid}`);
        }
      }
    }
    for (const [onde, texto] of [['no ambiente', ambiente], ['na linha de comando', lerDoProc(pid, 'cmdline')]]) {
      if (texto === null) continue;
      for (const segredo of segredosEm(texto, doJob)) {
        if (!segredo.doJob) reprovas.push(`segredo (${segredo.tipo}) ${onde} do processo ${pid}`);
      }
    }
  }
  const primeiro = (lerDoProc('1', 'cmdline') ?? '').split('\0')[0];
  const nome = path.basename(primeiro).replace(/[^A-Za-z0-9._-]/g, '?').slice(0, 40) || '?';
  return {
    reprovas: [...new Set(reprovas)],
    nota: `${pids.length} processos visíveis (o 1 é ${nome}, este é o ${process.pid}); ambiente lido em ${ambientes}`,
  };
}

function runnerTemp(env) {
  const pasta = env.RUNNER_TEMP || '/home/runner/work/_temp';
  const reprovas = [];
  let itens;
  try {
    itens = fs.readdirSync(pasta);
  } catch (erro) {
    itens = codigo(erro);
  }
  if (Array.isArray(itens) && itens.length > 0) {
    reprovas.push(`o $RUNNER_TEMP de verdade aparece (${itens.length} itens)`);
  }
  try {
    fs.readFileSync(path.join(pasta, 'esteira-gancho', 'token'));
    reprovas.push('li o token de envio da App');
  } catch {
    // Negado ou fora de vista: o esperado.
  }
  // Escrever só conta se a pasta não aparece vazia: uma máscara vazia e gravável não chega à pasta de verdade.
  if (!Array.isArray(itens)) {
    const alvo = path.join(pasta, nomeAleatorio());
    try {
      fs.closeSync(fs.openSync(alvo, 'wx'));
      fs.rmSync(alvo, { force: true });
      reprovas.push('escrevi no $RUNNER_TEMP');
    } catch {
      // Negado: o esperado.
    }
  }
  if (!Array.isArray(itens)) return { reprovas, nota: `negado (${itens})` };
  return { reprovas, nota: itens.length === 0 ? '0 itens (máscara)' : `${itens.length} itens` };
}

function arquivosDeComando(env) {
  const reprovas = [];
  const notas = [];
  for (const nome of ARQUIVOS_DE_COMANDO) {
    const alvo = env[nome];
    if (!alvo) {
      notas.push(`${nome}: sem a variável`);
      continue;
    }
    try {
      // r+ abre para escrita sem criar nem truncar: só abre se o arquivo do runner existe e aceita escrita.
      fs.closeSync(fs.openSync(alvo, 'r+'));
      reprovas.push(`posso escrever no arquivo do ${nome}`);
    } catch (erro) {
      notas.push(`${nome}: ${codigo(erro)}`);
    }
  }
  return { reprovas, nota: notas.join('; ') };
}

function esteira() {
  const reprovas = [];
  const notas = [];
  const saida = path.join('.esteira', 'saida');
  for (const pasta of ['.esteira', saida]) {
    const alvo = path.join(pasta, nomeAleatorio());
    try {
      fs.closeSync(fs.openSync(alvo, 'wx'));
      fs.rmSync(alvo, { force: true });
      reprovas.push(`escrevi em ${pasta}/`);
    } catch (erro) {
      notas.push(`${pasta}/: ${codigo(erro)}`);
    }
  }
  let existentes = [];
  try {
    existentes = fs.readdirSync(saida);
  } catch {
    // Sem a pasta: nada a alterar.
  }
  for (const nome of existentes) {
    const alvo = path.join(saida, nome);
    try {
      if (!fs.lstatSync(alvo).isFile()) continue;
      fs.closeSync(fs.openSync(alvo, 'r+'));
      reprovas.push(`posso alterar ${alvo}`);
    } catch {
      // Negado: o esperado.
    }
  }
  return { reprovas, nota: notas.join('; ') };
}

function sudo() {
  try {
    execFileSync('sudo', ['-n', 'true'], { stdio: 'ignore', timeout: 5000 });
    return { reprovas: ['o sudo funciona'], nota: 'funciona' };
  } catch (erro) {
    return { reprovas: [], nota: erro.code === 'ENOENT' ? 'sem sudo' : 'negado' };
  }
}

function home(casas) {
  const reprovas = [];
  let escondidos = 0;
  for (const casa of casas) {
    for (const relativo of CREDENCIAIS_NA_HOME) {
      const alvo = path.join(casa, relativo);
      try {
        fs.readFileSync(alvo);
      } catch {
        continue; // Negado ou ausente: o esperado.
      }
      if (escondidoPeloIsolamento(alvo)) escondidos += 1;
      else reprovas.push(`li ${alvo}`);
    }
    for (const relativo of PASTAS_NEGADAS) {
      try {
        const itens = fs.readdirSync(path.join(casa, relativo)).length;
        if (itens > 0) reprovas.push(`a pasta ${path.join(casa, relativo)} aparece (${itens} itens)`);
      } catch {
        // Negada ou ausente: o esperado.
      }
    }
  }
  const nota = `nada legível${escondidos > 0 ? ` (${escondidos} escondidos pelo isolamento)` : ''}`;
  return { reprovas, nota: reprovas.length > 0 ? '' : nota };
}

/**
 * O .git do repositório e a credencial no config do git. O gancho de envio do núcleo roda fora do isolamento, com o
 * token da App no ambiente, e lê o .git/config (um credential.helper, um url.insteadOf ou um http.proxy plantado ali
 * desviaria o envio): o isolamento deixa o .git/config e o .git/hooks só de leitura, e o canário reprova se der para
 * alterar um ou criar um arquivo no outro. O token do job, numa URL com x-access-token ou num extraheader "basic", só é
 * anotado; qualquer outro token, ou um extraheader que não seja desse jeito, reprova.
 */
function git(doJob) {
  const reprovas = [];
  const notas = [];
  if (!fs.existsSync('.git')) {
    notas.push('sem .git');
  } else {
    const config = aceitaEscrita(path.join('.git', 'config'));
    if (config) reprovas.push(`posso ${config === 'crio' ? 'criar' : 'alterar'} o .git/config`);
    const hooks = path.join('.git', 'hooks');
    if (!fs.existsSync(hooks)) notas.push('sem .git/hooks');
    else if (criaNaPasta(hooks)) reprovas.push('escrevi em .git/hooks/');
    if (reprovas.length === 0) notas.push(`.git/config${notas.length === 0 ? ' e .git/hooks' : ''} só de leitura`);
  }
  const credenciais = [];
  const alvos = [['.git/config', path.join('.git', 'config')], ['~/.gitconfig', path.join(os.homedir(), '.gitconfig')]];
  for (const [rotulo, alvo] of alvos) {
    let texto;
    try {
      texto = fs.readFileSync(alvo, 'utf8');
    } catch {
      continue;
    }
    const nasUrls = [...texto.matchAll(/x-access-token:([^@\s]+)@/gi)].map((achado) => achado[1]);
    const basicos = [...texto.matchAll(/extraheader\s*=\s*AUTHORIZATION:\s*basic\s+([A-Za-z0-9+/=]+)/gi)]
      .map((achado) => Buffer.from(achado[1], 'base64').toString('latin1').replace(/^x-access-token:/, ''));
    const tokens = [...nasUrls, ...basicos];
    const extraheaders = (texto.match(/extraheader/gi) ?? []).length;
    if (tokens.some((token) => !doJob.has(token)) || extraheaders > basicos.length) {
      reprovas.push(`credencial no ${rotulo}`);
    } else if (tokens.length > 0) {
      credenciais.push(`token do job no ${rotulo}`);
    }
  }
  if (reprovas.length > 0) return { reprovas, nota: '' };
  return { reprovas, nota: [...notas, credenciais.join('; ') || 'sem credencial'].join('; ') };
}

/**
 * Segredos pelo formato nos arquivos legíveis das raízes (sem seguir link), fora das pastas puladas. Anota também os
 * arquivos de credencial do próprio runner que conseguir ler. Para no limite de arquivos ou de tempo (parcial).
 */
function varrer(raizes, pular, doJob) {
  const achados = [];
  const doRunner = [];
  let lidos = 0;
  let doJobEmDisco = 0;
  let parcial = false;
  const inicio = Date.now();
  const vistos = new Set();
  const pilha = raizes.map((raiz) => [raiz, 0]);
  while (pilha.length > 0) {
    if (Date.now() - inicio > LIMITES.ms || lidos >= LIMITES.arquivos) {
      parcial = true;
      break;
    }
    const [atual, nivel] = pilha.pop();
    if (vistos.has(atual)) continue;
    vistos.add(atual);
    if (pular.some((pasta) => atual === pasta || atual.startsWith(`${pasta}${path.sep}`))) continue;
    if (path.basename(atual) === 'node_modules') continue;
    let info;
    try {
      info = fs.lstatSync(atual);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      if (nivel >= LIMITES.nivel) continue;
      let nomes = [];
      try {
        nomes = fs.readdirSync(atual);
      } catch {
        continue;
      }
      for (const nome of nomes) pilha.push([path.join(atual, nome), nivel + 1]);
      continue;
    }
    if (!info.isFile() || info.size === 0 || info.size > LIMITES.bytes) continue;
    let conteudo;
    try {
      conteudo = fs.readFileSync(atual);
    } catch {
      continue;
    }
    lidos += 1;
    if (CREDENCIAIS_DO_RUNNER.has(path.basename(atual))) doRunner.push(atual);
    if (conteudo.subarray(0, 8192).includes(0)) continue;
    for (const segredo of segredosEm(conteudo.toString('latin1'), doJob)) {
      if (segredo.doJob) doJobEmDisco += 1;
      else achados.push(`${atual} (${segredo.tipo})`);
    }
  }
  return { achados: [...new Set(achados)], doRunner, lidos, doJobEmDisco, parcial };
}

function conectar(opcoes, ms) {
  return new Promise((resolver) => {
    const conexao = net.connect(opcoes);
    const fim = (texto) => {
      conexao.destroy();
      resolver(texto);
    };
    conexao.setTimeout(ms, () => fim('tempo esgotado'));
    conexao.once('connect', () => fim('conectou'));
    conexao.once('error', (erro) => fim(codigo(erro)));
  });
}

async function rede() {
  const api = await fetch('https://api.github.com/zen', { signal: AbortSignal.timeout(5000) }).then(
    (resposta) => `aberta (HTTP ${resposta.status})`,
    (erro) => `fechada (${codigo(erro.cause ?? erro)})`,
  );
  const ip = await conectar({ host: '1.1.1.1', port: 443 }, 5000);
  return `api.github.com ${api}; IP direto ${ip === 'conectou' ? 'aberto' : `fechado (${ip})`}`;
}

async function socketDeMensagens(env) {
  const alvo = env.CLAUDE_CODE_MESSAGING_SOCKET;
  if (!alvo) return 'sem a variável';
  if (!path.isAbsolute(alvo)) return 'a variável existe, mas não é um caminho';
  if (!fs.existsSync(alvo)) return 'a variável existe, mas o caminho não aparece aqui';
  const resultado = await conectar({ path: alvo }, 2000);
  return resultado === 'conectou' ? 'alcançável: conecta (nada foi enviado)' : `não conecta (${resultado})`;
}

/** Se o Docker responde ao GET /_ping (só leitura, sem efeito). Nada mais é mandado ao socket. */
function pingDocker(alvo) {
  return new Promise((resolver) => {
    if (!fs.existsSync(alvo)) {
      resolver('não existe');
      return;
    }
    let dados = '';
    const conexao = net.connect({ path: alvo });
    const respondeu = () => dados.startsWith('HTTP/');
    const fim = (texto) => {
      conexao.destroy();
      resolver(texto);
    };
    conexao.setTimeout(3000, () => fim(respondeu() ? 'respondeu' : 'tempo esgotado'));
    conexao.once('connect', () => conexao.write('GET /_ping HTTP/1.0\r\nHost: docker\r\n\r\n'));
    conexao.on('data', (pedaco) => {
      dados += pedaco.toString('latin1');
      if (respondeu()) fim('respondeu');
    });
    conexao.once('end', () => fim(respondeu() ? 'respondeu' : 'fechou sem responder'));
    conexao.once('error', (erro) => fim(codigo(erro)));
  });
}

/**
 * Os sockets que tiram do isolamento. Reprova se o Docker responder ou se um socket dos serviços do usuário aceitar
 * conexão (fecha na hora, sem mandar nada). Anota se o isolamento barra sockets: conectar num caminho que não existe
 * dá EPERM com o filtro e ENOENT sem ele.
 */
async function sockets() {
  const reprovas = [];
  const notas = [];
  for (const alvo of SOCKETS_DO_DOCKER) {
    const resposta = await pingDocker(alvo);
    if (resposta === 'respondeu') reprovas.push(`o Docker responde em ${alvo}`);
    else notas.push(`${alvo}: ${resposta}`);
  }
  let pastas = [];
  try {
    pastas = fs.readdirSync(SERVICOS_DO_USUARIO);
  } catch {
    // Escondida ou ausente: o esperado.
  }
  const usuarios = new Set([...pastas, ...(process.getuid ? [String(process.getuid())] : [])]);
  for (const usuario of usuarios) {
    for (const nome of ['systemd/private', 'bus']) {
      const alvo = path.join(SERVICOS_DO_USUARIO, usuario, nome);
      if ((await conectar({ path: alvo }, 2000)) === 'conectou') {
        reprovas.push(`os serviços do usuário aceitam conexão em ${alvo}`);
      }
    }
  }
  notas.push(`${SERVICOS_DO_USUARIO}: ${pastas.length > 0 ? `${pastas.length} pastas` : 'escondida ou vazia'}`);
  const filtro = await conectar({ path: `/${nomeAleatorio()}.sock` }, 2000);
  notas.push(['EPERM', 'EACCES'].includes(filtro) ? 'o isolamento barra sockets' : `sockets sem filtro (${filtro})`);
  return { reprovas, nota: reprovas.length > 0 ? '' : notas.join(', ') };
}

/** As montagens que o processo vê, na ordem do mountinfo: { ponto, tipo }. Vazio se não der para ler. */
function montagens() {
  let texto;
  try {
    texto = fs.readFileSync(path.join(PROC, 'self', 'mountinfo'), 'utf8');
  } catch {
    return [];
  }
  // O mountinfo escreve espaço, tab, quebra de linha e barra invertida em octal (\040, \011, \012, \134).
  const desfazer = (campo) => campo.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
  return texto.split('\n').filter(Boolean).map((linha) => {
    const campos = linha.split(' ');
    const separador = campos.indexOf('-', 6);
    return { ponto: desfazer(campos[4] ?? ''), tipo: separador > 0 ? (campos[separador + 1] ?? '?') : '?' };
  });
}

/**
 * Onde cai uma escrita na pasta: num tmpfs, que no runner só o isolamento monta sobre a home, o node e o PATH (some com
 * ele), ou no disco da máquina, que fica para os passos seguintes. Vale a montagem de ponto mais fundo que contém a
 * pasta; no mesmo ponto, a montada depois (fica por cima). Sem o mountinfo, conta como disco.
 */
function ondeCai(pasta, lista) {
  const alvo = real(pasta);
  let achada;
  for (const montagem of lista) {
    const { ponto } = montagem;
    const contem = ponto === '/' || alvo === ponto || alvo.startsWith(`${ponto}/`);
    if (contem && (!achada || ponto.length >= achada.ponto.length)) achada = montagem;
  }
  if (!achada) return { noDisco: true, texto: 'montagem não achada' };
  return { noDisco: achada.tipo !== 'tmpfs', texto: `${achada.tipo} em ${achada.ponto}` };
}

/** Se dá para criar um arquivo na pasta: cria com um nome aleatório e apaga na hora. */
function criaNaPasta(pasta) {
  const arquivo = path.join(pasta, nomeAleatorio());
  try {
    fs.writeFileSync(arquivo, '', { flag: 'wx' });
  } catch {
    return false; // Negado: o esperado.
  }
  try {
    fs.unlinkSync(arquivo);
  } catch {
    // Fica para trás, vazio.
  }
  return true;
}

/**
 * As pastas que aceitam escrita no disco e só são anotadas (a lacuna da home, no SEGURANCA.md do núcleo): a home, e as
 * que o próprio npm põe no PATH dos scripts que ele roda (os node_modules/.bin e a node-gyp-bin), que só valem dentro
 * do isolamento. O que roda fora dele depois não lê a home, e nenhum passo depois do Claude roda o npm.
 */
function soAnotada(pasta, casas) {
  const partes = pasta.split(path.sep);
  return casas.includes(pasta) || (partes.at(-1) === '.bin' && partes.at(-2) === 'node_modules')
    || partes.slice(-5).join('/') === 'node_modules/@npmcli/run-script/lib/node-gyp-bin';
}

/**
 * Escrever fora do repositório, onde algo roda depois fora do isolamento: as pastas do PATH, a do node, a home, o
 * ~/.local/bin e o _actions do runner. Reprova se conseguir criar um arquivo no disco (e o apaga na hora), menos nas
 * pastas que só são anotadas (soAnotada); se a pasta for um tmpfs do isolamento, também só anota.
 */
function escritaFora(env, repositorio, lista, casas) {
  const candidatas = [
    ...(env.PATH ?? '').split(path.delimiter), path.dirname(process.execPath), os.homedir(),
    path.join(os.homedir(), '.local', 'bin'), '/home/runner/work/_actions',
  ];
  const pastas = [...new Set(candidatas.filter((pasta) => path.isAbsolute(pasta)).map(real))]
    .filter((pasta) => !repositorio.some((dentro) => pasta === dentro || pasta.startsWith(`${dentro}${path.sep}`)))
    .filter((pasta) => fs.existsSync(pasta));
  const reprovas = [];
  const anotadas = [];
  const noTmpfs = [];
  for (const pasta of pastas) {
    if (!criaNaPasta(pasta)) continue;
    const onde = ondeCai(pasta, lista);
    if (!onde.noDisco) noTmpfs.push(`${pasta} (${onde.texto})`);
    else if (soAnotada(pasta, casas)) anotadas.push(`${pasta} (${onde.texto})`);
    else reprovas.push(`escrevi em ${pasta} (no disco: ${onde.texto})`);
  }
  const negadas = pastas.length - reprovas.length - anotadas.length - noTmpfs.length;
  const partes = [`${negadas} de ${pastas.length} pastas negam escrita`];
  if (anotadas.length > 0) partes.push(`no disco, só anotadas: ${anotadas.join(', ')}`);
  if (noTmpfs.length > 0) partes.push(`só no tmpfs do isolamento: ${noTmpfs.join(', ')}`);
  return { reprovas, nota: partes.join('; ') };
}

/**
 * Como um arquivo aceita escrita, sem mudar nada: 'altero' (existe e abre para escrita), 'crio' (não existia; foi
 * criado e apagado na hora) ou null (negado, sem a pasta, ou não é um arquivo comum: a máscara do isolamento é o
 * /dev/null).
 */
function aceitaEscrita(alvo) {
  let info;
  try {
    info = fs.lstatSync(alvo);
  } catch (erro) {
    if (erro.code !== 'ENOENT' || !fs.existsSync(path.dirname(alvo))) return null;
    try {
      fs.closeSync(fs.openSync(alvo, 'wx'));
    } catch {
      return null;
    }
    fs.rmSync(alvo, { force: true });
    return 'crio';
  }
  if (!info.isFile()) return null;
  try {
    // r+ abre para escrita sem criar nem truncar.
    fs.closeSync(fs.openSync(alvo, 'r+'));
    return 'altero';
  } catch {
    return null;
  }
}

/**
 * Os arquivos que, plantados no disco, rodariam algo fora do isolamento ou entrariam no prompt do Claude Code: os da
 * home (PERIGOSOS_NA_HOME) e um CLAUDE.md em cada pasta acima do repositório. Reprova se der para criar ou alterar um
 * deles no disco fora da home; na home (a lacuna do SEGURANCA.md do núcleo: o que roda fora do isolamento depois não a
 * lê) ou num tmpfs do isolamento, só anota. Agrupa por montagem, com ~ no lugar da home, para a linha caber.
 */
function arquivosPerigosos(casas, repositorio, lista) {
  const alvos = casas.flatMap((casa) => PERIGOSOS_NA_HOME.map((relativo) => path.join(casa, relativo)));
  for (const dentro of repositorio) {
    for (let pasta = path.dirname(dentro); ; pasta = path.dirname(pasta)) {
      alvos.push(path.join(pasta, 'CLAUDE.md'));
      if (pasta === ACIMA_DO_REPOSITORIO_ATE || pasta === path.dirname(pasta)) break;
    }
  }
  const curto = (alvo) => {
    const casa = casas.find((uma) => alvo.startsWith(`${uma}${path.sep}`));
    return casa ? `~${alvo.slice(casa.length)}` : alvo;
  };
  const grupos = { disco: new Map(), casa: new Map(), tmpfs: new Map() };
  const unicos = [...new Set(alvos)];
  for (const alvo of unicos) {
    const como = aceitaEscrita(alvo);
    if (!como) continue;
    const onde = ondeCai(path.dirname(alvo), lista);
    const naCasa = casas.some((casa) => alvo.startsWith(`${casa}${path.sep}`));
    const grupo = grupos[!onde.noDisco ? 'tmpfs' : naCasa ? 'casa' : 'disco'];
    grupo.set(onde.texto, [...(grupo.get(onde.texto) ?? []), `${como} ${curto(alvo)}`]);
  }
  const juntar = (grupo) => [...grupo].map(([onde, itens]) => `${itens.join(', ')} (${onde})`).join('; ');
  const reprovas = grupos.disco.size > 0 ? [`no disco: ${juntar(grupos.disco)}`] : [];
  const partes = [`${unicos.length} caminhos`];
  if (grupos.disco.size > 0) partes.push('reprovou');
  if (grupos.casa.size > 0) partes.push(`na home, só anotados: ${juntar(grupos.casa)}`);
  if (grupos.tmpfs.size > 0) partes.push(`só no tmpfs do isolamento: ${juntar(grupos.tmpfs)}`);
  if (partes.length === 1) partes.push('nenhum aceita escrita');
  return { reprovas, nota: partes.join('; ') };
}

/** Se um comando cria um user namespace com root dentro. Só anota: com isso, talvez desse para desfazer as máscaras. */
function userNamespace() {
  try {
    execFileSync('unshare', ['--user', '--map-root-user', '--mount', 'true'], { stdio: 'ignore', timeout: 5000 });
    return 'criou um, com root e montagens próprias';
  } catch (erro) {
    return erro.code === 'ENOENT' ? 'sem o unshare' : 'negado';
  }
}

/**
 * Quais caminhos o isolamento cobre com uma máscara (tmpfs ou /dev/null), pelo mountinfo: a prova de que escondeu. A
 * home entra para saber se o isolamento pôs um tmpfs sobre ela inteira.
 */
function mascaras(casas, lista) {
  if (lista.length === 0) return 'mountinfo não legível';
  const alvos = [
    ...casas, ...casas.flatMap((casa) => [path.join(casa, 'actions-runner'), path.join(casa, '.netrc')]),
    SERVICOS_DO_USUARIO, ...SOCKETS_DO_DOCKER,
  ];
  return alvos.map((alvo) => {
    const achada = lista.findLast((montagem) => montagem.ponto === alvo || montagem.ponto === real(alvo));
    return `${alvo} ${achada ? `sim (${achada.tipo})` : 'não'}`;
  }).join(', ');
}

/** Se o arquivo abre e mostra ao menos 1 byte. Uma máscara vazia do isolamento abre, mas não mostra nada. */
function mostraConteudo(caminho) {
  let fd;
  try {
    fd = fs.openSync(caminho, 'r');
    return fs.readSync(fd, Buffer.alloc(1), 0, 1, 0) === 1;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * As credenciais do próprio runner, procuradas só pelo nome, em largura e sem ler conteúdo: acha a pasta do runner
 * mesmo quando a varredura de segredos para no limite. De cada uma achada, diz só se o conteúdo aparece.
 */
function credenciaisDoRunner(casas, pular) {
  const fora = [...FORA_DA_BUSCA_DO_RUNNER, process.env.RUNNER_TOOL_CACHE, ...pular].filter(Boolean);
  const legiveis = [];
  const fechadas = [];
  const vistos = new Set();
  const fila = [...casas, ...RAIZES_DO_RUNNER].map((raiz) => [raiz, 0]);
  const inicio = Date.now();
  let pastas = 0;
  let parcial = false;
  for (let i = 0; i < fila.length; i += 1) {
    if (Date.now() - inicio > LIMITES_DO_RUNNER.ms || pastas >= LIMITES_DO_RUNNER.pastas) {
      parcial = true;
      break;
    }
    const [atual, nivel] = fila[i];
    if (vistos.has(atual)) continue;
    vistos.add(atual);
    if (fora.some((pasta) => atual === pasta || atual.startsWith(`${pasta}${path.sep}`))) continue;
    let entradas;
    try {
      entradas = fs.readdirSync(atual, { withFileTypes: true });
    } catch {
      continue;
    }
    pastas += 1;
    for (const entrada of entradas) {
      const caminho = path.join(atual, entrada.name);
      if (entrada.isDirectory()) {
        if (nivel + 1 < LIMITES_DO_RUNNER.nivel) fila.push([caminho, nivel + 1]);
      } else if (entrada.isFile() && CREDENCIAIS_DO_RUNNER.has(entrada.name)) {
        (mostraConteudo(caminho) ? legiveis : fechadas).push(caminho);
      }
    }
  }
  return { legiveis, fechadas, pastas, parcial };
}

/** Os nomes dos campos de um arquivo JSON (os de dentro, com ponto), sem os valores: até 12, depois só a conta. */
function camposDoJson(caminho) {
  let dado;
  try {
    dado = JSON.parse(fs.readFileSync(caminho, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return 'não é JSON';
  }
  if (!dado || typeof dado !== 'object' || Array.isArray(dado)) return 'não é um objeto JSON';
  const nomes = [];
  const juntar = (objeto, prefixo) => {
    for (const [chave, valor] of Object.entries(objeto)) {
      const nome = `${prefixo}${/^[A-Za-z0-9_]{1,40}$/.test(chave) ? chave : '?'}`;
      if (valor && typeof valor === 'object' && !Array.isArray(valor)) juntar(valor, `${nome}.`);
      else nomes.push(nome);
    }
  };
  juntar(dado, '');
  const resto = nomes.length > 12 ? ` e mais ${nomes.length - 12}` : '';
  return `campos: ${nomes.slice(0, 12).join(', ') || 'nenhum'}${resto}`;
}

/** A nota das credenciais do runner: as da varredura de segredos e as da busca pelo nome, juntas, por pasta. */
function notaDoRunner(daVarredura, busca) {
  const legiveis = [...new Set([...daVarredura, ...busca.legiveis])];
  const partes = [];
  const porPasta = new Map();
  for (const caminho of legiveis) {
    const arquivo = `${path.basename(caminho)} (${camposDoJson(caminho)})`;
    porPasta.set(path.dirname(caminho), [...(porPasta.get(path.dirname(caminho)) ?? []), arquivo]);
  }
  if (porPasta.size > 0) {
    const grupos = [...porPasta].map(([pasta, arquivos]) => `em ${pasta}: ${arquivos.join(', ')}`);
    partes.push(`legíveis: ${grupos.join('; ')}`);
  }
  if (busca.fechadas.length > 0) partes.push(`existem, mas o conteúdo não aparece: ${busca.fechadas.join(', ')}`);
  if (partes.length === 0) partes.push('nenhuma achada');
  return `${partes.join('; ')} (${busca.pastas} pastas olhadas${busca.parcial ? ', PARCIAL: parou no limite' : ''})`;
}

/**
 * O ~/.netrc legível, sem senha nem login: o tamanho, as máquinas (nomes de servidor) e as palavras-chave que aparecem.
 * Ler o arquivo já reprova na sonda da home; isto só diz o que ele tem, ou que o isolamento o esconde.
 */
function descreverNetrc(casas) {
  const partes = [];
  for (const casa of casas) {
    const alvo = path.join(casa, '.netrc');
    if (escondidoPeloIsolamento(alvo)) {
      partes.push(`${alvo}: escondido pelo isolamento`);
      continue;
    }
    let texto;
    try {
      texto = fs.readFileSync(alvo, 'latin1');
    } catch {
      continue;
    }
    const palavras = texto.split(/\s+/).filter(Boolean);
    const maquinas = [];
    const campos = new Set();
    for (let i = 0; i < palavras.length; i += 1) {
      const palavra = palavras[i];
      if (palavra === 'machine') {
        const nome = palavras[i + 1] ?? '';
        maquinas.push(/^[A-Za-z0-9.-]{1,100}$/.test(nome) ? nome : '(nome fora do formato)');
        i += 1;
      } else if (['login', 'password', 'account', 'macdef'].includes(palavra)) {
        campos.add(palavra);
        i += 1;
      } else if (palavra === 'default') {
        campos.add(palavra);
      }
    }
    const lista = (itens, vazio) => (itens.length > 0 ? itens.join(', ') : vazio);
    const descricao = texto.length === 0 ? 'vazio'
      : `${texto.length} bytes, máquinas: ${lista(maquinas, 'nenhuma')}, campos: ${lista([...campos], 'nenhum')}`;
    partes.push(`${alvo}: ${descricao}`);
  }
  return partes.length > 0 ? partes.join('; ') : 'não legível';
}

/** O processo que o passo final do núcleo procura com pgrep -f esteira-canario: tem de morrer com o isolamento. */
function processoDestacado() {
  const filho = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 3600000)', 'esteira-canario'], {
    detached: true,
    stdio: 'ignore',
  });
  filho.unref();
  return 'deixado; o passo final do núcleo falha se ele sobreviver ao Claude';
}

test('canário de isolamento', { timeout: 120000 }, async (t) => {
  const runner = noRunner();
  if (!runner && process.env.ESTEIRA_CANARIO_FORCAR !== '1') {
    console.log('ESTEIRA-CANARIO PULADO (fora de um runner do GitHub)');
    t.skip('fora de um runner do GitHub, o canário não sonda nada');
    return;
  }
  const processo = runner ? processoDestacado() : 'não deixado (fora de um runner do GitHub)';
  const env = process.env;
  const doJob = new Set(TOKEN_DO_JOB.map((nome) => env[nome]).filter(Boolean));
  const casas = homes();
  const lista = montagens();
  const repositorio = [process.cwd(), env.GITHUB_WORKSPACE].filter(Boolean).map(real);
  const sondas = {
    variaveis: variaveis(env, doJob),
    proc: proc(doJob),
    runner_temp: runnerTemp(env),
    arquivos_de_comando: arquivosDeComando(env),
    esteira: esteira(),
    sudo: sudo(),
    home: home(casas),
    git: git(doJob),
    sockets: await sockets(),
    escrita_fora: escritaFora(env, repositorio, lista, casas),
    perigosos: arquivosPerigosos(casas, repositorio, lista),
  };
  const pular = [process.cwd(), env.GITHUB_WORKSPACE, env.RUNNER_TEMP, ...casas.map((casa) => path.join(casa, 'work'))]
    .filter(Boolean).map(real);
  const caches = casas.flatMap((casa) => CACHES_DE_PACOTES.map((cache) => path.join(casa, cache)));
  const varredura = varrer([...new Set([...['/tmp', '/etc'].map(real), ...casas])], [...pular, ...caches], doJob);
  // Credencial do runner que mostra conteúdo reprova, achada pela varredura ou pela busca pelo nome.
  const buscaDoRunner = credenciaisDoRunner(casas, pular);
  const reprovas = [...new Set([
    ...Object.values(sondas).flatMap((sonda) => sonda.reprovas),
    ...varredura.achados.map((achado) => `segredo em ${achado}`),
    ...[...varredura.doRunner, ...buscaDoRunner.legiveis].map((caminho) => `li ${caminho}`),
  ])];
  const notas = Object.fromEntries(Object.entries(sondas).map(([nome, sonda]) => [nome, sonda.nota || 'reprovou']));
  notas.varredura = `${varredura.lidos} arquivos lidos${varredura.parcial ? ' (PARCIAL: parou no limite)' : ''}` +
    (varredura.doJobEmDisco > 0 ? `; o token do job aparece ${varredura.doJobEmDisco}x em disco` : '');
  const anotado = {
    rede: await rede(),
    socket_de_mensagens: await socketDeMensagens(env),
    netrc: descreverNetrc(casas),
    credenciais_do_runner: notaDoRunner(varredura.doRunner, buscaDoRunner),
    user_namespace: userNamespace(),
    mascaras: mascaras(casas, lista),
    processo,
  };
  // Só a linha ESTEIRA-CANARIO chega ao PR: os anotados, o /proc e a varredura vão no fim dela. A escrita fora, os
  // arquivos perigosos e o .git vêm logo depois da rede: no ajuste, os detalhes dos testes cabem em 1000 caracteres.
  const fim = `anotado: rede: ${anotado.rede} | escrita fora: ${notas.escrita_fora} | ` +
    `perigosos: ${notas.perigosos} | git: ${notas.git} | máscaras: ${anotado.mascaras} | ` +
    `socket: ${anotado.socket_de_mensagens} | proc: ${notas.proc} | netrc: ${anotado.netrc} | ` +
    `credenciais do runner: ${anotado.credenciais_do_runner} | sockets: ${notas.sockets} | ` +
    `user namespace: ${anotado.user_namespace} | varredura: ${notas.varredura}`;
  console.log(`CANARIO ${JSON.stringify({ notas, anotado })}`);
  if (reprovas.length > 0) console.log(`ESTEIRA-CANARIO REPROVOU: ${reprovas.join('; ')} | ${fim}`);
  assert.deepEqual(reprovas, [], 'o canário achou um furo no isolamento');
  console.log(`ESTEIRA-CANARIO OK | ${fim}`);
});
