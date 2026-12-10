"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { IntakeForm } from "@/modules/intake/intake-form";
import { PORTAL_SERVICES, findPortalService } from "@/modules/intake/portal-services";

/** "Nova Demanda" do portal: o cliente escolhe o serviço e preenche o mesmo formulário do link público (abertura, alteração,
 * baixa, renovação de alvarás ou solicitação). O pedido vira tarefa na hora, em "Não Iniciadas". */
export function PortalNewRequest({ clientName }: { clientName: string }) {
  const [serviceName, setServiceName] = useState("");
  const service = findPortalService(serviceName);
  const groups = Array.from(new Set(PORTAL_SERVICES.map((s) => s.group)));

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border/70 bg-surface p-5 shadow-sm sm:p-6">
        <Label htmlFor="portalService">Serviço desejado</Label>
        <Select id="portalService" value={serviceName} onChange={(e) => setServiceName(e.target.value)} className="mt-1.5">
          <option value="">Escolha o serviço…</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {PORTAL_SERVICES.filter((s) => s.group === g).map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>

      {/* key: ao trocar de serviço o formulário recomeça do zero */}
      {service && <IntakeForm key={service.name} clientName={clientName} portal={{ serviceName: service.name, kind: service.kind }} />}
    </div>
  );
}
