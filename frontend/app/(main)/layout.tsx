"use client";

import { Sidebar, MobileNav } from "@/components/layout/sidebar";
import { GlobalChatWidget } from "@/components/chat/GlobalChatWidget";
import { cn } from "@/lib/utils";

export default function MainLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <div className="flex min-h-[100dvh] bg-background text-foreground">
            {/* Sidebar Desktop (Fixed) */}
            <Sidebar />

            {/* Sidebar Mobile (Drawer + Header) */}
            <MobileNav />

            {/* md:pl-64 alinha ao Sidebar desktop w-64; md:pl-20 com sidebar_collapsed cobria mal a barra fixa. */}
            <main
                className={cn(
                    "flex-1 transition-all duration-300 pt-16 md:pt-0 overflow-hidden",
                    "md:pl-64"
                )}
            >
                {children}
            </main>
            <GlobalChatWidget />
        </div>
    );
}
