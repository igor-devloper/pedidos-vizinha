import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Bagel_Fat_One, Montserrat } from "next/font/google";
import { Toaster } from "sonner";

import { SiteFooter } from "@/components/vizinha/site-footer";
import { SiteHeader, SiteMain, ThemeChecker } from "@/components/vizinha/site-chrome";
import { ViewportSync } from "@/components/vizinha/viewport-sync";
import { getStoreSettings } from "@/lib/business-hours";
import { normalizeStoreSiteTheme } from "@/lib/site-theme";

import "./globals.css";

const montserrat = Montserrat({
  subsets: ["latin"],
  variable: "--font-montserrat",
  weight: ["400", "500", "600", "700", "800", "900"],
});

// Fonte grossa dos títulos do tema Black da Vizinha (carregada só quando o tema está ativo no CSS).
const blackDisplay = Bagel_Fat_One({
  subsets: ["latin"],
  variable: "--font-black-display",
  weight: "400",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Vizinha Salgateria",
  description: "Cardápio e informações da Vizinha Salgateria.",
};

export const viewport: Viewport = {
  themeColor: "#8a0f78",
  // Página até a borda (safe-area) e teclado que encolhe a tela no Android; o iOS é tratado pelo ViewportSync.
  // O zoom do usuário continua liberado (acessibilidade): os campos têm 16px, então o iOS não dá zoom sozinho.
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

async function getSiteSettings() {
  try {
    const settings = await getStoreSettings();
    return { operationSchedule: settings.operationSchedule, siteTheme: normalizeStoreSiteTheme(settings.siteTheme) };
  } catch {
    return { operationSchedule: {}, siteTheme: normalizeStoreSiteTheme(undefined) };
  }
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { operationSchedule, siteTheme } = await getSiteSettings();
  const isBlack = siteTheme === "BLACK";

  return (
    <html lang="pt-BR" data-theme={siteTheme}>
      <body
        className={`${montserrat.variable} ${blackDisplay.variable} vz-page-bg min-h-dvh font-sans text-ink antialiased`}
      >
        <ViewportSync />
        <a href="#conteudo" className="skip-link">
          Pular para o conteúdo
        </a>

        {isBlack ? <ThemeChecker /> : null}
        <SiteHeader />

        <SiteMain>{children}</SiteMain>

        <SiteFooter operationSchedule={operationSchedule} />
        {isBlack ? <ThemeChecker /> : null}

        <Toaster richColors position="top-center" duration={8000} closeButton />
        <Analytics />
      </body>
    </html>
  );
}
