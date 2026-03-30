import { InventoryAssistantClient } from "@/components/inventory/InventoryAssistantClient";
import { getDailyAuditOperational, getDailyTarget } from "@/app/actions/inventoryAudit";

export const dynamic = "force-dynamic";

export default async function InventoryPage() {
    const todayISO = new Date().toISOString().slice(0, 10);
    const initialTarget = await getDailyTarget();
    const payload = await getDailyAuditOperational(todayISO, initialTarget);

    return (
        <InventoryAssistantClient
            initialAudit={payload.result}
            initialDateISO={payload.result.dateISO}
            initialSession={payload.session}
            initialItems={payload.items}
            initialTarget={initialTarget}
            initialAuthenticated={payload.authenticated}
        />
    );
}
