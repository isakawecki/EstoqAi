-- 002 - Bloqueia o acesso às tabelas por fora do backend.
-- O Supabase publica automaticamente as tabelas do schema "public" na sua API REST ("Data API"), acessível
-- com a chave pública (anon). Ligando o RLS (Row Level Security) SEM nenhuma política, essa API não enxerga
-- nenhuma linha. O backend continua com acesso total, porque conecta como dono das tabelas (o dono ignora o RLS).
-- Em um PostgreSQL comum (sem Supabase) isso não muda nada para o sistema.
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE tentativas_recuperacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE chaves_recuperacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE notas_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE itens_nota_fiscal ENABLE ROW LEVEL SECURITY;
ALTER TABLE contadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE saidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE itens_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE atividades ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
