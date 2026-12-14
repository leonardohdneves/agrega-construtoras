// Comercial · Novo contrato direto: serviço já fechado (contrato em papel), sem passar por proposta.
// Também serve para regularizar obra ou laudo antigo: abra por "Serviços sem contrato" e o contrato já nasce ligado a ele.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, lerNumero, type Fornecedor } from '../api';
import { ARQUIVO_BASE64 } from '../componentes/AnexosLaudo';

const TIPOS: { id: string; nome: string; servico: 'execucao' | 'acompanhamento' | 'laudo' }[] = [
  { id: 'acompanhamento', nome: 'Acompanhamento de obra por visitas', servico: 'acompanhamento' },
  { id: 'laudo', nome: 'Laudo técnico', servico: 'laudo' },
  { id: 'administracao', nome: 'Obra por administração', servico: 'execucao' },
  { id: 'preco_global', nome: 'Obra por preço global', servico: 'execucao' },
  { id: 'preco_unitario', nome: 'Obra por preço unitário', servico: 'execucao' },
  { id: 'servicos_tecnicos', nome: 'Serviços técnicos', servico: 'execucao' },
];
const TIPOS_ARQUIVO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

export function ComContratoNovo() {
  const navegar = useNavigate();
  const [busca] = useSearchParams();
  const obraId = busca.get('obraId') ?? '';
  const laudoId = busca.get('laudoId') ?? '';
  const servicoUrl = busca.get('servico');
  const [clientes, setClientes] = useState<Fornecedor[] | null>(null);
  const [tipo, setTipo] = useState(busca.get('tipo') ?? (servicoUrl === 'laudo' ? 'laudo' : 'acompanhamento'));
  const [clienteId, setClienteId] = useState('');
  const [titulo, setTitulo] = useState(busca.get('titulo') ?? '');
  const [valor, setValor] = useState('');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [obs, setObs] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<{ clientes: Fornecedor[] }>('/adm/clientes').then((r) => setClientes(r.clientes.filter((c) => c.ativo))).catch((e) => setErro((e as Error).message));
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    if (arquivo && (!TIPOS_ARQUIVO.includes(arquivo.type) || arquivo.size > 10 * 1024 * 1024)) {
      setErro('O arquivo do contrato deve ser PDF ou foto (JPG, PNG ou WEBP), de até 10 MB.');
      return;
    }
    setOcupado(true);
    try {
      const r = await api<{ id: string }>('/contratos-servico', {
        metodo: 'POST',
        corpo: { tipo, clienteId, titulo: titulo.trim(), valor: lerNumero(valor) ?? 0, dataInicio: inicio || null, dataFim: fim || null, observacoes: obs.trim() || null, obraId: obraId || null, laudoId: laudoId || null },
      });
      if (arquivo) {
        try {
          await api(`/contratos-servico/${r.id}/anexos`, { metodo: 'POST', corpo: { nome: arquivo.name, tipo: arquivo.type, arquivo: await ARQUIVO_BASE64(arquivo) } });
        } catch (err) {
          navegar(`/com/contratos/${r.id}`, { state: { aviso: `Contrato criado, mas o arquivo não foi enviado: ${(err as Error).message}. Anexe de novo abaixo.` } });
          return;
        }
      }
      navegar(`/com/contratos/${r.id}`);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  const ligado = obraId ? 'a obra escolhida' : laudoId ? 'o laudo escolhido' : '';
  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Novo contrato</h1>
          <span className="muted">Para serviço já fechado, sem proposta. Não gera lançamentos a receber.{ligado ? ` O contrato será ligado a ${ligado}.` : ''}</span>
        </div>
        <div className="acoes"><Link className="btn" to="/com/contratos">Voltar aos contratos</Link></div>
      </div>
      <form className="card form" onSubmit={salvar} style={{ maxWidth: 720 }}>
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        <div className="campo">
          <label htmlFor="nc-tipo">Tipo de serviço *</label>
          <select id="nc-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} disabled={!!obraId || !!laudoId}>
            {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="nc-cliente">Cliente *</label>
          <select id="nc-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)} required>
            <option value="">{clientes ? 'Escolha o cliente…' : 'Carregando…'}</option>
            {clientes?.map((c) => <option key={c.id} value={c.id}>{c.nomeFantasia || c.razaoSocial}</option>)}
          </select>
          <span className="small muted">Não está na lista? <Link to="/adm/clientes">Cadastre em Administrativo › Clientes</Link>.</span>
        </div>
        <div className="campo">
          <label htmlFor="nc-titulo">Título *</label>
          <input id="nc-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} required minLength={3} maxLength={200} placeholder="Ex.: Acompanhamento da obra Pedro Alberto" />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="campo"><label htmlFor="nc-valor">Valor total (R$)</label><input id="nc-valor" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></div>
          <div className="campo"><label htmlFor="nc-inicio">Início da vigência</label><input id="nc-inicio" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} /></div>
          <div className="campo"><label htmlFor="nc-fim">Fim da vigência</label><input id="nc-fim" type="date" value={fim} onChange={(e) => setFim(e.target.value)} /></div>
        </div>
        <div className="campo">
          <label htmlFor="nc-arquivo">Contrato assinado (PDF ou foto, até 10 MB)</label>
          <input id="nc-arquivo" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
        </div>
        <div className="campo">
          <label htmlFor="nc-obs">Observações</label>
          <textarea id="nc-obs" rows={3} maxLength={2000} value={obs} onChange={(e) => setObs(e.target.value)} />
        </div>
        <div className="acoes"><button className="btn btn-primario" type="submit" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Cadastrar contrato'}</button></div>
      </form>
    </>
  );
}
