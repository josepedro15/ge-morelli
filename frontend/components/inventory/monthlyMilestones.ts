export interface MilestoneChecklistItem {
    id: string;
    label: string;
}

export interface InventoryMilestoneDef {
    id: string;
    offset: number;
    title: string;
    description: string;
    items: MilestoneChecklistItem[];
}

export const INVENTORY_MILESTONES: InventoryMilestoneDef[] = [
    {
        id: "d20",
        offset: 20,
        title: "D-20",
        description: "Planejamento inicial e definição de escopo do inventário geral.",
        items: [
            { id: "d20-a", label: "Data do inventário geral confirmada e comunicação à equipe" },
            { id: "d20-b", label: "Zonas e corredores definidos para a contagem" },
            { id: "d20-c", label: "Endereçamento revisado; SKUs problemáticos identificados" },
            { id: "d20-d", label: "Lista preliminar de itens sem movimento ou com divergência de cadastro" },
        ],
    },
    {
        id: "d15",
        offset: 15,
        title: "D-15",
        description: "Organização física e saneamento antes da contagem.",
        items: [
            { id: "d15-a", label: "Organização física: limpeza e consolidação de paletes/caixas" },
            { id: "d15-b", label: "Separação de obsoletos e itens fora do padrão" },
            { id: "d15-c", label: "Recebimentos e devoluções pendentes alinhados com o time" },
        ],
    },
    {
        id: "d5",
        offset: 5,
        title: "D-5",
        description: "Alinhamento final de pessoas, processo e amostra.",
        items: [
            { id: "d5-a", label: "Equipe e horários reservados; funções definidas" },
            { id: "d5-b", label: "Teste de exportação / amostra de contagem realizada" },
            { id: "d5-c", label: "Revisão de cadastros críticos (unidade, fator de conversão)" },
        ],
    },
    {
        id: "d1",
        offset: 1,
        title: "D-1",
        description: "Últimos ajustes antes do inventário.",
        items: [
            { id: "d1-a", label: "Congelamento parcial de ajustes; movimentos críticos fechados quando possível" },
            { id: "d1-b", label: "Folhas de contagem e export final prontos para impressão" },
            { id: "d1-c", label: "Briefing rápido com a equipe (dupla contagem e conferência)" },
        ],
    },
];
