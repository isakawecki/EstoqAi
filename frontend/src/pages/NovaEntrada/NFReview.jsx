import { useState } from "react";
import { AlertTriangle, Check, Plus, Repeat2, Search, Sparkles } from "lucide-react";
import Modal from "../../components/ui/Modal";
import BuscaProduto from "./BuscaProduto";

/* Certeza da leitura (0 a 100), informada pela própria IA. Abaixo do limite, o item é destacado para conferência. */
const LIMITE_CERTEZA = 85;
const temCerteza = (c) => typeof c === "number" && Number.isFinite(c);
const corDaCerteza = (c) =>
  c >= LIMITE_CERTEZA ? { background: "var(--green-100)", color: "var(--green-600)", borda: "var(--border)" }
  : c >= 70 ? { background: "var(--amber-100)", color: "var(--amber-text)", borda: "var(--amber-500)" }
  : { background: "var(--red-100)", color: "var(--red-text)", borda: "var(--red-500)" };

function SeloCerteza({ certeza, rotulo = "Certeza" }) {
  if (!temCerteza(certeza)) return null;
  const cor = corDaCerteza(certeza);
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: cor.background, color: cor.color }} title="Certeza que a leitura tem de ter lido corretamente">
      {certeza < LIMITE_CERTEZA && <AlertTriangle size={12} />} {rotulo}: {Math.round(certeza)}%
    </span>
  );
}

// Unidade escrita de formas diferentes ("UN", "un.", "Und") conta como a mesma
const UNIDADES_IGUAIS = { und: "un", unid: "un", unidade: "un", pc: "pç", pcs: "pç", peca: "pç", "peça": "pç", lt: "l", litro: "l" };
const padraoUnidade = (u) => { const t = String(u ?? "").toLowerCase().replace(/[.\s]/g, ""); return UNIDADES_IGUAIS[t] || t; };
const unidadeDiferente = (it) => it.produtoVinculado?.unidade && String(it.unidade ?? "").trim()
  && padraoUnidade(it.produtoVinculado.unidade) !== padraoUnidade(it.unidade);

