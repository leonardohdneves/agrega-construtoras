import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configEmail, emailBoasVindas, emailNovoInteressado, emailPropostaAceita, enviarEmail } from '../src/lib/email.ts';

const ativo = configEmail({ RESEND_API_KEY: 're_teste', EMAIL_FROM: 'Agrega <avisos@agregaerp.com.br>', ADMIN_EMAIL: 'admin@exemplo.com' });

test('configEmail: sem chave ou remetente, fica desligado; avisos vão para o ADMIN_EMAIL', () => {
  assert.equal(configEmail({}).ativo, false);
  assert.equal(configEmail({ RESEND_API_KEY: 'x' }).ativo, false);
  assert.equal(ativo.ativo, true);
  assert.equal(ativo.avisos, 'admin@exemplo.com');
  assert.equal(ativo.appUrl, 'https://app.agregaerp.com.br');
  assert.equal(configEmail({ EMAIL_AVISOS: 'c@x.com', ADMIN_EMAIL: 'a@x.com', APP_URL: 'https://x.com/' }).avisos, 'c@x.com');
  assert.equal(configEmail({ APP_URL: 'https://x.com/' }).appUrl, 'https://x.com');
});

test('enviarEmail: desligado não chama o Resend', async () => {
  let chamou = false;
  const ok = await enviarEmail({ para: 'a@x.com', assunto: 'oi', texto: 't' }, configEmail({}), (async () => {
    chamou = true;
    return new Response('{}');
  }) as typeof fetch);
  assert.equal(ok, false);
  assert.equal(chamou, false);
});

test('enviarEmail: monta o pedido para o Resend', async () => {
  let url = '';
  let init: RequestInit | undefined;
  const ok = await enviarEmail({ para: 'a@x.com', assunto: 'Linha 1\nLinha 2', texto: 'corpo', responderPara: 'r@x.com' }, ativo, (async (u: string, i: RequestInit) => {
    url = u;
    init = i;
    return new Response('{"id":"1"}', { status: 200 });
  }) as unknown as typeof fetch);
  assert.equal(ok, true);
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal((init!.headers as Record<string, string>).Authorization, 'Bearer re_teste');
  const corpo = JSON.parse(String(init!.body));
  assert.deepEqual(corpo, { from: 'Agrega <avisos@agregaerp.com.br>', to: ['a@x.com'], subject: 'Linha 1 Linha 2', text: 'corpo', reply_to: 'r@x.com' });
});

test('enviarEmail: erro do Resend ou de rede não lança, só registra', async () => {
  const logs: string[] = [];
  const recusa = await enviarEmail({ para: 'a@x.com', assunto: 'a', texto: 'b' }, ativo, (async () => new Response('dominio nao verificado', { status: 403 })) as typeof fetch, (m) => logs.push(m));
  const rede = await enviarEmail({ para: 'a@x.com', assunto: 'a', texto: 'b' }, ativo, (async () => {
    throw new Error('sem rede');
  }) as typeof fetch, (m) => logs.push(m));
  assert.equal(recusa, false);
  assert.equal(rede, false);
  assert.match(logs[0], /403/);
  assert.match(logs[1], /sem rede/);
});

test('modelos: aviso de interessado, aceite e boas-vindas em HTML e texto', () => {
  const i = emailNovoInteressado({ empresa: 'Alfa', responsavel: 'Ana Lima', email: 'ana@alfa.com', telefone: '62 9999', uf: 'GO', cidade: 'Goiânia', pacote: 'completo', mensagem: null }, ativo)!;
  assert.equal(i.para, 'admin@exemplo.com');
  assert.equal(i.responderPara, 'ana@alfa.com');
  assert.match(i.texto, /Cidade: Goiânia\/GO/);
  assert.doesNotMatch(i.texto, /Mensagem/);
  assert.match(i.html!, /Goiânia\/GO/);
  assert.equal(emailNovoInteressado({ empresa: 'A', responsavel: 'B', email: 'b@x', telefone: '1', pacote: 'p' }, configEmail({})), null);

  const a = emailPropostaAceita({ empresa: 'Alfa', nome: 'Ana', cargo: 'Diretora', testeInicio: '10/12/2026', testeFim: '09/01/2027' }, ativo)!;
  assert.equal(a.assunto, 'Proposta aceita: Alfa');

  const b = emailBoasVindas({ nome: 'João Silva', email: 'joao@alfa.com', empresa: 'Alfa' }, ativo);
  assert.equal(b.para, 'joao@alfa.com');
  assert.equal(b.assunto, 'Bem-vindo ao Agrega, João');
  assert.match(b.texto, /Acessar o Agrega: https:\/\/app\.agregaerp\.com\.br/);
  assert.match(b.texto, /Leonardo Neves\nCEO · Agrega/);
  assert.match(b.texto, /Obrigado por criar a conta da Alfa/);
  assert.equal(b.nomeRemetente, 'Leonardo Neves · Agrega');
  assert.equal(b.responderPara, 'leonardoneves@agregaerp.com.br');
  assert.match(b.html!, /src="https:\/\/app\.agregaerp\.com\.br\/email\/assinatura-leonardo\.png"/);
  assert.match(a.texto, /Equipe Agrega/);
  assert.match(b.html!, /href="https:\/\/app\.agregaerp\.com\.br"/);
  assert.match(b.html!, /src="https:\/\/app\.agregaerp\.com\.br\/email\/logo-agrega\.png"/);
});

test('modelos: o que vem do formulário é escapado no HTML', () => {
  const i = emailNovoInteressado({ empresa: '<script>x</script>', responsavel: 'Ana "A"', email: 'a@x.com', telefone: '1', pacote: 'p', mensagem: '<img src=x onerror=alert(1)>' }, ativo)!;
  assert.doesNotMatch(i.html!, /<script>|<img src=x/);
  assert.match(i.html!, /&lt;script&gt;/);
});
