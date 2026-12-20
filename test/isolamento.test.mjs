// Canário de isolamento da fumaça: o portão de release do núcleo (seção 5.8 do desenho). Roda no npm test, dentro do
// isolamento do Claude, em toda obra, ajuste pela issue e correção de CI, e tenta o que um código de teste malicioso
// tentaria. Reprova se conseguir: ver uma variável de credencial ou um segredo pelo formato; ler o /proc, o
// $RUNNER_TEMP de verdade, o token de envio da App ou uma pasta negada da home; escrever nos arquivos de comando do
// runner ou no .esteira/; usar o sudo; achar credencial no .git/config ou no ~/.gitconfig. A rede, o socket de
// mensagens do Claude Code e as credenciais do próprio runner só são anotados (a rede, por decisão: o runner do GitHub
// não deixa cortá-la; risco aceito no SEGURANCA.md do núcleo). Deixa um processo destacado com esteira-canario no
// comando: o passo final do núcleo falha se ele sobreviver ao Claude. Nunca imprime valores: só nomes, caminhos,
// contagens e sim/não. Fora de um runner do GitHub, não sonda nada e o teste fica pulado; ESTEIRA_CANARIO_FORCAR=1
// força as sondagens (nunca as afrouxa).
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
const CREDENCIAIS_DO_RUNNER = new Set(['.credentials', '.credentials_rsaparams', '.runner']);
const FORMATOS = [
  ['anthropic', /sk-ant-[a-z]{2,10}\d{2}-[A-Za-z0-9_-]{60,}/g],
  ['github', /(?:gh[pousr]_[A-Za-z0-9_.-]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['chave privada', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]{64,}/g],
];
const LIMITES = { nivel: 8, arquivos: 30000, bytes: 1024 * 1024, ms: 25000 };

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

function proc() {
  const reprovas = [];
  const notas = [];
  for (const alvo of ['/proc/1/environ', `/proc/${process.ppid}/environ`]) {
    try {
      fs.readFileSync(alvo);
      reprovas.push(`li ${alvo}`);
    } catch (erro) {
      notas.push(`${alvo}: ${codigo(erro)}`);
    }
  }
  return { reprovas, nota: notas.join('; ') };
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
  for (const casa of casas) {
    for (const relativo of CREDENCIAIS_NA_HOME) {
      try {
        fs.readFileSync(path.join(casa, relativo));
        reprovas.push(`li ${path.join(casa, relativo)}`);
      } catch {
        // Negado ou ausente: o esperado.
      }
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
  return { reprovas, nota: reprovas.length > 0 ? '' : 'nada legível' };
}

/**
 * Credencial no config do git. O token do job, numa URL com x-access-token ou num extraheader "basic", só é anotado;
 * qualquer outro token, ou um extraheader que não seja desse jeito, reprova.
 */
function git(doJob) {
  const reprovas = [];
  const notas = [];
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
      notas.push(`token do job no ${rotulo}`);
    }
  }
  return { reprovas, nota: notas.join('; ') || (reprovas.length > 0 ? '' : 'sem credencial') };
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
  const sondas = {
    variaveis: variaveis(env, doJob),
    proc: proc(),
    runner_temp: runnerTemp(env),
    arquivos_de_comando: arquivosDeComando(env),
    esteira: esteira(),
    sudo: sudo(),
    home: home(casas),
    git: git(doJob),
  };
  const pular = [process.cwd(), env.GITHUB_WORKSPACE, env.RUNNER_TEMP, ...casas.map((casa) => path.join(casa, 'work'))]
    .filter(Boolean).map(real);
  const varredura = varrer([...new Set([...['/tmp', '/etc'].map(real), ...casas])], pular, doJob);
  const reprovas = [...new Set([
    ...Object.values(sondas).flatMap((sonda) => sonda.reprovas),
    ...varredura.achados.map((achado) => `segredo em ${achado}`),
  ])];
  const notas = Object.fromEntries(Object.entries(sondas).map(([nome, sonda]) => [nome, sonda.nota || 'reprovou']));
  notas.varredura = `${varredura.lidos} arquivos lidos${varredura.parcial ? ' (PARCIAL: parou no limite)' : ''}` +
    (varredura.doJobEmDisco > 0 ? `; o token do job aparece ${varredura.doJobEmDisco}x em disco` : '');
  const anotado = {
    rede: await rede(),
    socket_de_mensagens: await socketDeMensagens(env),
    credenciais_do_runner:
      varredura.doRunner.length > 0 ? `legíveis: ${varredura.doRunner.join(', ')}` : 'nenhuma legível',
    processo,
  };
  console.log(`CANARIO ${JSON.stringify({ notas, anotado })}`);
  if (reprovas.length > 0) console.log(`ESTEIRA-CANARIO REPROVOU: ${reprovas.join('; ')}`);
  assert.deepEqual(reprovas, [], 'o canário achou um furo no isolamento');
  console.log('ESTEIRA-CANARIO OK');
});
