// Avisos de cobrança do Agrega Conta: faixa no topo (implantação, teste, atraso) e popup a cada login a partir do 10º dia de atraso.
import { useState } from 'react';
import { useSessao } from '../sessao';

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('pt-BR');

export function AvisoCobranca() {
  const { cobranca, usuario } = useSessao();
  const [fechado, setFechado] = useState(() => sessionStorage.getItem('cobrancaPopup') === '1');
  if (!usuario || !cobranca || !cobranca.regras) return null;
  const { regras, situacao, fatura } = cobranca;
  let texto = '';
  let link = fatura?.link ?? null;
  if (situacao === 'somente_leitura') texto = `🔒 Modo somente leitura: fatura em atraso há ${cobranca.diasAtraso} dias. Você pode ver e exportar, mas não editar.`;
  else if (situacao === 'atrasada') {
    texto = (cobranca.diasAtraso ?? 0) >= 5
      ? `⚠ Fatura em atraso há ${cobranca.diasAtraso} dias. Em ${cobranca.diasParaBloqueio} dia(s) o sistema passa para modo somente leitura.`
      : `⚠ Sua fatura${fatura ? ' de ' + dt(fatura.vencimento) : ''} está em atraso. Regularize para evitar o bloqueio.`;
  } else if (situacao === 'pendente_implantacao') texto = 'Seu ambiente está em implantação. Pode entrar e configurar com a nossa equipe. Os 15 dias grátis começam quando a implantação for concluída.';
  else if (situacao === 'teste') { link = null; texto = `Seu teste grátis termina em ${regras.diasRestantesTeste} dia(s). Depois, a cobrança começa no cartão cadastrado.`; }
  const earlyVencido = regras.motivo === 'early_access_expirado';
  const planos = cobranca.linkPlanos ?? 'https://agregaerp.com.br/planos';
  if (situacao === 'early_access') {
    link = planos;
    texto = earlyVencido ? '🔒 O período de teste (early access) terminou. Você pode ver e exportar, mas não editar. Contrate um plano para voltar.' : `Você está no early access: ${regras.diasRestantesTeste} dia(s) restantes sem cobrança. Depois, é só contratar um plano.`;
  }
  const vermelha = regras.faixa === 'vermelha';
  return (
    <>
      {regras.faixa && texto && (
        <div role="status" className="nao-imprimir" style={{ position: 'sticky', top: 0, zIndex: 900, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', padding: '8px 14px', fontSize: 14, background: vermelha ? '#FDE8E8' : '#FFF4D6', color: vermelha ? '#8F1D1D' : '#6B4E00', borderBottom: `1px solid ${vermelha ? '#F3B7B7' : '#EBD28A'}` }}>
          <span>{texto}</span>
          {link && <a href={link} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: 'inherit' }}>{situacao === 'early_access' ? 'Ver planos e contratar' : 'Pagar agora'}</a>}
        </div>
      )}
      {regras.popupNoLogin && !fechado && (
        <div role="dialog" aria-modal="true" className="nao-imprimir" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(15,20,30,.55)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface-card, #fff)', borderRadius: 14, padding: 24, maxWidth: 460, width: '100%', boxShadow: '0 12px 40px rgba(0,0,0,.3)' }}>
            {earlyVencido ? (
              <>
                <h2 style={{ margin: '0 0 10px', color: '#B42323' }}>Seu período de teste terminou</h2>
                <p style={{ lineHeight: 1.6 }}>O early access da sua empresa acabou. O acesso está em <b>modo somente leitura</b>: você continua vendo e exportando tudo, mas não consegue criar nem alterar registros. Contrate um plano para continuar com os seus dados do jeito que estão.</p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
                  <a className="btn btn-primario" href={planos} target="_blank" rel="noopener noreferrer">Ver planos e contratar</a>
                  <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={() => { sessionStorage.setItem('cobrancaPopup', '1'); setFechado(true); }}>Continuar em leitura</button>
                </div>
                <small style={{ display: 'block', marginTop: 14, color: '#6B7280' }}>Este aviso aparece a cada login até a contratação.</small>
              </>
            ) : (
              <>
            <h2 style={{ margin: '0 0 10px', color: '#B42323' }}>Sua fatura está em atraso há {cobranca.diasAtraso} dias</h2>
            <p style={{ lineHeight: 1.6 }}>O acesso da sua empresa está em <b>modo somente leitura</b>: você continua vendo e exportando tudo, mas não consegue criar nem alterar registros até a regularização.</p>
            {fatura && <p style={{ margin: '8px 0' }}>Fatura de <b>{brl(fatura.valorCentavos)}</b>, vencimento <b>{dt(fatura.vencimento)}</b>.</p>}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
              {fatura?.link && <a className="btn btn-primario" href={fatura.link} target="_blank" rel="noopener noreferrer">Pagar agora com Pix</a>}
              <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={() => { sessionStorage.setItem('cobrancaPopup', '1'); setFechado(true); }}>Continuar em leitura</button>
            </div>
            <small style={{ display: 'block', marginTop: 14, color: '#6B7280' }}>Já pagou? A liberação é automática em poucos minutos. Este aviso aparece a cada login até a regularização.</small>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
