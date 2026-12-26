// Tokens de sessão emitidos antes do acesso único por login não trazem a marca `mcp` e a API deixou de aceitá-los.
// Sem conferir aqui, o assistente só veria um erro dentro da ferramenta; com o 401 no transporte, ele renova sozinho
// pelo refresh token e segue conectado, sem novo login. Token já marcado passa direto, sem chamada extra.

/** O token de sessão foi emitido para o servidor MCP (traz a marca)? */
export function marcadoMcp(jwt: string): boolean {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'))?.mcp === true;
  } catch {
    return false;
  }
}

/** Falso só quando a API recusa o token (401). Com a API fora do ar ou outra resposta, segue: o erro aparece na ferramenta. */
export async function tokenAceitoPelaApi(jwt: string, apiBase: string): Promise<boolean> {
  if (marcadoMcp(jwt)) return true;
  try {
    const r = await fetch(`${apiBase.replace(/\/+$/, '')}/api/auth/eu`, { headers: { Authorization: `Bearer ${jwt}` }, signal: AbortSignal.timeout(10000) });
    return r.status !== 401;
  } catch {
    return true;
  }
}
