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