/* Etapa 2: pop-up de conferência. A pessoa corrige o que a IA leu antes de confirmar. */
export default function NFReview({ itens, setItens, nome, setNome, onConfirm, onCancel, enviando, erro, dadosNota }) {
  const invalido = !nome.trim() || itens.some((it) => !String(it.descricaoOriginal).trim() || !(it.quantidade > 0) || !String(it.unidade).trim());
  const atualizar = (id, campo, valor) => setItens(itens.map((it) => (it.id === id ? { ...it, [campo]: valor } : it)));
  const [buscandoId, setBuscandoId] = useState(null); // item com a busca de produto aberta
  const vincular = (id, produto) => {
    setItens(itens.map((it) => (it.id === id
      ? { ...it, produtoVinculado: produto ? { id: produto.id, nome: produto.nome, unidade: produto.unidade } : null, vinculoManual: true }
      : it)));
    setBuscandoId(null);
  };
  const duvidosos = itens.filter((it) => temCerteza(it.certeza) && it.certeza < LIMITE_CERTEZA).length;
  const leituraLocal = dadosNota?.leitura === "local";
  const todosAvisos = (dadosNota?.avisos || []).filter(Boolean);
  // Leitura local: o primeiro aviso explica por que a IA não leu (limite grátis, sem chave, sem internet...)
  const avisoSemIa = leituraLocal ? todosAvisos[0] : null;
  const avisosDaNota = leituraLocal ? todosAvisos.slice(1) : todosAvisos;

  return (
    <Modal
      title={<span className="flex items-center gap-2"><Sparkles size={17} style={{ color: "var(--teal-500)" }} /> Conferência da leitura</span>}
      onClose={onCancel} bloqueado={enviando} width={768}
      footer={<>
        <button onClick={onCancel} disabled={enviando} className="stk-btn-outline stk-focus px-4 py-2.5 rounded-lg text-sm">Cancelar</button>
        <button onClick={onConfirm} disabled={invalido || enviando} className="stk-btn-primary stk-focus px-5 py-2.5 rounded-lg text-sm flex items-center gap-2">
          <Check size={15} /> {enviando ? "Registrando…" : "Confirmar e dar entrada"}
        </button>
      </>}>
      <p className="text-sm -mt-1" style={{ color: "var(--text-500)" }}>Revise os itens lidos{leituraLocal ? "" : " pela IA"}. Corrija o que estiver errado antes de confirmar a entrada.</p>

      {(temCerteza(dadosNota?.certeza) || duvidosos > 0 || todosAvisos.length > 0) && (
        <div className="mt-4 p-3 rounded-lg border text-sm" style={{ borderColor: avisoSemIa ? "var(--amber-text)" : "var(--border)" }}>
          {avisoSemIa && (
            <p className="mb-2 flex items-start gap-1.5" style={{ color: "var(--amber-text)" }}>
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span><strong>Leitura sem IA.</strong> {avisoSemIa}</span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SeloCerteza certeza={dadosNota?.certeza} rotulo={leituraLocal ? "Certeza da leitura local" : "Certeza da leitura"} />
            {duvidosos > 0 && (
              <span style={{ color: "var(--amber-text)" }}>
                {duvidosos === 1 ? "1 item com certeza abaixo de" : `${duvidosos} itens com certeza abaixo de`} {LIMITE_CERTEZA}%: confira com atenção.
              </span>
            )}
          </div>
          {avisosDaNota.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 text-xs" style={{ color: "var(--text-500)" }}>
              {avisosDaNota.map((a) => <li key={a} className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {a}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="mt-5">
        <label className="text-xs font-medium" style={{ color: "var(--text-500)" }}>Nome para salvar esta nota fiscal</label>
        <input className="stk-input stk-focus mt-1" value={nome} onChange={(e) => setNome(e.target.value)} />
        <p className="text-xs mt-1" style={{ color: "var(--text-300)" }}>Sugestão baseada no fornecedor e CNPJ identificados na NF — pode editar se necessário</p>
      </div>

      <div className="flex flex-col gap-3 mt-5">
        {itens.map((it) => (
          <div key={it.id} className="p-4 rounded-lg border"
            style={{ borderColor: temCerteza(it.certeza) ? corDaCerteza(it.certeza).borda : "var(--border)", borderWidth: temCerteza(it.certeza) && it.certeza < LIMITE_CERTEZA ? 2 : 1 }}>
            <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
              <div className="col-span-2 md:col-span-5">
                <label className="text-xs font-medium flex items-center justify-between gap-2" style={{ color: "var(--text-500)" }}>
                  Item lido na NF <SeloCerteza certeza={it.certeza} />
                </label>
                <input className="stk-input stk-focus mt-1" value={it.descricaoOriginal} onChange={(e) => atualizar(it.id, "descricaoOriginal", e.target.value)} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium" style={{ color: "var(--text-500)" }}>Qtd.</label>
                <input type="number" className="stk-input stk-focus mt-1 font-mono" value={it.quantidade} onChange={(e) => atualizar(it.id, "quantidade", Number(e.target.value))} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium" style={{ color: "var(--text-500)" }}>Unid.</label>
                <input className="stk-input stk-focus mt-1" value={it.unidade} onChange={(e) => atualizar(it.id, "unidade", e.target.value)} />
              </div>
              <div className="col-span-2 md:col-span-3">
                <label className="text-xs font-medium" style={{ color: "var(--text-500)" }}>Vínculo no estoque</label>
                {it.produtoVinculado ? (
                  <div className="mt-1 text-xs font-medium px-2.5 py-2 rounded-md flex items-center gap-1.5" style={{ background: "var(--green-100)", color: "var(--green-600)" }}>
                    <Check size={13} className="shrink-0" /> {it.produtoVinculado.nome}
                  </div>
                ) : (
                  <div className="mt-1 text-xs font-medium px-2.5 py-2 rounded-md flex items-center gap-1.5" style={{ background: "var(--amber-100)", color: "var(--amber-text)" }}>
                    <Plus size={13} className="shrink-0" /> Produto novo
                  </div>
                )}
                {buscandoId !== it.id && (
                  <button type="button" onClick={() => setBuscandoId(it.id)} disabled={enviando}
                    className="stk-focus mt-1.5 text-xs font-medium flex items-start gap-1 text-left rounded px-1 py-0.5" style={{ color: "var(--teal-600)" }}>
                    {it.produtoVinculado ? <><Repeat2 size={13} className="shrink-0 mt-px" /> Trocar produto</> : <><Search size={13} className="shrink-0 mt-px" /> Escolher produto existente</>}
                  </button>
                )}
              </div>
            </div>
            {buscandoId === it.id && (
              <BuscaProduto descricao={it.descricaoOriginal} vinculadoId={it.produtoVinculado?.id}
                onEscolher={(p) => vincular(it.id, p)} onProdutoNovo={() => vincular(it.id, null)} onFechar={() => setBuscandoId(null)} />
            )}
            {it.produtoVinculado && (
              <p className="text-xs mt-2" style={{ color: "var(--text-300)" }}>
                {it.vinculoManual
                  ? "Escolhido por você: a quantidade será somada a este produto, sem criar outro."
                  : "Identificado automaticamente por palavra-chave cadastrada — nenhum produto duplicado será criado."}
              </p>
            )}
            {!it.produtoVinculado && it.vinculoManual && (
              <p className="text-xs mt-2" style={{ color: "var(--text-300)" }}>Será cadastrado como produto novo na próxima etapa.</p>
            )}
            {unidadeDiferente(it) && (
              <p className="text-xs mt-2 flex items-start gap-1.5" style={{ color: "var(--amber-text)" }}>
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                O produto é controlado em {it.produtoVinculado.unidade} e a nota está em {it.unidade}: confira a quantidade (o estoque soma o número informado).
              </p>
            )}
            {(it.avisos || []).length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-xs" style={{ color: "var(--amber-text)" }}>
                {it.avisos.map((a) => <li key={a} className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {a}</li>)}
              </ul>
            )}
          </div>
        ))}
      </div>
      {erro && <p className="text-sm mt-4" style={{ color: "var(--red-500)" }}>{erro}</p>}
    </Modal>
  );
}
