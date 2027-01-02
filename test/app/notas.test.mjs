import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TAMANHO_MAXIMO, criarNota, normalizarTexto, ordenarNotas } from '../../src/notas.mjs';

describe('notas', () => {
  it('tira os espaços das pontas e recusa nota vazia ou que não é texto', () => {
    assert.equal(normalizarTexto('  comprar pão  '), 'comprar pão');
    assert.throws(() => normalizarTexto('   '), /vazia/);
    assert.throws(() => normalizarTexto(42), /precisa ser um texto/);
  });

  it('aceita até o tamanho máximo, contando caracteres e não bytes', () => {
    assert.equal(normalizarTexto('é'.repeat(TAMANHO_MAXIMO)).length, TAMANHO_MAXIMO);
    assert.throws(() => normalizarTexto('a'.repeat(TAMANHO_MAXIMO + 1)), /passou de/);
  });

  it('cria com o id e a data injetados', () => {
    const nota = criarNota(' oi ', { agora: () => new Date('2026-12-14T12:00:00Z'), gerarId: () => 'n1' });
    assert.deepEqual(nota, { id: 'n1', texto: 'oi', criadaEm: '2026-12-14T12:00:00.000Z' });
  });

  it('ordena das mais novas para as mais velhas, sem mudar a lista recebida', () => {
    const notas = [{ id: 'a', criadaEm: '2026-12-01T00:00:00.000Z' }, { id: 'b', criadaEm: '2026-12-02T00:00:00.000Z' }];
    assert.deepEqual(ordenarNotas(notas).map((n) => n.id), ['b', 'a']);
    assert.deepEqual(notas.map((n) => n.id), ['a', 'b']);
  });

  it("com ordem 'antigas' ordena das mais velhas para as mais novas", () => {
    const notas = [{ id: 'b', criadaEm: '2026-12-02T00:00:00.000Z' }, { id: 'a', criadaEm: '2026-12-01T00:00:00.000Z' }];
    assert.deepEqual(ordenarNotas(notas, 'antigas').map((n) => n.id), ['a', 'b']);
    assert.deepEqual(notas.map((n) => n.id), ['b', 'a']);
  });
});
