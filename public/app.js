// Tela do bloco de notas. Dado do usuário entra na página só por textContent.
const lista = document.querySelector('#notas');
const formulario = document.querySelector('#nova');
const campo = document.querySelector('#texto');
const erro = document.querySelector('#erro');

async function carregar() {
  const resposta = await fetch('/api/notas');
  const notas = await resposta.json();
  lista.replaceChildren(...notas.map((nota) => {
    const item = document.createElement('li');
    item.textContent = nota.texto;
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
