import { cache } from "react";
import type { Metadata, Viewport } from "next";
import { getIntakeLinkInfo } from "@/modules/intake/link";
import { IntakeForm } from "@/modules/intake/intake-form";
import { hexToRgbTriplet, softAccentTriplet } from "@/modules/portal/settings";

// Página pública (sem login) enviada pelo cliente do portal aos clientes dele: o token do link é a única credencial.
// É "marca branca" — nada da Terceirizei aparece aqui (nem logo, nem título da aba, nem ícone). Nunca indexar.
export const dynamic = "force-dynamic";

const loadInfo = cache((token: string) => getIntakeLinkInfo(token));

function initialOf(name: string) {
  return (name.trim().charAt(0) || "?").toUpperCase();
}

// Ícone da aba: a inicial do cliente numa bolinha na cor dele (em vez do ícone da Terceirizei herdado do layout raiz).
function faviconFor(name: string, accentHex: string | null) {
  const fill = accentHex && /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : "#475569";
  const letter = initialOf(name).replace(/[<>&"']/g, "?");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${fill}"/><text x="32" y="44" font-family="Arial,sans-serif" font-size="36" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export async function generateMetadata({ params }: { params: { token: string } }): Promise<Metadata> {
  const info = await loadInfo(params.token);
  const robots = { index: false, follow: false };
  if (!info) return { title: "Link indisponível", description: "", robots, manifest: null, icons: { icon: [], apple: [] }, appleWebApp: { capable: false, title: "Formulário" } };
  return {
    title: `Formulário — ${info.clientName}`,
    description: `Formulário de atendimento de ${info.clientName}.`,
    robots,
    manifest: null,
    icons: { icon: faviconFor(info.clientName, info.accentColor), apple: [] },
    appleWebApp: { capable: false, title: info.clientName },
  };
}

export async function generateViewport({ params }: { params: { token: string } }): Promise<Viewport> {
  const info = await loadInfo(params.token);
  const hex = info?.accentColor && /^#[0-9a-fA-F]{6}$/.test(info.accentColor) ? info.accentColor : "#334155";
  return { themeColor: hex, viewportFit: "cover" };
}

export default async function PublicIntakePage({ params }: { params: { token: string } }) {
  const info = await loadInfo(params.token);

  const accent = info?.accentColor ? hexToRgbTriplet(info.accentColor) : null;
  const accentSoft = info?.accentColor ? softAccentTriplet(info.accentColor) : null;

  return (
    <div
      className="min-h-screen bg-bg"
      style={accent ? ({ "--color-accent": accent, ...(accentSoft ? { "--color-accent-soft": accentSoft } : {}) } as React.CSSProperties) : undefined}
    >
      {info && (
        <header className="bg-accent px-4 py-8">
          <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
            <div
              aria-hidden="true"
              className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/95 text-3xl font-bold text-accent shadow-lg"
            >
              {initialOf(info.clientName)}
            </div>
            <h1 className="mt-4 text-balance text-2xl font-bold text-white sm:text-3xl">{info.clientName}</h1>
            <p className="mt-1 text-sm text-white/80">Formulário de atendimento</p>
          </div>
        </header>
      )}

      <main className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
        {info ? (
          <>
            {info.welcomeMessage && <p className="mb-5 rounded-2xl border border-border/70 bg-surface p-4 text-sm text-muted shadow-sm">{info.welcomeMessage}</p>}
            <IntakeForm token={params.token} clientName={info.clientName} />
          </>
        ) : (
          <div className="rounded-2xl border border-border/70 bg-surface p-8 text-center shadow-sm">
            <h1 className="text-lg font-bold text-ink">Este link não está disponível</h1>
            <p className="mt-2 text-sm text-muted">Ele pode ter sido desativado ou trocado. Peça um novo link a quem enviou este formulário para você.</p>
          </div>
        )}
      </main>
    </div>
  );
}
