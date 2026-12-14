// Sobe o bloco de notas na porta PORT (padrão 3000).
import { criarServidor } from './servidor.mjs';

const porta = Number(process.env.PORT) || 3000;
criarServidor().listen(porta, () => console.log(`bloco de notas em http://localhost:${porta}`));
