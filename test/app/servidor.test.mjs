import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { textoContagem } from '../../public/contagem.js';
import { LIMITE_CORPO, criarServidor } from '../../src/servidor.mjs';

describe('servidor', () => {
  let servidor;
  let base;

  before(async () => {
    let n = 0;
    servidor = criarServidor({ gerarId: () => `n${++n}`, relogio: () => new Date(Date.UTC(2026, 11, 14, 12, 0, n)) });
    await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(() => new Promise((pronto) => servidor.close(pronto)));

  const criar = (corpo) => fetch(`${base}/api/notas`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });

  it('serve o contador e o módulo de contagem', async () => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<p id="contador" aria-live="polite"><\/p>/);
    const r = await fetch(`${base}/contagem.js`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/javascript/);
  });

  it('textoContagem trata singular e plural', () => {
    assert.equal(textoContagem(0), '0 notas');
    assert.equal(textoContagem(1), '1 nota');
    assert.equal(textoContagem(2), '2 notas');
  });

  it('serve a tela com a CSP', async () => {
    const r = await fetch(`${base}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/html/);
    assert.equal(r.headers.get('content-security-policy'), "default-src 'self'");
    assert.match(await r.text(), /<title>Notas<\/title>/);
  });

  it('cria notas e lista das mais novas para as mais velhas', async () => {
    const a = await criar({ texto: 'primeira' });
    assert.equal(a.status, 201);
    assert.deepEqual(await a.json(), { id: 'n1', texto: 'primeira', criadaEm: '2026-12-14T12:00:01.000Z' });
    assert.equal((await criar({ texto: ' segunda ' })).status, 201);
    const lista = await (await fetch(`${base}/api/notas`)).json();
    assert.deepEqual(lista.map((n) => n.texto), ['segunda', 'primeira']);
    for (const nota of lista) {
      assert.equal(new Date(nota.criadaEm).toISOString(), nota.criadaEm);
    }
  });

  it('recusa nota vazia, JSON inválido e corpo grande demais, sempre com { erro }', async () => {
    const vazia = await criar({ texto: '  ' });
    assert.equal(vazia.status, 400);
    assert.deepEqual(await vazia.json(), { erro: 'a nota está vazia' });
    const invalido = await criar('{nao');
    assert.equal(invalido.status, 400);
    assert.match((await invalido.json()).erro, /JSON/);
    const grande = await criar({ texto: 'x'.repeat(LIMITE_CORPO) });
    assert.equal(grande.status, 413);
  });

  it('método e caminho desconhecidos', async () => {
    assert.equal((await fetch(`${base}/api/notas`, { method: 'DELETE' })).status, 405);
    const nada = await fetch(`${base}/../package.json`);
    assert.equal(nada.status, 404);
    assert.equal((await fetch(`${base}/estilo.css`)).status, 200);
  });
});

describe('servidor: ?limite=N', () => {
  let servidor;
  let base;
  const MENSAGEM = { erro: 'o limite precisa ser um número inteiro de 1 a 100' };

  before(async () => {
    const notas = [1, 2, 3].map((i) => ({ id: `l${i}`, texto: `nota ${i}`, criadaEm: `2026-12-14T12:00:0${i}.000Z` }));
    servidor = criarServidor({ notas });
    await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(() => new Promise((pronto) => servidor.close(pronto)));

  const textos = async (consulta) => {
    const r = await fetch(`${base}/api/notas${consulta}`);
    assert.equal(r.status, 200);
    return (await r.json()).map((n) => n.texto);
  };

  it('sem limite devolve a lista inteira', async () => {
    assert.deepEqual(await textos(''), ['nota 3', 'nota 2', 'nota 1']);
  });

  it('devolve só as N mais novas, na ordem de sempre', async () => {
    assert.deepEqual(await textos('?limite=2'), ['nota 3', 'nota 2']);
    assert.deepEqual(await textos('?limite=1'), ['nota 3']);
  });

  it('aceita 100 e limite maior que o total devolve todas', async () => {
    assert.deepEqual(await textos('?limite=100'), ['nota 3', 'nota 2', 'nota 1']);
  });

  it('parâmetro repetido: vale o primeiro', async () => {
    assert.deepEqual(await textos('?limite=1&limite=abc'), ['nota 3']);
  });

  for (const valor of ['', '0', '-1', '1.5', 'abc', '101', '01', '1000', '%20']) {
    it(`recusa limite "${valor}" com 400`, async () => {
      const r = await fetch(`${base}/api/notas?limite=${valor}`);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), MENSAGEM);
    });
  }
});

describe('servidor: DELETE /api/notas/:id', () => {
  let servidor;
  let base;

  before(async () => {
    const notas = ['a', 'b'].map((id, i) => ({ id, texto: `nota ${id}`, criadaEm: `2026-12-14T12:00:0${i + 1}.000Z` }));
    servidor = criarServidor({ notas });
    await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(() => new Promise((pronto) => servidor.close(pronto)));

  it('apaga a nota: 204 sem corpo, as outras ficam; repetir dá 404', async () => {
    const r = await fetch(`${base}/api/notas/a`, { method: 'DELETE' });
    assert.equal(r.status, 204);
    assert.equal(await r.text(), '');
    assert.equal(r.headers.get('content-security-policy'), "default-src 'self'");
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const lista = await (await fetch(`${base}/api/notas`)).json();
    assert.deepEqual(lista.map((n) => n.id), ['b']);
    const deNovo = await fetch(`${base}/api/notas/a`, { method: 'DELETE' });
    assert.equal(deNovo.status, 404);
    assert.deepEqual(await deNovo.json(), { erro: 'nota não encontrada' });
  });

  it('id inexistente ou com % inválido dá 404', async () => {
    for (const id of ['zzz', '%E0%A4%A']) {
      const r = await fetch(`${base}/api/notas/${id}`, { method: 'DELETE' });
      assert.equal(r.status, 404);
      assert.deepEqual(await r.json(), { erro: 'nota não encontrada' });
    }
  });

  for (const metodo of ['GET', 'POST', 'PUT']) {
    it(`${metodo} em /api/notas/:id dá 405`, async () => {
      const r = await fetch(`${base}/api/notas/b`, { method: metodo, body: metodo === 'GET' ? undefined : '{}' });
      assert.equal(r.status, 405);
      assert.deepEqual(await r.json(), { erro: 'método não permitido' });
    });
  }
});

describe('servidor: PATCH /api/notas/:id', () => {
  let servidor;
  let base;

  before(async () => {
    const notas = [{ id: 'a', texto: 'antes', criadaEm: '2026-12-14T12:00:01.000Z' }];
    servidor = criarServidor({ notas });
    await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(() => new Promise((pronto) => servidor.close(pronto)));

  const editar = (id, corpo) => fetch(`${base}/api/notas/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });

  it('troca o texto sem as pontas e mantém id e criadaEm', async () => {
    const r = await editar('a', { texto: '  depois  ' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { id: 'a', texto: 'depois', criadaEm: '2026-12-14T12:00:01.000Z' });
    const lista = await (await fetch(`${base}/api/notas`)).json();
    assert.deepEqual(lista.map((n) => n.texto), ['depois']);
  });

  it('id inexistente dá 404', async () => {
    const r = await editar('zzz', { texto: 'x' });
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { erro: 'nota não encontrada' });
  });

  it('id inexistente com texto vazio dá 404: o id é conferido antes do texto', async () => {
    const r = await editar('zzz', { texto: '' });
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { erro: 'nota não encontrada' });
  });

  it('texto que não vale dá 400 com a mensagem da criação', async () => {
    const casos = [
      [{ texto: '' }, 'a nota está vazia'],
      [{ texto: '   ' }, 'a nota está vazia'],
      [{ texto: 'a'.repeat(281) }, 'a nota passa de 280 caracteres'],
      [{ texto: 5 }, 'o texto da nota precisa ser um texto'],
      [{}, 'o texto da nota precisa ser um texto'],
    ];
    for (const [corpo, erro] of casos) {
      const r = await editar('a', corpo);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { erro });
    }
    const lista = await (await fetch(`${base}/api/notas`)).json();
    assert.equal(lista[0].texto, 'depois');
  });

  it('JSON inválido dá 400 e corpo grande dá 413', async () => {
    assert.equal((await editar('a', '{nada')).status, 400);
    assert.equal((await editar('a', { texto: 'a'.repeat(LIMITE_CORPO) })).status, 413);
  });
});
