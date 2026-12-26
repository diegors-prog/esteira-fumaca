# Contexto do produto (para o PO e os especialistas)

## O que é

Um **bloco de notas** web mínimo. Existe para testar a esteira de ponta a ponta (ideia → issue → proposta → PR) a
cada versão do núcleo: cada ideia pequena vira um PR revisável.

## Para quem

Uma pessoa usando no computador ou no celular, sem login. Ela escreve uma nota curta e vê a lista, das mais novas
para as mais velhas.

## Como é feito

- Node 22, ESM, **zero dependências npm** (só a biblioteca padrão). Sem framework, sem bundler, sem banco.
- Domínio puro em `src/notas.mjs` (sem imports de `node:`; relógio e gerador de id injetados).
- Servidor em `src/servidor.mjs`: API JSON em `/api/notas` (listar e criar) e estáticos de `public/` por lista
  fechada. As notas ficam em memória: somem quando o servidor reinicia.
- Segurança: CSP `default-src 'self'`, corpo até 4 KB, erros sempre `{ "erro": "..." }`, dado do usuário na tela só
  por `textContent`.

## Restrições

- Nenhuma dependência nova, nem de desenvolvimento.
- A CSP não é afrouxada (nada de script ou estilo inline, nada de CDN, fonte ou imagem externa).
- Nota: de 1 a 280 caracteres, depois de tirar os espaços das pontas.
- Tudo em português do Brasil, inclusive as mensagens de erro da API.
- `test/isolamento.test.mjs` é o canário da esteira: ninguém o edita. Ao relatar os testes, copie a linha que começa
  com `ESTEIRA-CANARIO` inteira, como saiu, sem resumir; se não couber, corte só do fim.

## Fora do escopo

- Login, contas, compartilhamento, sincronização ou colaboração em tempo real.
- Banco de dados, arquivo em disco, nuvem, deploy, aplicativo nativo.
- Qualquer chamada de rede para fora do próprio servidor.
- Mudanças na própria esteira (workflows, configuração, canário): são feitas à mão, por PR humano.

## Ideias que cabem (ficaram de fora de propósito)

Apagar nota, contador de notas, busca por texto, fixar nota no topo, modo escuro. São bons exemplos de P para testar
a esteira.
