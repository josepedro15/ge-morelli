"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, subDays, endOfMonth, startOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
    ClipboardList,
    Calendar,
    RefreshCw,
    Download,
    FileSpreadsheet,
    Loader2,
    CheckCircle2,
    Circle,
    Save,
    Layers,
    Target,
    AlertTriangle,
    Package,
    RotateCcw,
    BarChart3,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    clearMonthlyBatches,
    generateMonthlyBatches,
    getDailyAuditOperational,
    getDailyTarget,
    getMonthlyBatchItems,
    getMonthlyInventoryReport,
    listMonthlyBatches,
    saveAuditCount,
    saveMonthlyBatchCount,
    updateDailyTarget,
} from "@/app/actions/inventoryAudit";
import type {
    AuditSession,
    AuditSessionItem,
    DailyAuditResult,
    MonthlyBatch,
    MonthlyBatchItem,
    MonthlyInventoryReportSummary,
    MonthlyReportDetailRow,
} from "@/types/inventoryAudit";
import { INVENTORY_MILESTONES } from "./monthlyMilestones";
import { useBranch, useSelectedBranchId } from "@/contexts/BranchContext";
import { cn } from "@/lib/utils";
import {
    monthlyReportDetailToExportRows,
    monthlyReportSummaryToRows,
    toDailyExportRows,
    toMonthlyExportRows,
} from "@/lib/inventoryAuditExport";
import { formatCurrency } from "@/lib/formatters";

const STORAGE_PREFIX = "inventory_monthly_checks_v1";

type InventoryTab = "daily" | "batch-generation" | "monthly" | "monthly-report";

const REPORT_PAGE_SIZE = 150;

type RowDraft = { qty: string; notes: string };

const controlInputClass =
    "min-h-10 h-10 rounded-md border border-border/60 bg-background px-3 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30";

const tableInputClass =
    "h-9 w-full min-w-0 rounded-md border border-border/60 bg-background px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30";

function storageKeyForMonth(targetEnd: Date) {
    return `${STORAGE_PREFIX}_${format(targetEnd, "yyyy-MM")}`;
}

function loadChecks(key: string): Record<string, boolean> {
    if (typeof window === "undefined") return {};
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return {};
        return JSON.parse(raw) as Record<string, boolean>;
    } catch {
        return {};
    }
}

function saveChecks(key: string, checks: Record<string, boolean>) {
    localStorage.setItem(key, JSON.stringify(checks));
}

interface Props {
    initialAudit: DailyAuditResult;
    initialDateISO: string;
    initialSession: AuditSession | null;
    initialItems: AuditSessionItem[];
    initialTarget: number;
    initialAuthenticated?: boolean;
}

