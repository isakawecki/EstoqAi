import { useEffect, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { api } from "../../services/api";
import { useDebounce } from "../../hooks/useDebounce";

/*
  Busca de produto ativo para ligar a um item da nota (tela de conferência).
  onEscolher(produto) liga o item ao produto; onProdutoNovo() desfaz o vínculo (o item vira produto novo).
*/
export default function BuscaProduto({ descricao, vinculadoId, onEscolher, onProdutoNovo, onFechar }) {
  const [termo, setTermo] = useState("");
  const [resultados, setResultados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState("");
  const atraso = useDebounce(termo, 250);
  const campo = useRef(null);

  useEffect(() => { campo.current?.focus(); }, []);

  useEffect(() => {
    const q = atraso.trim();
    if (q.length < 2) { setResultados([]); setErro(""); return undefined; }
    let vivo = true;
    setBuscando(true);
    api.produtos.buscarAtivosPorNome(q)
      .then((r) => { if (vivo) { setResultados(r.slice(0, 8)); setErro(""); } })
      .catch((e) => { if (vivo) setErro(e.message); })
      .finally(() => { if (vivo) setBuscando(false); });
    return () => { vivo = false; };
  }, [atraso]);

  return (
    <div className="mt-3 p-3 rounded-lg border" style={{ borderColor: "var(--teal-500)", background: "var(--surface)" }}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium" style={{ color: "var(--text-500)" }}>
          Ligar "{descricao}" a um produto já cadastrado
        </p>
        <button type="button" onClick={onFechar} className="stk-focus rounded p-1" aria-label="Fechar busca" style={{ color: "var(--text-500)" }}>
          <X size={15} />
        </button>
      </div>
      <div className="relative mt-2">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-300)" }} />
        <input ref={campo} className="stk-input stk-focus" style={{ paddingLeft: 34 }} placeholder="Buscar produto pelo nome (ex.: batata)"
          value={termo} onChange={(e) => setTermo(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onFechar(); }} />
      </div>

      {termo.trim().length >= 2 && (
        <div className="mt-2 flex flex-col gap-1 max-h-60 overflow-y-auto">
          {erro && <p className="text-xs" style={{ color: "var(--red-500)" }}>{erro}</p>}
          {!erro && !buscando && resultados.length === 0 && atraso.trim() === termo.trim() && (
            <p className="text-xs py-2" style={{ color: "var(--text-500)" }}>Nenhum produto ativo encontrado com esse nome.</p>
          )}
          {resultados.map((p) => (
            <button key={p.id} type="button" onClick={() => onEscolher(p)} disabled={p.id === vinculadoId}
              className="stk-focus text-left px-3 py-2 rounded-md border hover:shadow-sm disabled:opacity-60"
              style={{ borderColor: "var(--border)" }}>
              <span className="block text-sm font-medium">{p.nome}{p.id === vinculadoId ? " (já ligado)" : ""}</span>
              <span className="block text-xs font-mono mt-0.5" style={{ color: "var(--text-500)" }}>
                {p.id} · estoque {p.quantidade} {p.unidade}
              </span>
            </button>
          ))}
        </div>
      )}

      {vinculadoId && (
        <button type="button" onClick={onProdutoNovo} className="stk-btn-outline stk-focus mt-3 px-3 py-2 rounded-lg text-xs flex items-center gap-1.5">
          <Plus size={13} /> Cadastrar como produto novo
        </button>
      )}
    </div>
  );
}
