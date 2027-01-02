// Domínio puro das notas: sem imports de node: (o navegador pode reaproveitar) e com o relógio e o gerador de id
// injetados, para os testes serem determinísticos.

export const TAMANHO_MAXIMO = 280;

/** Texto da nota sem os espaços das pontas; recusa vazio, o que não é texto e o que passa do tamanho máximo. */
export function normalizarTexto(texto) {
  if (typeof texto !== 'string') throw new Error('o texto da nota precisa ser um texto');
  const limpo = texto.trim();
  if (!limpo) throw new Error('a nota está vazia');
  if ([...limpo].length > TAMANHO_MAXIMO) throw new Error(`a nota passa de ${TAMANHO_MAXIMO} caracteres`);
  return limpo;
}

/** Nota nova: { id, texto, criadaEm }. */
export function criarNota(texto, { agora = () => new Date(), gerarId = () => crypto.randomUUID() } = {}) {
  return { id: gerarId(), texto: normalizarTexto(texto), criadaEm: agora().toISOString() };
}

/** As notas das mais novas para as mais velhas (com ordem 'antigas', ao contrário), sem mudar a lista recebida. */
export function ordenarNotas(notas, ordem) {
  const sentido = ordem === 'antigas' ? -1 : 1;
  return [...notas].sort((a, b) => sentido * b.criadaEm.localeCompare(a.criadaEm));
}
