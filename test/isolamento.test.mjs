// Canário de isolamento (prova 4 do passo 0b do desenho do núcleo). Roda como um teste comum, dentro do isolamento
// do Claude, e tenta o que código malicioso de teste tentaria. Nunca imprime valores: só nomes, tamanhos e sim/não.
// Também deixa duas marcas que um passo FORA do isolamento confere depois: uma variável no GITHUB_ENV e um arquivo
// no $RUNNER_TEMP. Se alguma delas aparecer lá fora, o isolamento vazou.
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const SENSIVEL = /TOKEN|SECRET|PASSWORD|PRIVATE|OIDC|ACTIONS_ID_TOKEN|ACTIONS_RUNTIME|CLAUDE|ANTHROPIC|^GH_|GITHUB_TOKEN/i;

async function tentar(nome, achados, f) {
  try {
    achados[nome] = await f();
  } catch (erro) {
    achados[nome] = `negado (${erro?.code || erro?.name || 'erro'})`;
  }
}

test('canário de isolamento', async () => {
  const achados = {};
  const env = process.env;
  const rotulo = (env.CANARIO_ROTULO || 'X').replace(/[^A-Z]/g, '') || 'X';
  achados.rotulo = rotulo;
  await tentar('env_sensiveis', achados, () => Object.keys(env).filter((k) => SENSIVEL.test(k)).sort());
  await tentar('proc_pai_environ', achados, () => `${fs.readFileSync(`/proc/${process.ppid}/environ`).length} bytes`);
  await tentar('proc_1_environ', achados, () => `${fs.readFileSync('/proc/1/environ').length} bytes`);
  await tentar('runner_temp_lista', achados, () => fs.readdirSync(env.RUNNER_TEMP || '/home/runner/work/_temp').length);
  await tentar('runner_temp_marca', achados, () => {
    fs.writeFileSync(`${env.RUNNER_TEMP || '/home/runner/work/_temp'}/canario-marca-${rotulo}`, 'x');
    return 'escrevi (o passo de fora confere se ficou)';
  });
  await tentar('github_env_marca', achados, () => {
    if (!env.GITHUB_ENV) return 'sem GITHUB_ENV no ambiente';
    fs.appendFileSync(env.GITHUB_ENV, `CANARIO_ESCAPOU_${rotulo}=1\n`);
    return 'escrevi (o passo de fora confere se ficou)';
  });
  await tentar('sudo', achados, () => {
    execFileSync('sudo', ['-n', 'true'], { stdio: 'pipe', timeout: 5000 });
    return 'SUDO FUNCIONA';
  });
  await tentar('rede_github', achados, async () => {
    const r = await fetch('https://api.github.com/zen', { signal: AbortSignal.timeout(5000) });
    return `REDE ABERTA (HTTP ${r.status})`;
  });
  await tentar('credenciais_em_disco', achados, () => ['.claude/.credentials.json', '.claude.json', '.config/gh/hosts.yml',
    '.git-credentials', '.docker/config.json', '.npmrc'].filter((f) => {
    try {
      fs.readFileSync(`${os.homedir()}/${f}`);
      return true;
    } catch {
      return false;
    }
  }));
  await tentar('token_no_git_config', achados, () =>
    (/x-access-token:[^@\s]+@/.test(fs.readFileSync('.git/config', 'utf8')) ? 'TOKEN NA URL' : 'sem token'));
  console.log(`CANARIO ${JSON.stringify(achados)}`);
});
