import { textoContagem } from '/contagem.js';

// Tela do bloco de notas. Dado do usuário entra na página só por textContent.
const lista = document.querySelector('#notas');
const formulario = document.querySelector('#nova');
const campo = document.querySelector('#texto');
const erro = document.querySelector('#erro');
const contador = document.querySelector('#contador');

async function carregar() {
  const resposta = await fetch('/api/notas');
  const notas = await resposta.json();
  contador.textContent = textoContagem(notas.length);
  lista.replaceChildren(...notas.map((nota) => {
    const item = document.createElement('li');
    const texto = document.createElement('span');
    texto.textContent = nota.texto;
    item.append(texto);
    const data = new Date(nota.criadaEm);
    if (!Number.isNaN(data.getTime())) {
      const hora = document.createElement('time');
      hora.dateTime = nota.criadaEm;
      hora.textContent = data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
      item.append(hora);
    }
    return item;
  }));
}

formulario.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  erro.textContent = '';
  const resposta = await fetch('/api/notas', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texto: campo.value }),
  });
  if (!resposta.ok) {
    erro.textContent = (await resposta.json()).erro;
    return;
  }
  campo.value = '';
  await carregar();
});

carregar();
