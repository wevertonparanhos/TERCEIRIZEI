import type { Metadata } from "next";
import { getIntakeLinkInfo } from "@/modules/intake/link";
import { IntakeForm } from "@/modules/intake/intake-form";
import { hexToRgbTriplet, softAccentTriplet } from "@/modules/portal/settings";

// Página pública (sem login): o token do link é a única credencial. Nunca indexar.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Formulário de atendimento", robots: { index: false, follow: false } };

export default async function PublicIntakePage({ params }: { params: { token: string } }) {
  const info = await getIntakeLinkInfo(params.token);

  const accent = info?.accentColor ? hexToRgbTriplet(info.accentColor) : null;
  const accentSoft = info?.accentColor ? softAccentTriplet(info.accentColor) : null;

  return (
    <div
      className="min-h-screen bg-bg"
      style={accent ? ({ "--color-accent": accent, ...(accentSoft ? { "--color-accent-soft": accentSoft } : {}) } as React.CSSProperties) : undefined}
    >
      <header className="bg-gradient-to-br from-brand-navy via-brand-blue to-brand-navy px-4 py-8">
        <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
          <div className="flex h-14 items-center justify-center rounded-2xl bg-white px-5 shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-terceirizei.png" alt="Terceirizei — Consultoria e Gestão Empresarial" className="h-9 w-auto" />
          </div>
          {info && (
            <>
              <h1 className="mt-5 text-2xl font-bold text-white">Formulário de atendimento</h1>
              <p className="mt-1 text-sm text-[#C9D3F5]">Atendimento por {info.clientName}</p>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
        {info ? (
          <>
            {info.welcomeMessage && <p className="mb-5 rounded-2xl border border-border/70 bg-surface p-4 text-sm text-muted shadow-sm">{info.welcomeMessage}</p>}
            <IntakeForm token={params.token} />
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
