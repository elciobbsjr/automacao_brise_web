import type { Metadata } from "next";
import "./globals.css";

/**
 * Não depende de downloads de fontes do Google na inicialização local.
 */
export const metadata: Metadata = {
  title: "Brise - SEMEQ",
  description: "Sistema de monitoramento e controle de climatização da SEMEQ/TRE-MA",
  icons: {
    icon: [{ url: "/semeq.png", type: "image/png" }],
    shortcut: ["/semeq.png"],
    apple: [{ url: "/semeq.png", type: "image/png" }],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
