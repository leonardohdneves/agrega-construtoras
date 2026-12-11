// Chave de acesso (passkey, WebAuthn): entrar com biometria, PIN ou chave do aparelho, sem digitar e-mail e senha.
// O cadastro exige estar logado (em Minha conta). A entrada é pública, protegida por desafio de uso único e limite de tentativas.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Banco } from '../db.ts';
import { ErroHttp } from '../lib/erros.ts';
import { usuarioPublico } from '../formatos.ts';
import { COOKIE_APARELHO, exigir, exigirSessaoBasica, gravarSessao, marcarAparelho } from '../sessao.ts';

const NOME_APP = 'Agrega Construtoras';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O site em que a chave vale: o endereço pelo qual a pessoa abriu o app. */
function sitio(req: FastifyRequest) {
  const host = String(req.hostname || req.headers.host || '');
  return { rpID: host.replace(/:\d+$/, ''), origem: `${req.protocol}://${host}` };
}

const paraBase64Url = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const deBase64Url = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

async function guardarDesafio(banco: Banco, desafio: string, usuarioId: string | null, tipo: 'registro' | 'entrada' | 'desbloqueio') {
  await banco.query('DELETE FROM desafios_webauthn WHERE expira_em < now()');
  return (await banco.query('INSERT INTO desafios_webauthn (desafio, usuario_id, tipo) VALUES ($1, $2, $3) RETURNING id', [desafio, usuarioId, tipo])).rows[0].id as string;
}

/** Usa o desafio uma única vez: some ao ser lido, valendo ou não. */
async function gastarDesafio(banco: Banco, id: string, tipo: 'registro' | 'entrada' | 'desbloqueio', usuarioId: string | null) {
  if (!UUID.test(id)) throw new ErroHttp(400, 'O pedido expirou. Tente de novo.');
  const r = (await banco.query('DELETE FROM desafios_webauthn WHERE id = $1 AND tipo = $2 AND usuario_id IS NOT DISTINCT FROM $3 AND expira_em >= now() RETURNING desafio', [id, tipo, usuarioId])).rows[0];
  if (!r) throw new ErroHttp(400, 'O pedido expirou. Tente de novo.');
  return r.desafio as string;
}

