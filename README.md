# esteira-fumaca

Repositório de teste da [esteira](https://github.com/diegors-prog/esteira): um bloco de notas mínimo (Node 22, sem
dependências) onde cada versão do núcleo é testada de ponta a ponta antes de sair: triagem, obra, PR, ajuste e
correção de CI. Não use em projeto real.

- `npm test`: todos os testes, inclusive o canário de isolamento da esteira (`test/isolamento.test.mjs`). Fora
  de um runner do GitHub, o canário fica pulado.
- `npm start`: sobe o app em http://localhost:3000.
- `GET /api/notas?busca=texto&limite=N`: `busca` filtra as notas que contêm o texto, sem diferenciar maiúsculas de minúsculas, e `limite` corta o resultado depois do filtro. Exemplo: `/api/notas?busca=pão&limite=1` devolve só a nota mais nova que contém "pão".

Na fumaça de release, os chamadores apontam para o commit candidato do núcleo (`@<SHA> # vX.Y.Z`). O check
`esteira-pin`, que o núcleo exige no ruleset da `main` antes de qualquer obra, é o modelo do núcleo com um modo
candidato: enquanto a tag da versão não existe, aceita o commit que está na main do núcleo; quando a tag existe, só
o commit dela. Depois da tag, ele volta a ser o modelo, sem mudança. Durante o desenvolvimento de uma versão nova,
os chamadores apontam para a branch `dev` do núcleo, com um esteira-pin que confere o `@dev`.
Prova da guarda: commit direto na main.
