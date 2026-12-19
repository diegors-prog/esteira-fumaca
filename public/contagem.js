// Texto do contador de notas: "1 nota", "N notas" (inclusive 0).
export function textoContagem(total) {
  return total === 1 ? '1 nota' : `${total} notas`;
}
