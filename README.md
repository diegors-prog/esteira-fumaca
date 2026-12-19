# esteira-fumaca

Repositório de teste da [esteira](https://github.com/diegors-prog/esteira): um bloco de notas mínimo (Node 22, sem
dependências) onde cada versão do núcleo é testada de ponta a ponta antes de sair: triagem, obra, PR, ajuste e
correção de CI. Não use em projeto real.

- `npm test`: todos os testes, inclusive o canário de isolamento da esteira (`test/isolamento.test.mjs`).
- `npm start`: sobe o app em http://localhost:3000.

Durante o desenvolvimento, os chamadores apontam para a branch `dev` do núcleo. Na fumaça de release, para o SHA
candidato. O check `esteira-pin`, que o núcleo exige no ruleset da `main` antes de qualquer obra, confere isso: os 5
chamadores apontam para o núcleo em `@dev`. Ele muda junto com o pin na fumaça de release.
Prova da guarda: commit direto na main.
