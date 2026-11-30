"use client";

import { useEffect } from "react";

/** Botão "Criar" (menu lateral e barra do celular) → formulário de criação da tela de destino.
 * Se a pessoa já está na tela (ex.: no quadro e clica em "Nova tarefa"), não há navegação nova para abrir o
 * formulário pelo ?nova=1 — então o botão avisa por este evento e o formulário abre na hora. */
export type CreateKind = "tarefa" | "cliente" | "proposta";

export const OPEN_CREATE_EVENT = "terceirizei:criar";

/** Qual formulário um link do "Criar" abre, pela tela de destino. */
export function createKindFor(href: string): { kind: CreateKind; pathname: string } | null {
  const pathname = href.split("?")[0];
  if (pathname === "/processos") return { kind: "tarefa", pathname };
  if (pathname === "/clientes") return { kind: "cliente", pathname };
  if (pathname === "/propostas") return { kind: "proposta", pathname };
  return null;
}

/** Se já estamos na tela do link, abre o formulário por evento e devolve true (o link não precisa navegar). */
export function openCreateInPlace(href: string, currentPathname: string): boolean {
  const target = createKindFor(href);
  if (!target || target.pathname !== currentPathname) return false;
  window.dispatchEvent(new CustomEvent<CreateKind>(OPEN_CREATE_EVENT, { detail: target.kind }));
  return true;
}

/** Usado pelos formulários: abre quando o "Criar" pede este tipo, e também quando o ?nova=1/?novo=1 chega depois. */
export function useCreateIntent(kind: CreateKind, open: () => void, autoOpen = false) {
  useEffect(() => {
    const onCreate = (e: Event) => {
      if ((e as CustomEvent<CreateKind>).detail === kind) open();
    };
    window.addEventListener(OPEN_CREATE_EVENT, onCreate);
    return () => window.removeEventListener(OPEN_CREATE_EVENT, onCreate);
  }, [kind, open]);

  useEffect(() => {
    if (autoOpen) open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);
}
