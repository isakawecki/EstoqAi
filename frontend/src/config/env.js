// Configurações lidas do arquivo .env (veja .env.example)

// Endereço da API do backend
export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001/api";

// true = modo de teste (dados falsos, guardados só na memória do navegador: somem ao atualizar a página).
//   Desenvolvimento (npm run dev): modo de teste ligado, a não ser que VITE_USE_MOCK=false.
//   Build de produção (Vercel): SEMPRE a API real, a não ser que VITE_USE_MOCK=true seja pedido de propósito.
// Antes, a produção caía no modo de teste se a variável faltasse no momento do build: os cadastros pareciam
// funcionar, mas o Dashboard não mudava e tudo sumia ao recarregar.
const mockPedido = import.meta.env.VITE_USE_MOCK;
export const USE_MOCK = import.meta.env.PROD ? mockPedido === "true" : mockPedido !== "false";
