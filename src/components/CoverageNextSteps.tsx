import { AlertTriangle, CheckCircle2, FileCheck2, PackagePlus } from "lucide-react";
import { int } from "@/lib/domain";
import { coverageAction } from "@/lib/coverageAction";

export type CoverageNextStep = { id: string; name: string; need: number; pending: number; shortage: number };

export function CoverageNextSteps({ companies, includeReserve = true }: { companies: CoverageNextStep[]; includeReserve?: boolean }) {
  const purpose = includeReserve ? "vendas e reserva" : "vendas";
  return <div className="divide-y divide-border">
    {companies.map((c) => <div key={c.id} className="flex items-start gap-3 py-4">
      {coverageAction(c) === "confirm" ? <FileCheck2 className="mt-1 size-5 shrink-0 text-accent" /> : coverageAction(c) === "prepare" ? <PackagePlus className="mt-1 size-5 shrink-0 text-primary" /> : coverageAction(c) === "review" ? <AlertTriangle className="mt-1 size-5 shrink-0 text-destructive" /> : <CheckCircle2 className="mt-1 size-5 shrink-0 text-primary" />}
      <div className="min-w-0"><h3 className="font-bold">{c.name}</h3>
        <p className="mt-1 text-sm">{coverageAction(c) === "confirm" ? `Conferir a emissão de ${int(c.pending)} peças já preparadas.` : coverageAction(c) === "prepare" ? `Preparar mais ${int(c.need)} peças para cobrir ${purpose}.` : coverageAction(c) === "review" ? "Conferir as notas: há vendas sem cobertura confirmada." : "Nenhum pedido adicional necessário nesta conta."}</p>
        {c.pending > 0 && <p className="mt-1 text-sm text-muted-foreground">{c.need > 0 ? `Além do que já está preparado, faltam ${int(c.need)} peças para ${purpose}.` : "Não pedir novamente o que já está preparado."}</p>}
        {c.shortage > 0 && <p className="mt-1 text-xs text-destructive">{int(c.shortage)} peças vendidas ainda sem cobertura confirmada no programa.</p>}
      </div>
    </div>)}
    {!companies.length && <p className="py-4 text-sm text-muted-foreground">Ainda não há vendas ou entradas para analisar.</p>}
  </div>;
}