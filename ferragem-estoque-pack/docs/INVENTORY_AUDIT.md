# Inventário e auditoria (Supabase)

## Migrações

- `migrations/007_create_inventory_audit_tables.sql` — cria `inventory_audit_settings`, `inventory_audit_session`, `inventory_audit_item`, `inventory_monthly_batch`, `inventory_monthly_batch_item`.
- `migrations/008_inventory_rls_restrictive.sql` — RLS por dono: `auth.uid()::text` igual a `user_id` (settings) ou `created_by` (sessões e lotes); itens filhos via `EXISTS` na tabela pai.

## Dependência no frontend (Next.js)

As server actions em `frontend/app/actions/inventoryAudit.ts` usam `getSupabaseForServer()` (`frontend/lib/supabaseService.ts`).

- Com `SUPABASE_SERVICE_ROLE_KEY` definida no servidor, o cliente Supabase **ignora RLS**. As actions filtram sempre pelo utilizador resolvido em sessão (`resolveActorUserId` → `user_id` / `created_by`).
- Sem service role, o cliente cai no anon; com a política 008, operações diretas nas tabelas `inventory_*` falham para `anon`. Em produção deve existir `SUPABASE_SERVICE_ROLE_KEY` apenas no backend.

## Filial (`branch_id`)

Colunas opcionais `branch_id` em settings, sessão diária e lotes mensais permitem meta, auditoria e lotes **por filial** (ou `NULL` para “todas” / consolidado). A UI de inventário liga ao seletor global de filial e passa o id às actions.

## Relação com `dados_estoque`

Não há FK de auditoria para `dados_estoque`. O vínculo é por `id_produto` e campos em snapshot nas linhas de auditoria.
