-- ============================================================
-- INVENTÁRIO: auditoria diária + lotes mensais
-- ============================================================

CREATE TABLE IF NOT EXISTS public.inventory_audit_settings (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    branch_id TEXT NULL,
    daily_target_count INTEGER NOT NULL DEFAULT 20 CHECK (daily_target_count > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_audit_settings_unique UNIQUE (user_id, branch_id)
);

CREATE TABLE IF NOT EXISTS public.inventory_audit_session (
    id BIGSERIAL PRIMARY KEY,
    audit_date DATE NOT NULL,
    branch_id TEXT NULL,
    target_count INTEGER NOT NULL CHECK (target_count > 0),
    suggested_count INTEGER NOT NULL DEFAULT 20 CHECK (suggested_count > 0),
    status TEXT NOT NULL DEFAULT 'open',
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_audit_session_status_check CHECK (status IN ('open', 'closed')),
    CONSTRAINT inventory_audit_session_unique UNIQUE (audit_date, created_by, branch_id)
);

CREATE TABLE IF NOT EXISTS public.inventory_audit_item (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES public.inventory_audit_session(id) ON DELETE CASCADE,
    id_produto BIGINT NOT NULL,
    produto_descricao_snapshot TEXT NULL,
    saldo_sistema NUMERIC(14, 2) NOT NULL DEFAULT 0,
    counted_qty NUMERIC(14, 2) NULL,
    divergence_qty NUMERIC(14, 2) NULL,
    divergence_abs NUMERIC(14, 2) NULL,
    motivo TEXT NOT NULL,
    abc_class TEXT NULL,
    status_ruptura_snapshot TEXT NULL,
    counted_by TEXT NULL,
    counted_at TIMESTAMPTZ NULL,
    notes TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_audit_item_unique UNIQUE (session_id, id_produto)
);

CREATE TABLE IF NOT EXISTS public.inventory_monthly_batch (
    id BIGSERIAL PRIMARY KEY,
    month_ref TEXT NOT NULL,
    branch_id TEXT NULL,
    batch_number INTEGER NOT NULL CHECK (batch_number > 0),
    batch_size INTEGER NOT NULL CHECK (batch_size > 0),
    total_items INTEGER NOT NULL CHECK (total_items >= 0),
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_monthly_batch_month_ref_check CHECK (month_ref ~ '^[0-9]{4}-[0-9]{2}$')
);

CREATE TABLE IF NOT EXISTS public.inventory_monthly_batch_item (
    id BIGSERIAL PRIMARY KEY,
    batch_id BIGINT NOT NULL REFERENCES public.inventory_monthly_batch(id) ON DELETE CASCADE,
    id_produto BIGINT NOT NULL,
    produto_descricao_snapshot TEXT NULL,
    saldo_sistema NUMERIC(14, 2) NOT NULL DEFAULT 0,
    counted_qty NUMERIC(14, 2) NULL,
    divergence_qty NUMERIC(14, 2) NULL,
    notes TEXT NULL,
    counted_by TEXT NULL,
    counted_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_monthly_batch_item_unique UNIQUE (batch_id, id_produto)
);

-- ============================================================
-- ÍNDICES
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_inventory_audit_settings_user_branch
ON public.inventory_audit_settings(user_id, branch_id);

CREATE INDEX IF NOT EXISTS idx_inventory_audit_session_audit_date
ON public.inventory_audit_session(audit_date);

CREATE INDEX IF NOT EXISTS idx_inventory_audit_session_created_by
ON public.inventory_audit_session(created_by);

CREATE INDEX IF NOT EXISTS idx_inventory_audit_item_session_id
ON public.inventory_audit_item(session_id);

CREATE INDEX IF NOT EXISTS idx_inventory_audit_item_produto
ON public.inventory_audit_item(id_produto);

CREATE INDEX IF NOT EXISTS idx_inventory_monthly_batch_month_ref
ON public.inventory_monthly_batch(month_ref);

CREATE INDEX IF NOT EXISTS idx_inventory_monthly_batch_created_by
ON public.inventory_monthly_batch(created_by);

CREATE INDEX IF NOT EXISTS idx_inventory_monthly_batch_item_batch_id
ON public.inventory_monthly_batch_item(batch_id);

CREATE INDEX IF NOT EXISTS idx_inventory_monthly_batch_item_produto
ON public.inventory_monthly_batch_item(id_produto);

-- ============================================================
-- TRIGGERS DE UPDATED_AT
-- ============================================================

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_proc
        WHERE proname = 'update_updated_at_column'
    ) THEN
        DROP TRIGGER IF EXISTS trigger_inventory_audit_settings_updated_at ON public.inventory_audit_settings;
        CREATE TRIGGER trigger_inventory_audit_settings_updated_at
            BEFORE UPDATE ON public.inventory_audit_settings
            FOR EACH ROW
            EXECUTE FUNCTION update_updated_at_column();

        DROP TRIGGER IF EXISTS trigger_inventory_audit_session_updated_at ON public.inventory_audit_session;
        CREATE TRIGGER trigger_inventory_audit_session_updated_at
            BEFORE UPDATE ON public.inventory_audit_session
            FOR EACH ROW
            EXECUTE FUNCTION update_updated_at_column();

        DROP TRIGGER IF EXISTS trigger_inventory_audit_item_updated_at ON public.inventory_audit_item;
        CREATE TRIGGER trigger_inventory_audit_item_updated_at
            BEFORE UPDATE ON public.inventory_audit_item
            FOR EACH ROW
            EXECUTE FUNCTION update_updated_at_column();

        DROP TRIGGER IF EXISTS trigger_inventory_monthly_batch_updated_at ON public.inventory_monthly_batch;
        CREATE TRIGGER trigger_inventory_monthly_batch_updated_at
            BEFORE UPDATE ON public.inventory_monthly_batch
            FOR EACH ROW
            EXECUTE FUNCTION update_updated_at_column();

        DROP TRIGGER IF EXISTS trigger_inventory_monthly_batch_item_updated_at ON public.inventory_monthly_batch_item;
        CREATE TRIGGER trigger_inventory_monthly_batch_item_updated_at
            BEFORE UPDATE ON public.inventory_monthly_batch_item
            FOR EACH ROW
            EXECUTE FUNCTION update_updated_at_column();
    END IF;
END $$;

-- ============================================================
-- RLS
-- ============================================================

ALTER TABLE public.inventory_audit_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_audit_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_audit_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_monthly_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_monthly_batch_item ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inventory_audit_settings_rw ON public.inventory_audit_settings;
CREATE POLICY inventory_audit_settings_rw
ON public.inventory_audit_settings
FOR ALL
TO authenticated, anon
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS inventory_audit_session_rw ON public.inventory_audit_session;
CREATE POLICY inventory_audit_session_rw
ON public.inventory_audit_session
FOR ALL
TO authenticated, anon
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS inventory_audit_item_rw ON public.inventory_audit_item;
CREATE POLICY inventory_audit_item_rw
ON public.inventory_audit_item
FOR ALL
TO authenticated, anon
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS inventory_monthly_batch_rw ON public.inventory_monthly_batch;
CREATE POLICY inventory_monthly_batch_rw
ON public.inventory_monthly_batch
FOR ALL
TO authenticated, anon
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS inventory_monthly_batch_item_rw ON public.inventory_monthly_batch_item;
CREATE POLICY inventory_monthly_batch_item_rw
ON public.inventory_monthly_batch_item
FOR ALL
TO authenticated, anon
USING (true)
WITH CHECK (true);
