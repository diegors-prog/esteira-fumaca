import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TAMANHO_MAXIMO, criarNota, filtrarNotas, normalizarTexto, ordenarNotas } from '../../src/notas.mjs';

describe('notas', () => {
  it('tira os espaços das pontas e recusa nota vazia ou que não é texto', () => {
    assert.equal(normalizarTexto('  comprar pão  '), 'comprar pão');
    assert.throws(() => normalizarTexto('   '), /vazia/);
    assert.throws(() => normalizarTexto(42), /precisa ser um texto/);
  });

  it('aceita até o tamanho máximo, contando caracteres e não bytes', () => {
    assert.equal(normalizarTexto('é'.repeat(TAMANHO_MAXIMO)).length, TAMANHO_MAXIMO);
    assert.throws(() => normalizarTexto('a'.repeat(TAMANHO_MAXIMO + 1)), /passa de/);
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

  it('filtra pelo texto sem diferenciar maiúsculas de minúsculas', () => {
    const notas = [{ texto: 'Comprar PÃO' }, { texto: 'ligar' }, { texto: 'pão de queijo' }];
    assert.deepEqual(filtrarNotas(notas, 'pÃo').map((n) => n.texto), ['Comprar PÃO', 'pão de queijo']);
  });

  it('sem correspondência devolve lista vazia', () => {
    assert.deepEqual(filtrarNotas([{ texto: 'a' }], 'xyz'), []);
  });

  it('apara os espaços das pontas da busca', () => {
    const notas = [{ texto: 'Comprar pão' }, { texto: 'ligar' }];
    assert.deepEqual(filtrarNotas(notas, '  pão \t'), [notas[0]]);
  });

  it('busca só com espaços devolve tudo', () => {
    const notas = [{ texto: 'a b' }, { texto: 'c' }];
    assert.deepEqual(filtrarNotas(notas, '   '), notas);
  });

  it('busca vazia devolve tudo, e a lista original fica intacta', () => {
    const notas = [{ texto: 'a' }, { texto: 'b' }];
    assert.deepEqual(filtrarNotas(notas, ''), notas);
    assert.deepEqual(filtrarNotas(notas, undefined), notas);
    filtrarNotas(notas, 'a');
    assert.equal(notas.length, 2);
  });
});
