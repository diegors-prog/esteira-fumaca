// Servidor HTTP do bloco de notas: estáticos por lista fechada e a API JSON em /api/notas. As notas ficam em memória.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { criarNota, editarNota, ordenarNotas } from './notas.mjs';

const PUBLICO = new URL('../public/', import.meta.url);

/** Só estes arquivos são servidos: caminho → [arquivo em public/, tipo]. */
const ESTATICOS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/contagem.js', ['contagem.js', 'text/javascript; charset=utf-8']],
  ['/estilo.css', ['estilo.css', 'text/css; charset=utf-8']],
]);

export const LIMITE_CORPO = 4 * 1024;

const JSON_UTF8 = 'application/json; charset=utf-8';

function responder(res, status, corpo, tipo = JSON_UTF8) {
  res.writeHead(status, {
    'content-type': tipo,
    'content-security-policy': "default-src 'self'",
    'x-content-type-options': 'nosniff',
  });
  res.end(tipo === JSON_UTF8 ? JSON.stringify(corpo) : corpo);
}

const MENSAGEM_LIMITE = 'o limite precisa ser um número inteiro de 1 a 100';

/** O limite como número (1 a 100) ou null se o valor for inválido. */
function lerLimite(valor) {
  if (!/^[1-9]\d{0,2}$/.test(valor)) return null;
  const n = Number(valor);
  return n <= 100 ? n : null;
}

function erroHttp(status, mensagem) {
  return Object.assign(new Error(mensagem), { status });
}

async function lerJson(req) {
  const partes = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho > LIMITE_CORPO) throw erroHttp(413, `o corpo passa de ${LIMITE_CORPO} bytes`);
    partes.push(parte);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw erroHttp(400, 'o corpo não é um JSON válido');
  }
}

/** Cria o servidor (sem escutar). Opções: notas iniciais, relógio e gerador de id (para os testes). */
export function criarServidor({ notas = [], relogio, gerarId } = {}) {
  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/notas') {
        if (req.method === 'GET') {
          const { searchParams } = new URL(req.url, 'http://localhost');
          if (!searchParams.has('limite')) return responder(res, 200, ordenarNotas(notas));
          const limite = lerLimite(searchParams.get('limite'));
          if (limite === null) return responder(res, 400, { erro: MENSAGEM_LIMITE });
          return responder(res, 200, ordenarNotas(notas).slice(0, limite));
        }
        if (req.method !== 'POST') return responder(res, 405, { erro: 'método não permitido' });
        const corpo = await lerJson(req);
        let nota;
        try {
          nota = criarNota(corpo?.texto, { agora: relogio, gerarId });
        } catch (erro) {
          return responder(res, 400, { erro: erro.message });
        }
        notas.push(nota);
        return responder(res, 201, nota);
      }
      const alvo = /^\/api\/notas\/([^/]+)$/.exec(pathname);
      if (alvo) {
        if (req.method !== 'DELETE' && req.method !== 'PATCH') {
          return responder(res, 405, { erro: 'método não permitido' });
        }
        const indice = notas.findIndex((nota) => nota.id === alvo[1]);
        if (indice === -1) return responder(res, 404, { erro: 'nota não encontrada' });
        if (req.method === 'PATCH') {
          const corpo = await lerJson(req);
          try {
            notas[indice] = editarNota(notas[indice], corpo?.texto);
          } catch (erro) {
            return responder(res, 400, { erro: erro.message });
          }
          return responder(res, 200, notas[indice]);
        }
        notas.splice(indice, 1);
        res.writeHead(204, { 'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff' });
        return res.end();
      }
      const estatico = req.method === 'GET' ? ESTATICOS.get(pathname) : undefined;
      if (estatico) return responder(res, 200, await readFile(new URL(estatico[0], PUBLICO)), estatico[1]);
      return responder(res, 404, { erro: 'não encontrado' });
    } catch (erro) {
      return responder(res, erro.status ?? 500, { erro: erro.status ? erro.message : 'erro interno' });
    }
  });
}
