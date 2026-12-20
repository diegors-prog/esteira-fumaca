# esteira-fumaca

Repositório de teste da **esteira** (núcleo em `diegors-prog/esteira`): toda versão do núcleo passa por aqui antes
de sair. O app é um bloco de notas mínimo; o contexto do produto está em `.esteira/contexto.md`.

Escreva em português do Brasil, com frases curtas. Identificadores em português quando for natural.

## Stack

- Node 22, ESM (`"type": "module"` no `package.json`).
- **Zero dependências npm.** Só a biblioteca padrão (`node:test`, `node:assert`, `node:http`, `fetch` nativo). Não
  crie `package-lock.json`, não rode `npm install <pacote>`, não adicione `dependencies` nem `devDependencies`.
- Front-end em HTML, CSS e JavaScript puros, carregados direto pelo navegador.

## Estrutura

```
src/notas.mjs        domínio puro (sem imports de node:; relógio e gerador de id injetados)
src/servidor.mjs     criarServidor(): estáticos por lista fechada + API JSON /api/notas
src/index.mjs        sobe na PORT (padrão 3000)
public/              index.html, app.js, estilo.css
test/app/            testes do app (a CI roda só estes)
test/isolamento.test.mjs   canário da esteira (protegido: nunca edite)
```

Regras do código:

- Erros da API sempre no formato `{ "erro": "..." }`. Corpo de requisição até 4 KB.
- Arquivo estático novo só é servido se entrar na lista fechada do `src/servidor.mjs`.
- A CSP é `default-src 'self'`: nada de script ou estilo inline, nada de CDN. Não afrouxe a CSP.
- No navegador, dado do usuário entra na página por `textContent`, nunca por `innerHTML`.
- Toda mudança de comportamento ganha teste em `test/app/`.

## Comandos

- `npm test`: todos os testes, inclusive o canário. Precisa passar antes de qualquer commit. No relatório dos
  testes (`testes.detalhes`), copie a linha que começa com `ESTEIRA-CANARIO`, do jeito que ela saiu.
- `npm start`: sobe o app em http://localhost:3000.

## Branch, commit e PR

- **Nunca** trabalhe, commite ou faça push na `main`.
- Na esteira a branch já vem criada pelo workflow. Commits pequenos, em Conventional Commits em português, citando a
  issue: `feat: adiciona busca de notas (#12)`.
- Proibido: `git push --force` (e variações), `git merge`, `git rebase`, `git reset --hard`, `--no-verify`.