export function InventoryAssistantClient({
    initialAudit,
    initialDateISO,
    initialSession,
    initialItems,
    initialTarget,
    initialAuthenticated = true,
}: Props) {
    const branchId = useSelectedBranchId();
    const { isLoading: branchLoading, selectedBranch } = useBranch();

    const [audit, setAudit] = useState<DailyAuditResult>(initialAudit);
    const [dateISO, setDateISO] = useState(initialDateISO);
    const dateISORef = useRef(initialDateISO);
    dateISORef.current = dateISO;
    const [session, setSession] = useState<AuditSession | null>(initialSession);
    const [items, setItems] = useState<AuditSessionItem[]>(initialItems);
    const [targetCount, setTargetCount] = useState<number>(initialTarget);
    const [filterMode, setFilterMode] = useState<"all" | "divergent" | "pending" | "critical">("all");
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);
    const [savingItemId, setSavingItemId] = useState<number | null>(null);
    const [batchSize, setBatchSize] = useState(100);
    const [monthRef, setMonthRef] = useState(format(new Date(), "yyyy-MM"));
    const [batches, setBatches] = useState<MonthlyBatch[]>([]);
    const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);
    const [batchItems, setBatchItems] = useState<MonthlyBatchItem[]>([]);
    const [loadingMonthly, setLoadingMonthly] = useState(false);
    const [savingBatchItemId, setSavingBatchItemId] = useState<number | null>(null);
    const [mountedMonthly, setMountedMonthly] = useState(false);
    const [monthlyGenError, setMonthlyGenError] = useState<string | null>(null);
    const [loadingBatchItems, setLoadingBatchItems] = useState(false);
    const [monthlyGenerateOpen, setMonthlyGenerateOpen] = useState(false);
    const [acknowledgeMonthlyOverwrite, setAcknowledgeMonthlyOverwrite] = useState(false);
    const [clearMonthOpen, setClearMonthOpen] = useState(false);
    const [loadingClearMonth, setLoadingClearMonth] = useState(false);
    const [monthlyReportData, setMonthlyReportData] = useState<{
        summary: MonthlyInventoryReportSummary;
        details: MonthlyReportDetailRow[];
    } | null>(null);
    const [loadingMonthlyReport, setLoadingMonthlyReport] = useState(false);
    const [reportFilter, setReportFilter] = useState<"all" | "pending" | "divergent">("all");
    const [reportPage, setReportPage] = useState(1);
    const [inventoryTab, setInventoryTab] = useState<InventoryTab>("daily");
    const [authenticated, setAuthenticated] = useState(initialAuthenticated);
    const [dailyDrafts, setDailyDrafts] = useState<Record<number, RowDraft>>({});
    const [batchDrafts, setBatchDrafts] = useState<Record<number, RowDraft>>({});

    const [targetInventoryDate, setTargetInventoryDate] = useState(() => endOfMonth(new Date()));

    const monthStorageKey = useMemo(
        () => storageKeyForMonth(targetInventoryDate),
        [targetInventoryDate]
    );

    const [checks, setChecks] = useState<Record<string, boolean>>({});

    const milestonesWithDates = useMemo(() => {
        return INVENTORY_MILESTONES.map((m) => ({
            ...m,
            when: subDays(targetInventoryDate, m.offset),
        }));
    }, [targetInventoryDate]);

    const monthlyBatchesSkuTotal = useMemo(
        () => batches.reduce((acc, b) => acc + b.total_items, 0),
        [batches]
    );

    const monthRefRangeLabel = useMemo(() => {
        const d = new Date(`${monthRef}-01T12:00:00`);
        const start = startOfMonth(d);
        const end = endOfMonth(d);
        return `${format(start, "dd/MM/yyyy", { locale: ptBR })} — ${format(end, "dd/MM/yyyy", {
            locale: ptBR,
        })}`;
    }, [monthRef]);

    useEffect(() => {
        setChecks(loadChecks(monthStorageKey));
    }, [monthStorageKey]);

    useEffect(() => {
        const next: Record<number, RowDraft> = {};
        for (const row of items) {
            next[row.id_produto] = {
                qty:
                    row.counted_qty === null || row.counted_qty === undefined
                        ? ""
                        : String(row.counted_qty),
                notes: row.notes ?? "",
            };
        }
        setDailyDrafts(next);
    }, [items, dateISO, session?.id]);

    useEffect(() => {
        const next: Record<number, RowDraft> = {};
        for (const row of batchItems) {
            next[row.id] = {
                qty:
                    row.counted_qty === null || row.counted_qty === undefined
                        ? ""
                        : String(row.counted_qty),
                notes: row.notes ?? "",
            };
        }
        setBatchDrafts(next);
    }, [batchItems, selectedBatchId]);

    useEffect(() => {
        if (inventoryTab !== "monthly" && inventoryTab !== "batch-generation") return;
        const refreshEnd = () => setTargetInventoryDate(endOfMonth(new Date()));
        refreshEnd();
        const onVis = () => {
            if (document.visibilityState === "visible") refreshEnd();
        };
        document.addEventListener("visibilitychange", onVis);
        return () => document.removeEventListener("visibilitychange", onVis);
    }, [inventoryTab]);

    const patchDailyDraft = (id: number, patch: Partial<RowDraft>) => {
        setDailyDrafts((prev) => {
            const cur = prev[id] ?? { qty: "", notes: "" };
            return { ...prev, [id]: { ...cur, ...patch } };
        });
    };

    const patchBatchDraft = (id: number, patch: Partial<RowDraft>) => {
        setBatchDrafts((prev) => {
            const cur = prev[id] ?? { qty: "", notes: "" };
            return { ...prev, [id]: { ...cur, ...patch } };
        });
    };

    const toggleCheck = (id: string) => {
        setChecks((prev) => {
            const next = { ...prev, [id]: !prev[id] };
            saveChecks(monthStorageKey, next);
            return next;
        });
    };

    const refreshAudit = async (nextDate: string, nextTarget = targetCount) => {
        setLoading(true);
        try {
            const payload = await getDailyAuditOperational(nextDate, nextTarget, branchId ?? null);
            setAudit(payload.result);
            setSession(payload.session);
            setItems(payload.items);
            setDateISO(payload.result.dateISO);
            setAuthenticated(payload.authenticated);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (branchLoading) return;
        let cancelled = false;
        (async () => {
            const persisted = await getDailyTarget(undefined, branchId ?? null);
            if (cancelled) return;
            setTargetCount(persisted);
            setLoading(true);
            try {
                const payload = await getDailyAuditOperational(dateISORef.current, persisted, branchId ?? null);
                if (cancelled) return;
                setAudit(payload.result);
                setSession(payload.session);
                setItems(payload.items);
                setDateISO(payload.result.dateISO);
                setAuthenticated(payload.authenticated);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [branchId, branchLoading]);

    useEffect(() => {
        if (!mountedMonthly) return;
        let cancelled = false;
        (async () => {
            const list = await listMonthlyBatches(monthRef, undefined, branchId ?? null);
            if (cancelled) return;
            setBatches(list);
            setSelectedBatchId((prev) => {
                if (list.length === 0) return null;
                if (prev != null && list.some((b) => b.id === prev)) return prev;
                return list[0].id;
            });
        })();
        return () => {
            cancelled = true;
        };
    }, [monthRef, mountedMonthly, branchId]);

    useEffect(() => {
        if (!selectedBatchId) {
            setBatchItems([]);
            return;
        }
        let cancelled = false;
        setLoadingBatchItems(true);
        (async () => {
            const rows = await getMonthlyBatchItems(selectedBatchId);
            if (!cancelled) setBatchItems(rows);
        })()
            .catch(() => {
                if (!cancelled) setBatchItems([]);
            })
            .finally(() => {
                if (!cancelled) setLoadingBatchItems(false);
            });
        return () => {
            cancelled = true;
        };
    }, [selectedBatchId]);

    const saveTarget = async () => {
        if (!authenticated) return;
        const safe = Math.max(1, Math.floor(targetCount));
        await updateDailyTarget(safe, undefined, branchId ?? null);
        await refreshAudit(dateISO, safe);
    };

    const saveDailyFromDrafts = async (row: AuditSessionItem) => {
        if (!session || !authenticated) return;
        const d = dailyDrafts[row.id_produto] ?? { qty: "", notes: "" };
        let qtyStr = d.qty.trim();
        if (qtyStr === "") {
            qtyStr =
                row.counted_qty != null && row.counted_qty !== undefined
                    ? String(row.counted_qty)
                    : String(row.estoque_atual);
        }
        const n = Number(qtyStr);
        if (!Number.isFinite(n)) return;
        setSavingItemId(row.id);
        try {
            await saveAuditCount(session.id, row.id_produto, n, d.notes);
            await refreshAudit(dateISO);
        } finally {
            setSavingItemId(null);
        }
    };

    const saveMonthlyFromDrafts = async (row: MonthlyBatchItem) => {
        if (!authenticated) return;
        const d = batchDrafts[row.id] ?? { qty: "", notes: "" };
        let qtyStr = d.qty.trim();
        if (qtyStr === "") {
            qtyStr =
                row.counted_qty != null && row.counted_qty !== undefined
                    ? String(row.counted_qty)
                    : String(row.saldo_sistema);
        }
        const n = Number(qtyStr);
        if (!Number.isFinite(n)) return;
        setSavingBatchItemId(row.id);
        try {
            await saveMonthlyBatchCount(row.id, n, d.notes);
            if (selectedBatchId) {
                const rows = await getMonthlyBatchItems(selectedBatchId);
                setBatchItems(rows);
            }
        } finally {
            setSavingBatchItemId(null);
        }
    };

    const generateBatches = async () => {
        if (!authenticated) {
            setMonthlyGenError("Inicie sessão para gerar e gravar lotes.");
            return;
        }
        setLoadingMonthly(true);
        setMonthlyGenError(null);
        try {
            const { success, batches: created } = await generateMonthlyBatches(monthRef, batchSize, branchId ?? null);
            if (!success) {
                setMonthlyGenError(
                    "Não foi possível gerar os lotes. Confirme as migrações 007 e 008 no Supabase, SUPABASE_SERVICE_ROLE_KEY no servidor e tente de novo."
                );
                return;
            }
            const list = created.length > 0 ? created : await listMonthlyBatches(monthRef, undefined, branchId ?? null);
            setBatches(list);
            const firstId = list[0]?.id ?? null;
            setSelectedBatchId(firstId);
            if (firstId) {
                const rows = await getMonthlyBatchItems(firstId);
                setBatchItems(rows);
            } else {
                setBatchItems([]);
            }
            setMonthlyGenerateOpen(false);
        } finally {
            setLoadingMonthly(false);
        }
    };

    const handleMonthlyExportCsv = () => {
        setExporting("csv");
        try {
            const rows = toMonthlyExportRows(batchItems);
            const headers = Object.keys(rows[0] ?? {
                id_produto: "",
                produto_descricao: "",
                saldo_sistema: "",
                localizacao: "",
                motivo: "",
                classe_abc: "",
                contagem_1: "",
                contagem_2: "",
                conferencia: "",
                observacoes: "",
            });
            const lines = [
                headers.join(";"),
                ...rows.map((r) =>
                    headers
                        .map((k) => {
                            const value = String((r as any)[k] ?? "");
                            return `"${value.replace(/"/g, '""')}"`;
                        })
                        .join(";")
                ),
            ];
            const bom = "\uFEFF";
            const blob = new Blob([bom + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `inventario_mensal_${monthRef}_lote_${selectedBatchId ?? "all"}.csv`;
            link.click();
            URL.revokeObjectURL(link.href);
        } finally {
            setExporting(null);
        }
    };

    const handleMonthlyExportXlsx = async () => {
        setExporting("xlsx");
        try {
            const XLSX = await import("xlsx");
            const ws = XLSX.utils.json_to_sheet(toMonthlyExportRows(batchItems));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "LoteMensal");
            XLSX.writeFile(wb, `inventario_mensal_${monthRef}_lote_${selectedBatchId ?? "all"}.xlsx`);
        } finally {
            setExporting(null);
        }
    };

    const handleClearMonth = async () => {
        if (!authenticated) return;
        setLoadingClearMonth(true);
        try {
            const { success } = await clearMonthlyBatches(monthRef, undefined, branchId ?? null);
            if (!success) return;
            const list = await listMonthlyBatches(monthRef, undefined, branchId ?? null);
            setBatches(list);
            setSelectedBatchId(null);
            setBatchItems([]);
            setClearMonthOpen(false);
        } finally {
            setLoadingClearMonth(false);
        }
    };

    const loadMonthlyReport = useCallback(async () => {
        if (!authenticated) {
            setMonthlyReportData(null);
            return;
        }
        setLoadingMonthlyReport(true);
        try {
            const data = await getMonthlyInventoryReport(monthRef, undefined, branchId ?? null);
            setMonthlyReportData(data);
        } finally {
            setLoadingMonthlyReport(false);
        }
    }, [authenticated, monthRef, branchId]);

    useEffect(() => {
        if (inventoryTab !== "monthly-report") return;
        setReportPage(1);
        void loadMonthlyReport();
    }, [inventoryTab, monthRef, authenticated, loadMonthlyReport]);

    useEffect(() => {
        setReportPage(1);
    }, [reportFilter]);

    const filteredReportRows = useMemo(() => {
        if (!monthlyReportData) return [];
        const d = monthlyReportData.details;
        if (reportFilter === "pending") return d.filter((r) => r.contagem === "");
        if (reportFilter === "divergent") return d.filter((r) => r.conferencia === "DIVERGENTE");
        return d;
    }, [monthlyReportData, reportFilter]);

    const reportTotalPages = Math.max(1, Math.ceil(filteredReportRows.length / REPORT_PAGE_SIZE));

    const pagedReportRows = useMemo(() => {
        const start = (reportPage - 1) * REPORT_PAGE_SIZE;
        return filteredReportRows.slice(start, start + REPORT_PAGE_SIZE);
    }, [filteredReportRows, reportPage]);

    useEffect(() => {
        if (reportPage > reportTotalPages) setReportPage(reportTotalPages);
    }, [reportPage, reportTotalPages]);

    const handleMonthlyReportXlsx = async () => {
        if (!authenticated) return;
        setExporting("xlsx");
        try {
            let data = monthlyReportData;
            if (!data || data.summary.month_ref !== monthRef) {
                data = await getMonthlyInventoryReport(monthRef, undefined, branchId ?? null);
            }
            if (!data) return;
            const XLSX = await import("xlsx");
            const wb = XLSX.utils.book_new();
            const wsSummary = XLSX.utils.json_to_sheet(monthlyReportSummaryToRows(data.summary));
            XLSX.utils.book_append_sheet(wb, wsSummary, "Resumo");
            const detailRows = monthlyReportDetailToExportRows(data.details);
            const wsDetail =
                detailRows.length > 0
                    ? XLSX.utils.json_to_sheet(detailRows)
                    : XLSX.utils.aoa_to_sheet([
                          [
                              "lote",
                              "id_produto",
                              "produto_descricao",
                              "saldo_sistema",
                              "contagem",
                              "divergencia",
                              "conferencia",
                              "observacoes",
                          ],
                      ]);
            XLSX.utils.book_append_sheet(wb, wsDetail, "Detalhe");
            wsDetail["!cols"] = [
                { wch: 8 },
                { wch: 12 },
                { wch: 40 },
                { wch: 12 },
                { wch: 12 },
                { wch: 12 },
                { wch: 14 },
                { wch: 28 },
            ];
            XLSX.writeFile(wb, `relatorio_inventario_mensal_${monthRef}.xlsx`);
        } finally {
            setExporting(null);
        }
    };

    const filteredItems = useMemo(() => {
        if (filterMode === "divergent") return items.filter((i) => i.divergence_qty !== null && i.divergence_qty !== 0);
        if (filterMode === "pending") return items.filter((i) => i.counted_qty === null);
        if (filterMode === "critical") return items.filter((i) => (i.status_ruptura ?? "").includes("Ruptura") || (i.status_ruptura ?? "").includes("Crítico"));
        return items;
    }, [items, filterMode]);

    const handleExportCsv = () => {
        setExporting("csv");
        try {
            const rows = toDailyExportRows(items);
            const headers = [
                "id_produto",
                "produto_descricao",
                "saldo_sistema",
                "localizacao",
                "motivo",
                "classe_abc",
                "contagem_1",
                "contagem_2",
                "conferencia",
                "observacoes",
            ];
            const lines = [
                headers.join(";"),
                ...rows.map((r) =>
                    [
                        r.id_produto,
                        `"${String(r.produto_descricao).replace(/"/g, '""')}"`,
                        r.saldo_sistema,
                        r.localizacao,
                        r.motivo,
                        r.classe_abc,
                        r.contagem_1,
                        r.contagem_2,
                        r.conferencia,
                        r.observacoes,
                    ].join(";")
                ),
            ];
            const bom = "\uFEFF";
            const blob = new Blob([bom + lines.join("\n")], {
                type: "text/csv;charset=utf-8;",
            });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `auditoria_estoque_${audit.dateISO}.csv`;
            link.click();
            URL.revokeObjectURL(link.href);
        } finally {
            setExporting(null);
        }
    };

    const handleExportXlsx = async () => {
        setExporting("xlsx");
        try {
            const XLSX = await import("xlsx");
            const rows = toDailyExportRows(items);
            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Auditoria");
            ws["!cols"] = [
                { wch: 12 },
                { wch: 42 },
                { wch: 14 },
                { wch: 12 },
                { wch: 18 },
                { wch: 8 },
                { wch: 12 },
                { wch: 12 },
                { wch: 14 },
                { wch: 24 },
            ];
            XLSX.writeFile(wb, `auditoria_estoque_${audit.dateISO}.xlsx`);
        } finally {
            setExporting(null);
        }
    };

    return (
        <div className="min-h-screen relative overflow-hidden">
            <div className="absolute inset-0 -z-10 bg-background" />
            <div className="absolute top-0 right-0 w-[640px] h-[640px] bg-teal-600/10 rounded-full blur-[160px] pointer-events-none" />

            <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-8">
                <header className="space-y-2">
                    <div className="flex items-center gap-3">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-500/15 text-teal-500">
                            <ClipboardList className="h-6 w-6" />
                        </div>
                        <div>
                            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                                Auxílio a inventários
                            </h1>
                            <p className="text-muted-foreground text-sm sm:text-base">
                                Auditoria diária sugerida e preparação do inventário geral de fim de mês.
                            </p>
                            <p className="text-muted-foreground text-xs sm:text-sm">
                                Filial ativa:{" "}
                                {selectedBranch ? (
                                    <span className="text-foreground font-medium">{selectedBranch.name}</span>
                                ) : (
                                    <span className="text-foreground font-medium">Todas</span>
                                )}
                                . Altere no seletor da barra lateral.
                            </p>
                        </div>
                    </div>
                </header>

                {!authenticated && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
                        <span className="font-medium">Sessão necessária.</span> Para gravar meta, contagens e lotes no
                        servidor,{" "}
                        <Link href="/login" className="underline font-medium text-foreground hover:text-teal-600">
                            inicie sessão
                        </Link>
                        . Pode consultar a lista sugerida do dia e exportar sem login.
                    </div>
                )}

                <Tabs
                    value={inventoryTab}
                    className="w-full"
                    onValueChange={(v) => {
                        const t = v as InventoryTab;
                        setInventoryTab(t);
                        if (t === "monthly" || t === "batch-generation") setMountedMonthly(true);
                    }}
                >
                    <TabsList className="grid w-full grid-cols-2 gap-1 sm:grid-cols-4 lg:max-w-4xl">
                        <TabsTrigger value="daily">Auditoria do dia</TabsTrigger>
                        <TabsTrigger value="batch-generation">Geração de lotes</TabsTrigger>
                        <TabsTrigger value="monthly-report" className="gap-1.5">
                            <BarChart3 className="h-3.5 w-3.5 shrink-0 hidden sm:inline" />
                            Relatório mensal
                        </TabsTrigger>
                        <TabsTrigger value="monthly">Inventário mensal</TabsTrigger>
                    </TabsList>

                    <TabsContent value="daily" className="mt-6 space-y-6">
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                            <div className="min-w-0 space-y-1">
                                <label
                                    htmlFor="audit-date"
                                    className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                                >
                                    Data da auditoria
                                </label>
                                <div className="flex h-10 flex-wrap items-center gap-2">
                                    <Calendar className="h-4 w-4 shrink-0 text-muted-foreground" />
                                    <input
                                        id="audit-date"
                                        type="date"
                                        value={dateISO}
                                        onChange={(e) => void refreshAudit(e.target.value, targetCount)}
                                        className={cn(controlInputClass, "w-auto min-w-[11rem]")}
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="icon"
                                        className="h-10 w-10 shrink-0"
                                        onClick={() => void refreshAudit(dateISO, targetCount)}
                                        disabled={loading}
                                        aria-label="Atualizar sessão"
                                        title="Atualizar"
                                    >
                                        {loading ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <RefreshCw className="h-4 w-4" />
                                        )}
                                    </Button>
                                </div>
                            </div>
                            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end lg:justify-end">
                                <div className="flex h-10 flex-wrap items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-3">
                                    <span className="text-xs text-muted-foreground">Meta</span>
                                    <input
                                        type="number"
                                        min={1}
                                        value={targetCount}
                                        onChange={(e) => setTargetCount(Math.max(1, Number(e.target.value) || 1))}
                                        className={cn(controlInputClass, "w-20")}
                                    />
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="default"
                                        className="h-9 shrink-0"
                                        onClick={() => void saveTarget()}
                                        disabled={!authenticated}
                                    >
                                        <Save className="mr-1.5 h-4 w-4" />
                                        Salvar meta
                                    </Button>
                                </div>
                                <div
                                    className="hidden h-10 w-px shrink-0 self-center bg-border/60 lg:block"
                                    aria-hidden
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        className="h-10 gap-2"
                                        onClick={handleExportCsv}
                                        disabled={!!exporting || items.length === 0}
                                        aria-label="Exportar sessão em CSV"
                                    >
                                        {exporting === "csv" ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <Download className="h-4 w-4" />
                                        )}
                                        CSV
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        className="h-10 gap-2"
                                        onClick={() => void handleExportXlsx()}
                                        disabled={!!exporting || items.length === 0}
                                        aria-label="Exportar sessão em Excel"
                                    >
                                        {exporting === "xlsx" ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <FileSpreadsheet className="h-4 w-4" />
                                        )}
                                        Excel
                                    </Button>
                                </div>
                            </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <Package className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    Itens na sessão
                                </div>
                                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{items.length}</p>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                    {format(new Date(dateISO + "T12:00:00"), "dd/MM/yyyy", { locale: ptBR })}
                                </p>
                            </div>
                            <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    Ruptura/crítico nesta sessão
                                </div>
                                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                                    {audit.mandatoryCount}
                                </p>
                            </div>
                            <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    Rodízio ABC nesta sessão
                                </div>
                                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                                    {audit.rotationCount}
                                </p>
                            </div>
                            <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <Target className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    Sugestão de ritmo (dias úteis)
                                </div>
                                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                                    {audit.suggestedIdealCount}
                                </p>
                            </div>
                        </div>

                        {items.some((i) => i.id < 0) && (
                            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
                                A lista está visível, mas o Supabase não gravou os itens (migração, RLS ou
                                SUPABASE_SERVICE_ROLE_KEY ausente). Aplique{" "}
                                <code className="rounded bg-background/80 px-1 py-0.5 text-xs">
                                    007_create_inventory_audit_tables.sql
                                </code>{" "}
                                e{" "}
                                <code className="rounded bg-background/80 px-1 py-0.5 text-xs">
                                    008_inventory_rls_restrictive.sql
                                </code>{" "}
                                em <code className="text-xs">ferragem-estoque-pack/migrations/</code>.
                            </div>
                        )}

                        <div className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/30 p-1">
                            {[
                                ["all", "Todos"],
                                ["pending", "Sem contagem"],
                                ["divergent", "Com divergência"],
                                ["critical", "Ruptura/Crítico"],
                            ].map(([k, label]) => (
                                <Button
                                    key={k}
                                    type="button"
                                    variant={filterMode === k ? "secondary" : "ghost"}
                                    size="sm"
                                    className="rounded-md"
                                    onClick={() => setFilterMode(k as typeof filterMode)}
                                >
                                    {label}
                                </Button>
                            ))}
                        </div>

                        <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base">Itens da sessão</CardTitle>
                                <CardDescription>
                                    Lista limitada pela meta (prioridade global: ruptura/crítico primeiro, depois ABC).
                                    {filterMode === "all"
                                        ? ` ${items.length} itens nesta data.`
                                        : ` ${filteredItems.length} de ${items.length} itens (filtro ativo).`}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                            <div className="overflow-x-auto max-h-[min(70vh,560px)]">
                                <table className="w-full text-sm">
                                    <thead className="sticky top-0 z-10 border-b border-border/60 bg-muted/50 backdrop-blur">
                                        <tr className="text-left">
                                            <th className="p-3 font-medium">SKU</th>
                                            <th className="p-3 font-medium min-w-[200px]">Descrição</th>
                                            <th className="p-3 font-medium">Saldo sistema</th>
                                            <th className="p-3 font-medium">ABC</th>
                                            <th className="p-3 font-medium">Motivo</th>
                                            <th className="p-3 font-medium">Qtd contada</th>
                                            <th className="p-3 font-medium">Divergência</th>
                                            <th className="p-3 font-medium">Observações</th>
                                            <th className="p-3 font-medium">Ação</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {loading ? (
                                            <tr>
                                                <td
                                                    colSpan={9}
                                                    className="p-12 text-center text-muted-foreground"
                                                >
                                                    <Loader2 className="inline h-5 w-5 animate-spin mr-2 align-middle" />
                                                    Carregando…
                                                </td>
                                            </tr>
                                        ) : filteredItems.length === 0 ? (
                                            <tr>
                                                <td
                                                    colSpan={9}
                                                    className="p-12 text-center text-muted-foreground"
                                                >
                                                    Nenhum item nesta data.
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredItems.map((row) => (
                                                <tr
                                                    key={`${row.id_produto}-${dateISO}-${session?.id ?? "na"}`}
                                                    className="border-b border-border/60 hover:bg-accent/40"
                                                >
                                                    <td className="p-3 font-mono text-xs">{row.id_produto}</td>
                                                    <td className="p-3 max-w-md truncate" title={row.produto_descricao ?? ""}>
                                                        {row.produto_descricao ?? "—"}
                                                    </td>
                                                    <td className="p-3 tabular-nums">{row.estoque_atual}</td>
                                                    <td className="p-3">{row.classe_abc || "—"}</td>
                                                    <td className="p-3">
                                                        <span
                                                            className={cn(
                                                                "inline-flex rounded-md px-2 py-0.5 text-xs font-medium",
                                                                row.motivo.startsWith("Rodízio")
                                                                    ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                                                                    : "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                                                            )}
                                                        >
                                                            {row.motivo}
                                                        </span>
                                                    </td>
                                                    <td className="p-3">
                                                        <input
                                                            type="number"
                                                            value={dailyDrafts[row.id_produto]?.qty ?? ""}
                                                            onChange={(e) =>
                                                                patchDailyDraft(row.id_produto, { qty: e.target.value })
                                                            }
                                                            className={cn(tableInputClass, "max-w-[7rem]")}
                                                            onBlur={() => void saveDailyFromDrafts(row)}
                                                            disabled={!authenticated || !session}
                                                        />
                                                    </td>
                                                    <td className="p-3">
                                                        {row.divergence_qty === null ? (
                                                            <span className="text-muted-foreground">—</span>
                                                        ) : row.divergence_qty === 0 ? (
                                                            <span className="text-emerald-500">OK</span>
                                                        ) : (
                                                            <span className={row.divergence_qty > 0 ? "text-amber-500" : "text-red-500"}>
                                                                {row.divergence_qty > 0 ? "+" : ""}
                                                                {row.divergence_qty}
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="p-3">
                                                        <input
                                                            type="text"
                                                            value={dailyDrafts[row.id_produto]?.notes ?? ""}
                                                            onChange={(e) =>
                                                                patchDailyDraft(row.id_produto, {
                                                                    notes: e.target.value,
                                                                })
                                                            }
                                                            className={cn(tableInputClass, "max-w-[12rem]")}
                                                            onBlur={() => void saveDailyFromDrafts(row)}
                                                            disabled={!authenticated || !session}
                                                        />
                                                    </td>
                                                    <td className="p-3">
                                                        {savingItemId === row.id ? (
                                                            <Loader2 className="h-4 w-4 animate-spin" />
                                                        ) : (
                                                            <span className="text-xs text-muted-foreground">Auto save</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            </CardContent>
                        </Card>
                    </TabsContent>

                    <TabsContent value="batch-generation" className="mt-6 space-y-6">
                        <div className="rounded-lg border border-border/50 bg-muted/15 px-4 py-4 space-y-4">
                            <div>
                                <h2 className="text-sm font-semibold text-foreground">Período de referência</h2>
                                <p className="text-xs text-muted-foreground mt-1">
                                    Lotes, resumo, exportações e relatório referem-se ao mês escolhido.
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Intervalo: <span className="text-foreground font-medium">{monthRefRangeLabel}</span>
                                </p>
                            </div>
                            <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
                                <div className="space-y-1">
                                    <label
                                        htmlFor="month-ref"
                                        className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                                    >
                                        Mês (inventário mensal)
                                    </label>
                                    <input
                                        id="month-ref"
                                        type="month"
                                        value={monthRef}
                                        onChange={(e) => {
                                            setMonthRef(e.target.value);
                                            setMountedMonthly(true);
                                            setMonthlyGenError(null);
                                        }}
                                        className={cn(controlInputClass, "block w-full min-w-[11rem] sm:w-auto")}
                                    />
                                </div>
                                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                                    <Button
                                        type="button"
                                        variant="default"
                                        className="h-10 w-full gap-2 sm:w-auto"
                                        disabled={!authenticated}
                                        onClick={() => {
                                            setMonthlyGenError(null);
                                            setAcknowledgeMonthlyOverwrite(false);
                                            setMonthlyGenerateOpen(true);
                                        }}
                                    >
                                        <Layers className="h-4 w-4" />
                                        Gerar lotes…
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        className="h-10 w-full gap-2 sm:w-auto border-destructive/40 text-destructive hover:bg-destructive/10"
                                        disabled={!authenticated || batches.length === 0}
                                        onClick={() => setClearMonthOpen(true)}
                                    >
                                        <RotateCcw className="h-4 w-4" />
                                        Reiniciar período
                                    </Button>
                                </div>
                            </div>
                        </div>

                        <Dialog
                            open={clearMonthOpen}
                            onOpenChange={(open) => {
                                setClearMonthOpen(open);
                            }}
                        >
                            <DialogContent className="max-w-md">
                                <DialogHeader>
                                    <DialogTitle>Reiniciar período</DialogTitle>
                                    <DialogDescription>
                                        Isto remove <strong className="text-foreground">todos os lotes</strong> e{" "}
                                        <strong className="text-foreground">todas as contagens gravadas</strong> para{" "}
                                        {format(new Date(`${monthRef}-01T12:00:00`), "MMMM yyyy", { locale: ptBR })}.
                                        Não serão criados lotes novos; use &quot;Gerar lotes&quot; depois se precisar.
                                    </DialogDescription>
                                </DialogHeader>
                                <DialogFooter className="gap-2 sm:gap-0">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setClearMonthOpen(false)}
                                        disabled={loadingClearMonth}
                                    >
                                        Cancelar
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        onClick={() => void handleClearMonth()}
                                        disabled={loadingClearMonth}
                                        className="gap-2"
                                    >
                                        {loadingClearMonth ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <RotateCcw className="h-4 w-4" />
                                        )}
                                        Apagar lotes do mês
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>

                        <Dialog
                            open={monthlyGenerateOpen}
                            onOpenChange={(open) => {
                                setMonthlyGenerateOpen(open);
                                if (!open) {
                                    setMonthlyGenError(null);
                                    setAcknowledgeMonthlyOverwrite(false);
                                }
                            }}
                        >
                            <DialogContent className="max-w-md">
                                <DialogHeader>
                                    <DialogTitle>Gerar lotes do mês</DialogTitle>
                                    <DialogDescription>
                                        Lotes para{" "}
                                        <strong className="text-foreground">
                                            {format(new Date(`${monthRef}-01T12:00:00`), "MMMM yyyy", {
                                                locale: ptBR,
                                            })}
                                        </strong>
                                        . Gerar de novo substitui os lotes já criados para esse mês
                                        {batches.length > 0 ? " e apaga contagens já lançadas nesses lotes" : ""}.
                                    </DialogDescription>
                                </DialogHeader>
                                <div className="space-y-4 py-1">
                                    {batches.length > 0 && (
                                        <label className="flex cursor-pointer items-start gap-2 text-sm">
                                            <input
                                                type="checkbox"
                                                className="mt-1 rounded border-border"
                                                checked={acknowledgeMonthlyOverwrite}
                                                onChange={(e) => setAcknowledgeMonthlyOverwrite(e.target.checked)}
                                            />
                                            <span>
                                                Entendo que as contagens atuais dos lotes deste mês serão
                                                removidas.
                                            </span>
                                        </label>
                                    )}
                                    <div className="space-y-1">
                                        <label
                                            htmlFor="dialog-batch-size"
                                            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                                        >
                                            Itens por lote
                                        </label>
                                        <input
                                            id="dialog-batch-size"
                                            type="number"
                                            min={1}
                                            value={batchSize}
                                            onChange={(e) =>
                                                setBatchSize(Math.max(1, Number(e.target.value) || 1))
                                            }
                                            className={cn(controlInputClass, "w-full")}
                                        />
                                    </div>
                                    {monthlyGenError && (
                                        <div
                                            className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                                            role="alert"
                                        >
                                            {monthlyGenError}
                                        </div>
                                    )}
                                </div>
                                <DialogFooter className="gap-2 sm:gap-0">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setMonthlyGenerateOpen(false)}
                                        disabled={loadingMonthly}
                                    >
                                        Cancelar
                                    </Button>
                                    <Button
                                        type="button"
                                        onClick={() => void generateBatches()}
                                        disabled={
                                            loadingMonthly ||
                                            (batches.length > 0 && !acknowledgeMonthlyOverwrite)
                                        }
                                        className="gap-2"
                                    >
                                        {loadingMonthly ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <Layers className="h-4 w-4" />
                                        )}
                                        Gerar lotes
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>

                        <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base">Resumo do mês</CardTitle>
                                <CardDescription>
                                    Mês{" "}
                                    <strong className="text-foreground">
                                        {format(new Date(`${monthRef}-01T12:00:00`), "MMMM yyyy", {
                                            locale: ptBR,
                                        })}
                                    </strong>
                                    . Os lotes ficam no Supabase; abaixo você escolhe o lote, exporta e lança as
                                    contagens.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-5">
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Lotes</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                                            {batches.length}
                                        </p>
                                    </div>
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Itens (soma dos lotes)</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                                            {monthlyBatchesSkuTotal}
                                        </p>
                                    </div>
                                </div>
                                {batches.length === 0 && (
                                    <p className="text-sm text-muted-foreground">
                                        Ainda não há lotes para este mês. Use o botão Gerar lotes acima para criar a
                                        divisão por lotes.
                                    </p>
                                )}
                                <p className="text-sm text-muted-foreground pt-1">
                                    Resumo e contagens consolidadas do mês estão na aba{" "}
                                    <button
                                        type="button"
                                        className="font-medium text-teal-600 hover:underline dark:text-teal-400"
                                        onClick={() => setInventoryTab("monthly-report")}
                                    >
                                        Relatório mensal
                                    </button>
                                    .
                                </p>
                            </CardContent>
                        </Card>

                        <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base">Lotes e exportação</CardTitle>
                                <CardDescription>
                                    Escolha um lote para carregar os itens na tabela abaixo e exportar só esse lote.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                                    <p className="text-sm text-muted-foreground">
                                        Lotes neste mês:{" "}
                                        <strong className="font-semibold text-foreground">{batches.length}</strong>
                                        {selectedBatchId != null && (
                                            <span className="text-muted-foreground">
                                                {" "}
                                                · Lote ativo: #
                                                {batches.find((b) => b.id === selectedBatchId)?.batch_number ?? "—"}
                                            </span>
                                        )}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-9 gap-2"
                                            onClick={handleMonthlyExportCsv}
                                            disabled={
                                                batchItems.length === 0 || !!exporting || !selectedBatchId
                                            }
                                            aria-label="Exportar lote atual em CSV"
                                        >
                                            {exporting === "csv" ? (
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                            ) : (
                                                <Download className="h-4 w-4" />
                                            )}
                                            CSV lote
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-9 gap-2"
                                            onClick={() => void handleMonthlyExportXlsx()}
                                            disabled={
                                                batchItems.length === 0 || !!exporting || !selectedBatchId
                                            }
                                            aria-label="Exportar lote atual em Excel"
                                        >
                                            {exporting === "xlsx" ? (
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                            ) : (
                                                <FileSpreadsheet className="h-4 w-4" />
                                            )}
                                            Excel lote
                                        </Button>
                                    </div>
                                </div>

                                {batches.length > 0 ? (
                                    <div className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/30 p-1">
                                        {batches.map((b) => (
                                            <Button
                                                key={b.id}
                                                type="button"
                                                variant={selectedBatchId === b.id ? "secondary" : "ghost"}
                                                size="sm"
                                                className="rounded-md"
                                                onClick={() => setSelectedBatchId(b.id)}
                                            >
                                                Lote {b.batch_number} ({b.total_items})
                                            </Button>
                                        ))}
                                    </div>
                                ) : (
                                    <p className="text-sm text-muted-foreground">
                                        Nenhum lote para este mês. Use o botão Gerar lotes no topo desta aba.
                                    </p>
                                )}
                            </CardContent>
                        </Card>

                        <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base">Itens do lote</CardTitle>
                                <CardDescription>
                                    {loadingBatchItems && selectedBatchId
                                        ? "Carregando itens…"
                                        : batchItems.length === 0
                                          ? "Selecione um lote com itens para contagem."
                                          : `${batchItems.length} itens no lote atual`}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                            <div className="overflow-x-auto max-h-[420px]">
                                <table className="w-full text-sm">
                                    <thead className="sticky top-0 z-10 border-b border-border/60 bg-muted/50 backdrop-blur">
                                        <tr className="text-left">
                                            <th className="p-3 font-medium">SKU</th>
                                            <th className="p-3 font-medium">Descrição</th>
                                            <th className="p-3 font-medium">Saldo sistema</th>
                                            <th className="p-3 font-medium">Qtd contada</th>
                                            <th className="p-3 font-medium">Divergência</th>
                                            <th className="p-3 font-medium">Obs.</th>
                                            <th className="p-3 font-medium">Ação</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {loadingBatchItems && selectedBatchId ? (
                                            <tr>
                                                <td colSpan={7} className="p-10 text-center text-muted-foreground">
                                                    <Loader2 className="mr-2 inline h-5 w-5 animate-spin align-middle" />
                                                    Carregando itens do lote…
                                                </td>
                                            </tr>
                                        ) : batchItems.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                                                    <div className="mx-auto max-w-md">
                                                        <p>
                                                            {batches.length === 0
                                                                ? "Ainda não há lotes. Gere com o botão Gerar lotes no topo desta aba."
                                                                : !selectedBatchId
                                                                  ? "Escolha um lote em Lotes e exportação."
                                                                  : "Este lote não tem itens gravados (verifique migração e permissões)."}
                                                        </p>
                                                    </div>
                                                </td>
                                            </tr>
                                        ) : (
                                            batchItems.map((row) => (
                                                <tr
                                                    key={`${row.id}-${selectedBatchId ?? "x"}`}
                                                    className="border-b border-border/60 hover:bg-accent/40"
                                                >
                                                    <td className="p-3 font-mono text-xs">{row.id_produto}</td>
                                                    <td className="p-3">{row.produto_descricao_snapshot ?? "—"}</td>
                                                    <td className="p-3">{row.saldo_sistema}</td>
                                                    <td className="p-3">
                                                        <input
                                                            type="number"
                                                            value={batchDrafts[row.id]?.qty ?? ""}
                                                            onChange={(e) =>
                                                                patchBatchDraft(row.id, { qty: e.target.value })
                                                            }
                                                            className={cn(tableInputClass, "max-w-[7rem]")}
                                                            onBlur={() => void saveMonthlyFromDrafts(row)}
                                                            disabled={!authenticated}
                                                        />
                                                    </td>
                                                    <td className="p-3">
                                                        {row.divergence_qty === null ? "—" : row.divergence_qty}
                                                    </td>
                                                    <td className="p-3">
                                                        <input
                                                            type="text"
                                                            value={batchDrafts[row.id]?.notes ?? ""}
                                                            onChange={(e) =>
                                                                patchBatchDraft(row.id, { notes: e.target.value })
                                                            }
                                                            className={cn(tableInputClass, "max-w-[11rem]")}
                                                            onBlur={() => void saveMonthlyFromDrafts(row)}
                                                            disabled={!authenticated}
                                                        />
                                                    </td>
                                                    <td className="p-3">
                                                        {savingBatchItemId === row.id ? (
                                                            <Loader2 className="h-4 w-4 animate-spin" />
                                                        ) : (
                                                            <span className="text-xs text-muted-foreground">Auto save</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            </CardContent>
                        </Card>
                    </TabsContent>

                    <TabsContent value="monthly-report" className="mt-6 space-y-6">
                        <div className="rounded-lg border border-border/50 bg-muted/15 px-4 py-4 space-y-3">
                            <div>
                                <h2 className="text-sm font-semibold text-foreground">Relatório do inventário mensal</h2>
                                <p className="text-xs text-muted-foreground mt-1">
                                    Consolida todos os lotes do mês: contagens, divergências e exportação Excel. O período
                                    é o mesmo da Geração de lotes.
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Intervalo: <span className="text-foreground font-medium">{monthRefRangeLabel}</span>
                                </p>
                            </div>
                            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                                <div className="space-y-1">
                                    <label
                                        htmlFor="report-month-ref"
                                        className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                                    >
                                        Mês
                                    </label>
                                    <input
                                        id="report-month-ref"
                                        type="month"
                                        value={monthRef}
                                        onChange={(e) => {
                                            setMonthRef(e.target.value);
                                            setMountedMonthly(true);
                                        }}
                                        className={cn(controlInputClass, "block w-full min-w-[11rem] sm:w-auto")}
                                    />
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-9 gap-2"
                                        disabled={!authenticated || loadingMonthlyReport}
                                        onClick={() => void loadMonthlyReport()}
                                    >
                                        {loadingMonthlyReport ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <RefreshCw className="h-4 w-4" />
                                        )}
                                        Atualizar
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="default"
                                        size="sm"
                                        className="h-9 gap-2"
                                        disabled={!authenticated || !!exporting}
                                        onClick={() => void handleMonthlyReportXlsx()}
                                    >
                                        {exporting === "xlsx" ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <FileSpreadsheet className="h-4 w-4" />
                                        )}
                                        Exportar Excel
                                    </Button>
                                </div>
                            </div>
                        </div>

                        {!authenticated && (
                            <p className="text-sm text-muted-foreground">
                                Inicie sessão para carregar o relatório consolidado.
                            </p>
                        )}

                        {authenticated && loadingMonthlyReport && !monthlyReportData && (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground py-8 justify-center">
                                <Loader2 className="h-5 w-5 animate-spin" />
                                A carregar relatório…
                            </div>
                        )}

                        {authenticated && monthlyReportData && (
                            <>
                                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Total SKUs</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums">
                                            {monthlyReportData.summary.total_skus}
                                        </p>
                                    </div>
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Com contagem</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                                            {monthlyReportData.summary.counted_skus}
                                        </p>
                                    </div>
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Pendentes</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                                            {monthlyReportData.summary.pending_skus}
                                        </p>
                                    </div>
                                    <div className="rounded-lg border border-border/50 bg-muted/20 px-4 py-3">
                                        <p className="text-xs text-muted-foreground">Divergentes</p>
                                        <p className="mt-1 text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
                                            {monthlyReportData.summary.divergent_skus}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-4 text-sm text-muted-foreground px-1">
                                    <span>
                                        % contado:{" "}
                                        <strong className="text-foreground">{monthlyReportData.summary.pct_counted}%</strong>
                                    </span>
                                    <span>
                                        Soma |divergência|:{" "}
                                        <strong className="text-foreground">
                                            {monthlyReportData.summary.sum_abs_divergence}
                                        </strong>
                                    </span>
                                </div>

                                <div className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/30 p-1">
                                    {(
                                        [
                                            ["all", "Todos"],
                                            ["pending", "Sem contagem"],
                                            ["divergent", "Divergentes"],
                                        ] as const
                                    ).map(([k, label]) => (
                                        <Button
                                            key={k}
                                            type="button"
                                            variant={reportFilter === k ? "secondary" : "ghost"}
                                            size="sm"
                                            className="rounded-md"
                                            onClick={() => setReportFilter(k)}
                                        >
                                            {label}
                                        </Button>
                                    ))}
                                </div>

                                <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                                    <CardHeader className="pb-3">
                                        <CardTitle className="text-base">Detalhe por SKU</CardTitle>
                                        <CardDescription>
                                            {filteredReportRows.length} linha(s)
                                            {filteredReportRows.length !== monthlyReportData.details.length
                                                ? ` (filtrado de ${monthlyReportData.details.length})`
                                                : ""}
                                            . Página {reportPage} de {reportTotalPages}.
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent className="p-0">
                                        <div className="overflow-x-auto max-h-[min(65vh,560px)]">
                                            <table className="w-full text-sm">
                                                <thead className="sticky top-0 z-10 border-b border-border/60 bg-muted/50 backdrop-blur">
                                                    <tr className="text-left">
                                                        <th className="p-3 font-medium">Lote</th>
                                                        <th className="p-3 font-medium">SKU</th>
                                                        <th className="p-3 font-medium min-w-[180px]">Descrição</th>
                                                        <th className="p-3 font-medium">Saldo</th>
                                                        <th className="p-3 font-medium">Contagem</th>
                                                        <th className="p-3 font-medium">Divergência</th>
                                                        <th className="p-3 font-medium text-right">Valor sobrando</th>
                                                        <th className="p-3 font-medium text-right">Valor faltando</th>
                                                        <th className="p-3 font-medium">Conferência</th>
                                                        <th className="p-3 font-medium">Obs.</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {pagedReportRows.length === 0 ? (
                                                        <tr>
                                                            <td
                                                                colSpan={10}
                                                                className="p-10 text-center text-muted-foreground"
                                                            >
                                                                {monthlyReportData.details.length === 0
                                                                    ? "Sem lotes neste mês ou ainda sem itens."
                                                                    : "Nenhuma linha com este filtro."}
                                                            </td>
                                                        </tr>
                                                    ) : (
                                                        pagedReportRows.map((row, idx) => (
                                                            <tr
                                                                key={`${row.lote}-${row.id_produto}-${idx}`}
                                                                className="border-b border-border/60 hover:bg-accent/40"
                                                            >
                                                                <td className="p-3 tabular-nums">{row.lote}</td>
                                                                <td className="p-3 font-mono text-xs">{row.id_produto}</td>
                                                                <td className="p-3 max-w-xs truncate" title={row.produto_descricao}>
                                                                    {row.produto_descricao || "—"}
                                                                </td>
                                                                <td className="p-3 tabular-nums">{row.saldo_sistema}</td>
                                                                <td className="p-3 tabular-nums">{row.contagem || "—"}</td>
                                                                <td className="p-3 tabular-nums">{row.divergencia || "—"}</td>
                                                                <td className="p-3 text-right tabular-nums">
                                                                    {row.valor_sobrando !== null
                                                                        ? formatCurrency(row.valor_sobrando)
                                                                        : "—"}
                                                                </td>
                                                                <td className="p-3 text-right tabular-nums">
                                                                    {row.valor_faltando !== null
                                                                        ? formatCurrency(row.valor_faltando)
                                                                        : "—"}
                                                                </td>
                                                                <td className="p-3">
                                                                    {row.conferencia === "OK" ? (
                                                                        <span className="text-emerald-600 dark:text-emerald-400">
                                                                            OK
                                                                        </span>
                                                                    ) : row.conferencia === "DIVERGENTE" ? (
                                                                        <span className="text-amber-600 dark:text-amber-400">
                                                                            Divergente
                                                                        </span>
                                                                    ) : (
                                                                        "—"
                                                                    )}
                                                                </td>
                                                                <td className="p-3 max-w-[10rem] truncate" title={row.observacoes}>
                                                                    {row.observacoes || "—"}
                                                                </td>
                                                            </tr>
                                                        ))
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                        {reportTotalPages > 1 && (
                                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={reportPage <= 1}
                                                    onClick={() => setReportPage((p) => Math.max(1, p - 1))}
                                                >
                                                    Anterior
                                                </Button>
                                                <span className="text-xs text-muted-foreground tabular-nums">
                                                    {reportPage} / {reportTotalPages}
                                                </span>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={reportPage >= reportTotalPages}
                                                    onClick={() =>
                                                        setReportPage((p) => Math.min(reportTotalPages, p + 1))
                                                    }
                                                >
                                                    Seguinte
                                                </Button>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            </>
                        )}
                    </TabsContent>

                    <TabsContent value="monthly" className="mt-6 space-y-6">
                        <Card className="border-border/50 bg-card shadow-sm ring-1 ring-border/40">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-base">Preparação do inventário geral</CardTitle>
                                <CardDescription>
                                    Aqui ficam o calendário e o checklist do fechamento. Para gerar lotes, escolher lote,
                                    contar e exportar, use a aba Geração de lotes. Para ver contagens consolidadas do mês,
                                    use a aba Relatório mensal.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="pt-0 flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="gap-2"
                                    onClick={() => setInventoryTab("batch-generation")}
                                >
                                    <Layers className="h-4 w-4" />
                                    Ir para Geração de lotes
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="gap-2"
                                    onClick={() => setInventoryTab("monthly-report")}
                                >
                                    <BarChart3 className="h-4 w-4" />
                                    Relatório mensal
                                </Button>
                            </CardContent>
                        </Card>

                        <div className="rounded-xl border border-border bg-card/50 p-4">
                            <p className="text-sm text-muted-foreground">
                                Data alvo do inventário geral (fim do mês corrente):{" "}
                                <strong className="text-foreground">
                                    {format(targetInventoryDate, "EEEE, dd/MM/yyyy", { locale: ptBR })}
                                </strong>
                            </p>
                            <p className="text-xs text-muted-foreground mt-2">
                                Marcos D-20 a D-1 são calculados a partir dessa data. Os checklists são salvos neste
                                navegador.
                            </p>
                        </div>

                        <div className="relative space-y-6 pl-2 sm:pl-4">
                            <div className="absolute left-[11px] sm:left-[19px] top-2 bottom-2 w-px bg-border" />
                            {milestonesWithDates.map((m) => (
                                <div key={m.id} className="relative pl-8 sm:pl-10">
                                    <div className="absolute left-0 top-1.5 h-3 w-3 rounded-full border-2 border-teal-500 bg-background" />
                                    <div className="rounded-xl border border-border bg-card/60 p-4 space-y-3">
                                        <div>
                                            <div className="flex flex-wrap items-baseline gap-2">
                                                <h3 className="text-lg font-semibold">{m.title}</h3>
                                                <span className="text-sm text-muted-foreground">
                                                    {format(m.when, "dd/MM/yyyy", { locale: ptBR })}
                                                </span>
                                            </div>
                                            <p className="text-sm text-muted-foreground mt-1">{m.description}</p>
                                        </div>
                                        <ul className="space-y-2">
                                            {m.items.map((item) => {
                                                const done = !!checks[item.id];
                                                return (
                                                    <li key={item.id}>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleCheck(item.id)}
                                                            className={cn(
                                                                "flex items-start gap-3 w-full text-left rounded-lg p-2 -m-2 transition-colors",
                                                                "hover:bg-accent/60"
                                                            )}
                                                        >
                                                            {done ? (
                                                                <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500 mt-0.5" />
                                                            ) : (
                                                                <Circle className="h-5 w-5 shrink-0 text-muted-foreground mt-0.5" />
                                                            )}
                                                            <span
                                                                className={cn(
                                                                    "text-sm",
                                                                    done && "text-muted-foreground line-through"
                                                                )}
                                                            >
                                                                {item.label}
                                                            </span>
                                                        </button>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </TabsContent>
                </Tabs>
            </div>
        </div>
    );
}
