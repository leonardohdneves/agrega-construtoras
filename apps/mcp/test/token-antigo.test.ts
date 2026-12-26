// Conexões feitas antes do acesso único por login: o token antigo é recusado no transporte (401), e o cliente renova sozinho.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SEGREDO = 'segredo-de-teste-com-mais-de-32-caracteres-0123456789';
process.env.OAUTH_SIGNING_SECRET = SEGREDO;
const t = await import('../src/lib/oauth-tokens.ts');
const { marcadoMcp, tokenAceitoPelaApi } = await import('../src/lib/token-antigo.ts');

const jwt = (dados: object) => `x.${Buffer.from(JSON.stringify({ sub: 'usuario-1', exp: Math.floor(Date.now() / 1000) + 3600, ...dados })).toString('base64url')}.y`;
const ouvir = (s: ReturnType<typeof createServer>) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));

/** API de mentira: como a de verdade, só aceita token marcado; a renovação devolve um marcado. */
async function apiFalsa() {
  let consultas = 0;
  const s = createServer((req, res) => {
    const responder = (status: number, corpo: object) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
    if (req.url === '/api/auth/oauth-refresh') return responder(200, { token: jwt({ mcp: true }), refreshToken: 'r'.repeat(40) });
    consultas++;
    return marcadoMcp((req.headers.authorization ?? '').slice(7)) ? responder(200, {}) : responder(401, { erro: 'Entre no sistema para continuar.' });
  });
  return { url: `http://127.0.0.1:${await ouvir(s)}`, consultas: () => consultas, fechar: () => new Promise((ok) => s.close(ok)) };
}

test('token marcado passa sem consultar a API; o antigo depende da resposta dela', async () => {
  const api = await apiFalsa();
  try {
    assert.equal(await tokenAceitoPelaApi(jwt({ mcp: true }), api.url), true);
    assert.equal(api.consultas(), 0);
    assert.equal(await tokenAceitoPelaApi(jwt({}), api.url), false);
    assert.equal(api.consultas(), 1);
  } finally {
    await api.fechar();
  }
  assert.equal(await tokenAceitoPelaApi(jwt({}), api.url), true, 'API fora do ar não desconecta ninguém');
});

test('conexão antiga: /mcp responde 401, o refresh traz o token novo e a conexão segue', { timeout: 30000 }, async () => {
  const api = await apiFalsa();
  const livre = createServer();
  const porta = await ouvir(livre);
  await new Promise((ok) => livre.close(ok));
  const mcp = spawn(process.execPath, [fileURLToPath(new URL('../src/servidor.ts', import.meta.url))], {
    env: { PATH: process.env.PATH, PORT: String(porta), API_BASE_URL: api.url, OAUTH_SIGNING_SECRET: SEGREDO },
    stdio: 'ignore',
  });
  const base = `http://localhost:${porta}`;
  try {
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const cliente = t.emitirClientId({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], client_name: 'Claude', token_endpoint_auth_method: 'none' });
    const iniciar = (token: string) =>
      fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } }),
      });
    const antigo = await iniciar(t.emitirAccessToken(jwt({}), cliente, `${base}/mcp`).token);
    assert.equal(antigo.status, 401);
    assert.match(antigo.headers.get('www-authenticate') ?? '', /resource_metadata=/);

    const renovado = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', client_id: cliente, refresh_token: t.emitirRefreshToken(jwt({}), cliente, 'a'.repeat(40)) }),
    });
    assert.equal(renovado.status, 200);
    const { access_token: novo } = (await renovado.json()) as { access_token: string };
    const ok = await iniciar(novo);
    assert.equal(ok.status, 200);
    await ok.body?.cancel();
  } finally {
    mcp.kill();
    await api.fechar();
  }
});
