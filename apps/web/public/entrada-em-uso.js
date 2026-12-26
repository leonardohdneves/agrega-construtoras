// Página da entrada pelo Agrega Conta com o login em uso (apps/api/src/rotas/auth.ts): o código do botão vale uma vez, então um toque só.
document.querySelector('form').addEventListener('submit', (e) => {
  e.target.querySelector('button').disabled = true;
});