export function rotasPasskeys(banco: Banco) {
  return async function (app: FastifyInstance) {
    // ----- Cadastro (logado) -----
    app.post('/passkey/registro/opcoes', { preHandler: exigir(banco) }, async (req) => {
      const u = (await banco.query('SELECT id, nome, email FROM usuarios WHERE id = $1', [req.usuario!.id])).rows[0];
      const existentes = (await banco.query('SELECT credencial_id, transportes FROM chaves_acesso WHERE usuario_id = $1', [u.id])).rows;
      const { rpID } = sitio(req);
      const opcoes = await generateRegistrationOptions({
        rpName: NOME_APP,
        rpID,
        userName: u.email as string,
        userDisplayName: u.nome as string,
        userID: new Uint8Array(Buffer.from(String(u.id).replace(/-/g, ''), 'hex')),
        attestationType: 'none',
        excludeCredentials: existentes.map((c) => ({ id: c.credencial_id as string, transports: c.transportes as never })),
        // Só a biometria do próprio aparelho: chaves de segurança USB ou de outro aparelho não são oferecidas no cadastro.
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      });
      const desafioId = await guardarDesafio(banco, opcoes.challenge, u.id as string, 'registro');
      return { opcoes, desafioId };
    });

    const corpoRegistro = z.object({ desafioId: z.string(), nome: z.string().trim().max(60).optional(), resposta: z.record(z.unknown()) });
    app.post('/passkey/registro', { preHandler: exigir(banco), schema: { body: corpoRegistro } }, async (req, reply) => {
      const d = corpoRegistro.parse(req.body);
      const usuarioId = req.usuario!.id;
      const desafio = await gastarDesafio(banco, d.desafioId, 'registro', usuarioId);
      const { rpID, origem } = sitio(req);
      let v;
      try {
        v = await verifyRegistrationResponse({ response: d.resposta as unknown as RegistrationResponseJSON, expectedChallenge: desafio, expectedOrigin: origem, expectedRPID: rpID, requireUserVerification: true });
      } catch {
        throw new ErroHttp(400, 'Não foi possível cadastrar esta chave de acesso. Tente de novo.');
      }
      if (!v.verified) throw new ErroHttp(400, 'Não foi possível cadastrar esta chave de acesso. Tente de novo.');
      const c = v.registrationInfo.credential;
      const n = (await banco.query('SELECT count(*)::int AS n FROM chaves_acesso WHERE usuario_id = $1', [usuarioId])).rows[0].n as number;
      if (n >= 10) throw new ErroHttp(400, 'Limite de 10 chaves de acesso por usuário. Remova uma para cadastrar outra.');
      const nome = d.nome || `Aparelho ${n + 1}`;
      try {
        await banco.query('INSERT INTO chaves_acesso (usuario_id, credencial_id, chave_publica, contador, transportes, nome) VALUES ($1, $2, $3, $4, $5, $6)', [usuarioId, c.id, paraBase64Url(c.publicKey), c.counter, c.transports ?? [], nome]);
      } catch {
        throw new ErroHttp(409, 'Esta chave de acesso já está cadastrada.');
      }
      // Este aparelho passa a ser o da chave: depois de 30 min sem uso, pede a biometria de novo.
      marcarAparelho(reply, c.id);
      return { ok: true };
    });

    app.get('/passkeys', { preHandler: exigir(banco) }, async (req) => {
      const r = await banco.query('SELECT id, nome, criado_em, ultimo_uso FROM chaves_acesso WHERE usuario_id = $1 ORDER BY criado_em', [req.usuario!.id]);
      return { chaves: r.rows.map((c) => ({ id: c.id as string, nome: c.nome as string, criadoEm: c.criado_em, ultimoUso: c.ultimo_uso ?? null })) };
    });

    app.delete<{ Params: { id: string } }>('/passkeys/:id', { preHandler: exigir(banco) }, async (req) => {
      if (!UUID.test(req.params.id)) throw new ErroHttp(404, 'Chave não encontrada.');
      const r = await banco.query('DELETE FROM chaves_acesso WHERE id = $1 AND usuario_id = $2', [req.params.id, req.usuario!.id]);
      if (!r.rowCount) throw new ErroHttp(404, 'Chave não encontrada.');
      return { ok: true };
    });

    // ----- Entrada (pública) -----
    const limite = { rateLimit: { max: 20, timeWindow: '1 minute' } };
    app.post('/passkey/entrar/opcoes', { config: limite }, async (req) => {
      const { rpID } = sitio(req);
      const opcoes = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      const desafioId = await guardarDesafio(banco, opcoes.challenge, null, 'entrada');
      return { opcoes, desafioId };
    });

    const corpoEntrada = z.object({ desafioId: z.string(), resposta: z.record(z.unknown()) });
    const MSG = 'Não foi possível entrar com esta chave de acesso. Entre com e-mail e senha.';
    app.post('/passkey/entrar', { config: limite, schema: { body: corpoEntrada } }, async (req, reply) => {
      const d = corpoEntrada.parse(req.body);
      const desafio = await gastarDesafio(banco, d.desafioId, 'entrada', null);
      const resposta = d.resposta as unknown as AuthenticationResponseJSON;
      const chave = (
        await banco.query(
          `SELECT k.*, u.id AS uid, u.perfil, u.empresa_id, u.sessao_versao, u.ativo, u.excluido_em, e.ativo AS empresa_ativa, e.modulos_contratados
             FROM chaves_acesso k JOIN usuarios u ON u.id = k.usuario_id LEFT JOIN empresas e ON e.id = u.empresa_id
            WHERE k.credencial_id = $1`,
          [String(resposta.id ?? '')],
        )
      ).rows[0];
      if (!chave || chave.excluido_em || !chave.ativo) throw new ErroHttp(401, MSG);
      const { rpID, origem } = sitio(req);
      let v;
      try {
        v = await verifyAuthenticationResponse({
          response: resposta,
          expectedChallenge: desafio,
          expectedOrigin: origem,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: { id: chave.credencial_id as string, publicKey: deBase64Url(chave.chave_publica as string), counter: Number(chave.contador), transports: chave.transportes as never },
        });
      } catch {
        throw new ErroHttp(401, MSG);
      }
      if (!v.verified) throw new ErroHttp(401, MSG);
      if (chave.empresa_id && !chave.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
      await banco.query('UPDATE chaves_acesso SET contador = $2, ultimo_uso = now() WHERE id = $1', [chave.id, v.authenticationInfo.newCounter]);
      await banco.query('UPDATE usuarios SET ultimo_acesso = now() WHERE id = $1', [chave.uid]);
      gravarSessao(reply, { id: chave.uid, perfil: chave.perfil, empresaId: chave.empresa_id, sessaoVersao: chave.sessao_versao, desbloqueioEm: Math.floor(Date.now() / 1000) });
      marcarAparelho(reply, chave.credencial_id as string);
      const u = (await banco.query('SELECT * FROM usuarios WHERE id = $1', [chave.uid])).rows[0];
      return { usuario: usuarioPublico(u, chave.empresa_id ? chave.modulos_contratados : undefined) };
    });

    // ----- Desbloqueio do aparelho (sessão aberta, aparelho bloqueado após 30 min sem uso) -----
    const MSG_DESBLOQUEIO = 'Não foi possível desbloquear com esta biometria. Entre com a senha.';
    app.post('/passkey/desbloqueio/opcoes', { config: limite, preHandler: exigirSessaoBasica(banco) }, async (req) => {
      const credencial = req.sessaoPorCookie ? req.cookies?.[COOKIE_APARELHO] : undefined;
      const chave = credencial ? (await banco.query('SELECT credencial_id, transportes FROM chaves_acesso WHERE usuario_id = $1 AND credencial_id = $2', [req.usuario!.id, credencial])).rows[0] : undefined;
      if (!chave) throw new ErroHttp(404, 'Este aparelho não tem biometria cadastrada.');
      const { rpID } = sitio(req);
      const opcoes = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
        allowCredentials: [{ id: chave.credencial_id as string, transports: chave.transportes as never }],
      });
      const desafioId = await guardarDesafio(banco, opcoes.challenge, req.usuario!.id, 'desbloqueio');
      return { opcoes, desafioId };
    });

    app.post('/passkey/desbloqueio', { config: limite, preHandler: exigirSessaoBasica(banco), schema: { body: corpoEntrada } }, async (req, reply) => {
      const d = corpoEntrada.parse(req.body);
      const usuarioId = req.usuario!.id;
      const desafio = await gastarDesafio(banco, d.desafioId, 'desbloqueio', usuarioId);
      const resposta = d.resposta as unknown as AuthenticationResponseJSON;
      const credencial = req.sessaoPorCookie ? req.cookies?.[COOKIE_APARELHO] : undefined;
      // Só vale a chave cadastrada neste aparelho, nunca outra da mesma conta.
      if (!credencial || String(resposta.id ?? '') !== credencial) throw new ErroHttp(401, MSG_DESBLOQUEIO);
      const chave = (await banco.query('SELECT * FROM chaves_acesso WHERE usuario_id = $1 AND credencial_id = $2', [usuarioId, credencial])).rows[0];
      if (!chave) throw new ErroHttp(401, MSG_DESBLOQUEIO);
      const { rpID, origem } = sitio(req);
      let v;
      try {
        v = await verifyAuthenticationResponse({
          response: resposta,
          expectedChallenge: desafio,
          expectedOrigin: origem,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: { id: chave.credencial_id as string, publicKey: deBase64Url(chave.chave_publica as string), counter: Number(chave.contador), transports: chave.transportes as never },
        });
      } catch {
        throw new ErroHttp(401, MSG_DESBLOQUEIO);
      }
      if (!v.verified) throw new ErroHttp(401, MSG_DESBLOQUEIO);
      await banco.query('UPDATE chaves_acesso SET contador = $2, ultimo_uso = now() WHERE id = $1', [chave.id, v.authenticationInfo.newCounter]);
      gravarSessao(reply, { id: usuarioId, perfil: req.usuario!.perfil, empresaId: req.usuario!.empresaId, sessaoVersao: req.sessao!.ver ?? 0, inicio: req.sessao!.ini, desbloqueioEm: Math.floor(Date.now() / 1000) });
      return { ok: true };
    });
  };
}
