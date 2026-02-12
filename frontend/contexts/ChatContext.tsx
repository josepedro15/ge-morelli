"use client";

import { createContext, useContext, useState, useCallback, ReactNode } from "react";

export interface ActionPlanData {
    action: string;
    alertType: string;
    alertLabel: string;
    totalQuantity: number;
    totalValue: number;
    message: string;
    user_id?: string;
}

interface ChatContextType {
    isOpen: boolean;
    toggleChat: () => void;
    openChat: () => void;
    closeChat: () => void;
    sendProductMessage: (product: any) => void;
    sendActionPlanMessage: (data: ActionPlanData) => void;
    pendingActionPlan: ActionPlanData | null;
    consumePendingActionPlan: () => ActionPlanData | null;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export function ChatProvider({ children }: { children: ReactNode }) {
    const [isOpen, setIsOpen] = useState(false);
    const [pendingActionPlan, setPendingActionPlan] = useState<ActionPlanData | null>(null);

    const toggleChat = () => setIsOpen(prev => !prev);
    const openChat = () => setIsOpen(true);
    const closeChat = () => setIsOpen(false);

    const sendProductMessage = (product: any) => {
        setIsOpen(true);
        // Dispara evento para o ChatInterface processar
        if (typeof window !== "undefined") {
            const event = new CustomEvent("chat:send-product", { detail: product });
            window.dispatchEvent(event);
        }
    };

    const sendActionPlanMessage = useCallback((data: ActionPlanData) => {
        // Armazena o payload pendente e abre o chat
        setPendingActionPlan(data);
        setIsOpen(true);
    }, []);

    const consumePendingActionPlan = useCallback(() => {
        const data = pendingActionPlan;
        setPendingActionPlan(null);
        return data;
    }, [pendingActionPlan]);

    return (
        <ChatContext.Provider value={{
            isOpen, toggleChat, openChat, closeChat,
            sendProductMessage, sendActionPlanMessage,
            pendingActionPlan, consumePendingActionPlan
        }}>
            {children}
        </ChatContext.Provider>
    );
}

export function useChat() {
    const context = useContext(ChatContext);
    if (context === undefined) {
        throw new Error("useChat must be used within a ChatProvider");
    }
    return context;
}
