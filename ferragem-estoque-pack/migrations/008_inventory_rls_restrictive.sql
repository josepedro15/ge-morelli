-- ============================================================
-- INVENTÁRIO: RLS restritiva (apenas dono da linha via auth.uid)
-- Acesso via server actions com SUPABASE_SERVICE_ROLE_KEY ignora RLS.
-- Cliente anon direto nas tabelas: sem políticas = negado.
-- ============================================================

DROP POLICY IF EXISTS inventory_audit_settings_rw ON public.inventory_audit_settings;
DROP POLICY IF EXISTS inventory_audit_session_rw ON public.inventory_audit_session;
DROP POLICY IF EXISTS inventory_audit_item_rw ON public.inventory_audit_item;
DROP POLICY IF EXISTS inventory_monthly_batch_rw ON public.inventory_monthly_batch;
DROP POLICY IF EXISTS inventory_monthly_batch_item_rw ON public.inventory_monthly_batch_item;

CREATE POLICY inventory_audit_settings_own
ON public.inventory_audit_settings
FOR ALL
TO authenticated
USING (auth.uid()::text = user_id)
WITH CHECK (auth.uid()::text = user_id);

CREATE POLICY inventory_audit_session_own
ON public.inventory_audit_session
FOR ALL
TO authenticated
USING (auth.uid()::text = created_by)
WITH CHECK (auth.uid()::text = created_by);

CREATE POLICY inventory_audit_item_own
ON public.inventory_audit_item
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.inventory_audit_session s
        WHERE s.id = inventory_audit_item.session_id
          AND s.created_by = auth.uid()::text
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.inventory_audit_session s
        WHERE s.id = inventory_audit_item.session_id
          AND s.created_by = auth.uid()::text
    )
);

CREATE POLICY inventory_monthly_batch_own
ON public.inventory_monthly_batch
FOR ALL
TO authenticated
USING (auth.uid()::text = created_by)
WITH CHECK (auth.uid()::text = created_by);

CREATE POLICY inventory_monthly_batch_item_own
ON public.inventory_monthly_batch_item
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.inventory_monthly_batch b
        WHERE b.id = inventory_monthly_batch_item.batch_id
          AND b.created_by = auth.uid()::text
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.inventory_monthly_batch b
        WHERE b.id = inventory_monthly_batch_item.batch_id
          AND b.created_by = auth.uid()::text
    )
);
