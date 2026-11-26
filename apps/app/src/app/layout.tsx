import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PwaRegister } from "@/components/pwa-register";

export const metadata: Metadata = {
  title: "Terceirizei OS",
  description: "Plataforma de gestão de clientes, tarefas e financeiro da Terceirizei.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon-512.png", apple: "/icon-192.png" },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Terceirizei OS" },
};

// viewportFit "cover": instalado na tela inicial do iPhone, o app ocupa a tela toda; as barras de cima e de baixo
// usam env(safe-area-inset-*) para não ficar embaixo do relógio/Dynamic Island nem da barra de início.
export const viewport: Viewport = {
  themeColor: "#1B2558",
  viewportFit: "cover",
};

const THEME_INIT_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem("terceirizei-theme");
    var dark = stored === "dark";
    document.documentElement.classList.toggle("dark", dark);
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="font-sans">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
