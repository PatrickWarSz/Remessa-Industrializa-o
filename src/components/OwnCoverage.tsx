import { CoverageDetails } from "@/components/CoverageDetails";
import { CoverageNextSteps } from "@/components/CoverageNextSteps";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { effectiveQty, int, type Company, type Period, type ProductGroup, type SalesTotal } from "@/lib/domain";
import { additionalOwnNeed, labelKey, ownCoverage, OWN_COVERAGE_START, SAFETY_RATIO, type OwnMonth } from "@/lib/ownCoverage";
import { RESALE_GROUPS, norm } from "@/lib/resale";
import { Button } from "@/components/ui/button";
import { InvoiceConfirmationPanel } from "@/components/InvoiceConfirmationPanel";
import { confirmationFor, type InvoiceSource } from "@/lib/invoiceStatus";
import { useInvoiceConfirmations } from "@/lib/useInvoiceConfirmations";

export function useOwnCoverageRows(period: Period, groups: ProductGroup[]) {
  const confirmations = useInvoiceConfirmations();
  const { data, error } = useQuery({
    queryKey: ["own_coverage"],
    queryFn: async () => {
      const [p, s, sh, it] = await Promise.all([
        supabase.from("periods").select("id,label,closed_at"),
        supabase.from("sales_totals").select("*"),
        supabase.from("shipments").select("id,period_id,company_id,title"),
        supabase.from("shipment_items").select("shipment_id,group_name,qty"),
      ]);
      for (const r of [p, s, sh, it]) if (r.error) throw r.error;
      return {
        periods: p.data as { id: string; label: string; closed_at: string | null }[],
        sales: s.data as SalesTotal[],
        shipments: sh.data as { id: string; period_id: string; company_id: string | null; title: string }[],
        items: it.data as { shipment_id: string; group_name: string; qty: number }[],
      };
    },
  });

  const resale = new Set([...RESALE_GROUPS.map(norm), ...groups.filter((g) => g.kind === "revenda").map((g) => norm(g.name))]);
  const isOwn = (g: string) => !resale.has(norm(g)) && !RESALE_GROUPS.some((r) => norm(g).includes(norm(r)));

  const calculate = (confirmedOnly: boolean) => {
    if (!data) return [];
    const months = new Map<string, OwnMonth>();
    for (const p of data.periods) months.set(p.id, { key: labelKey(p.label), sold: {}, shipped: {} });
    for (const s of data.sales) {
      const m = months.get(s.period_id);
      if (!m || !isOwn(s.group_name)) continue;
      const k = `${s.company_id}|${norm(s.group_name)}`;
      m.sold[k] = (m.sold[k] ?? 0) + effectiveQty(s);
    }
    const shipById = new Map(data.shipments.map((x) => [x.id, x]));
    for (const i of data.items) {
      const sh = shipById.get(i.shipment_id);
      const m = sh && months.get(sh.period_id);
      if (!m || !sh?.company_id || !isOwn(i.group_name)) continue;
      if (confirmedOnly && !confirmationFor(confirmations.data ?? [], "own", sh.id, sh.company_id)) continue;
      const k = `${sh.company_id}|${norm(i.group_name)}`;
      m.shipped[k] = (m.shipped[k] ?? 0) + (i.qty || 0);
    }
    return ownCoverage([...months.values()], labelKey(period.label));
  };
  const rows = calculate(false);
  const confirmedRows = calculate(true);
  const priorUnconfirmed = data?.shipments.filter((s) => {
    const p = data.periods.find((p) => p.id === s.period_id);
    return p && labelKey(p.label) >= OWN_COVERAGE_START && labelKey(p.label) < labelKey(period.label) && s.company_id && !confirmationFor(confirmations.data ?? [], "own", s.id, s.company_id) && data.items.some((i) => i.shipment_id === s.id && i.qty > 0 && isOwn(i.group_name));
  }).length ?? 0;

  return { data, rows, confirmedRows, confirmations: confirmations.data ?? [], ready: !!data && confirmations.isSuccess, error: error || confirmations.error, priorUnconfirmed };
}

export function OwnCoverage({
  period,
  companies,
  groups,
}: {
  period: Period;
  companies: Company[];
  groups: ProductGroup[];
}) {
  const coverage = useOwnCoverageRows(period, groups);
  const { data, confirmations } = coverage;
  const [view, setView] = useState("confirmed");
  const rows = view === "confirmed" ? coverage.confirmedRows : coverage.rows;

  const groupBy = (g: string) => groups.find((x) => norm(x.name) === g);
  const companyName = (id: string) => companies.find((c) => c.id === id)?.name ?? "—";
  const sorted = [...rows].sort(
    (a, b) => companyName(a.companyId).localeCompare(companyName(b.companyId)) || a.group.localeCompare(b.group),
  );
  const faltas = rows.filter((r) => r.after < 0);
  const totalSold = rows.reduce((s, r) => s + r.sold, 0);
  const totalShip = rows.reduce((s, r) => s + r.shipped, 0);

  if (coverage.error) return <p role="alert" className="text-sm text-destructive">Não foi possível carregar todas as notas e remessas. A cobertura não será calculada com dados incompletos.</p>;
  if (!data || !coverage.ready) return <p className="text-sm text-muted-foreground">Carregando remessas e confirmações…</p>;
  const sources: InvoiceSource[] = data.shipments.flatMap((s) => {
    const p = data.periods.find((p) => p.id === s.period_id);
    const qty = data.items.filter((i) => i.shipment_id === s.id).reduce((sum, i) => sum + i.qty, 0);
    if (!s.company_id || !p || labelKey(p.label) > labelKey(period.label) || labelKey(p.label) < OWN_COVERAGE_START || qty <= 0) return [];
    return [{ scope: "own", sourceId: s.id, companyId: s.company_id, companyName: companyName(s.company_id), label: s.title, qty, closed: !!p.closed_at }];
  });
  const pendingQty = sources.filter((s) => !confirmationFor(confirmations, "own", s.sourceId, s.companyId)).reduce((sum, s) => sum + s.qty, 0);

  const decisionCompanies = [...new Set([...coverage.rows, ...coverage.confirmedRows].map((r) => r.companyId))].map((id) => ({
    id, name: companyName(id),
    need: coverage.rows.filter((r) => r.companyId === id).reduce((sum, r) => sum + additionalOwnNeed(r), 0),
    shortage: coverage.confirmedRows.filter((r) => r.companyId === id).reduce((sum, r) => sum + Math.max(0, -r.after), 0),
    pending: sources.filter((s) => s.companyId === id && !confirmationFor(confirmations, "own", s.sourceId, id)).reduce((sum, s) => sum + s.qty, 0),
  }));
  return (
    <div className="space-y-4">
      <section>
        <h2 className="text-lg font-bold">O que fazer agora · {period.label}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Recomendação só para a falta nas vendas, descontando o saldo anterior e as remessas já preparadas. A reserva é apenas referência e não aumenta a remessa.</p>
        <CoverageNextSteps companies={decisionCompanies} includeReserve={false} />
        <p className="mt-2 text-xs text-muted-foreground">O programa não consulta a SEFAZ nem confirma emissão sozinho.</p>
      </section>
      {pendingQty > 0 && <InvoiceConfirmationPanel sources={sources} records={confirmations} />}
      <CoverageDetails>
      <section className="border-b border-border pb-4">
        <h2 className="text-lg font-bold">Industrialização · notas e preparação separadas</h2>
        <p className="mt-1 text-sm text-muted-foreground">Mês {period.label}: {period.closed_at ? "fechado" : "aberto"}. No fechamento, você declara que as notas de remessa e industrialização foram emitidas e a entrada concluída. Antes disso, as remessas sem confirmação são apenas previsão.</p>
        <div className="mt-4 flex flex-wrap gap-2"><Button variant={view === "confirmed" ? "secondary" : "outline"} onClick={() => setView("confirmed")}>Notas confirmadas</Button><Button variant={view === "planned" ? "secondary" : "outline"} onClick={() => setView("planned")}>Previsão com remessas preparadas</Button></div>
        <p className="mt-3 text-sm text-muted-foreground">{view === "confirmed" ? "Entram apenas remessas com emissão confirmada, incluindo o histórico que você declarou emitido." : "Inclui também remessas ainda sem nota confirmada. É previsão, não estoque fiscal confirmado."} {int(pendingQty)} peças em remessas aguardam confirmação.</p>
      </section>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card title="Vendas a cobrir" value={`${int(totalSold)} pç`} />
        <Card title={view === "confirmed" ? "Em notas confirmadas no mês" : "Preparado no mês"} value={`${int(totalShip)} pç`} />
        <Card
          title={view === "confirmed" ? "Cobertura confirmada no programa" : "Cobertura prevista"}
          value={faltas.length ? `${faltas.length} item(ns) a conferir` : "Vendas cobertas nesta conta"}
          danger={faltas.length > 0}
        />
      </div>
      {faltas.length > 0 && (
        <p className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm">
          Faltam peças: {faltas.map((f) => `${companyName(f.companyId)} ${groupBy(f.group)?.name ?? f.group} (${int(-f.after)})`).join(" · ")}.
          {view === "confirmed" ? "Essas vendas não têm cobertura suficiente nas notas confirmadas no programa; isso não prova ausência de nota fora dele." : "A preparação atual não cobre todas as vendas registradas."}
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Empresa · Grupo</TableHead>
            <TableHead className="text-right">Vendeu</TableHead>
            <TableHead className="text-right">{view === "confirmed" ? "Nota confirmada" : "Preparado"}</TableHead>
            <TableHead className="text-right">Saldo</TableHead>
            <TableHead>Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r) => {
            const falta = r.after < 0;
            const extra = Math.max(0, r.target - r.after);
            return (
              <TableRow key={`${r.companyId}|${r.group}`}>
                <TableCell>
                  {companyName(r.companyId)} · {groupBy(r.group)?.name ?? r.group}
                </TableCell>
                <TableCell className="num text-right">{int(r.sold)}</TableCell>
                <TableCell className="num text-right">{int(r.shipped)}</TableCell>
                <TableCell className={`num text-right font-semibold ${falta ? "text-destructive" : ""}`}>{int(r.after)}</TableCell>
                <TableCell>
                  {falta ? (
                    <Badge className="bg-destructive text-destructive-foreground">faltam {int(-r.after)}</Badge>
                  ) : (
                    <Badge variant="secondary">{view === "confirmed" ? "Coberto na conta confirmada" : "Coberto na previsão"}</Badge>
                  )}
                  {!falta && extra > 0 && (
                    <span className="ml-2 text-xs text-muted-foreground">reserva abaixo da referência em {int(extra)} peças; não gera remessa adicional</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Saldo = saldo anterior + {view === "confirmed" ? "notas confirmadas" : "remessas preparadas"} − vendido. Reserva informativa = {Math.round(SAFETY_RATIO * 100)}% da média de 3 meses; não acrescenta peças à remessa.
        É um controle de quantidades, não inventário físico nem validação da SEFAZ. Conta a partir de{" "}
        {String(OWN_COVERAGE_START).slice(4)}/{String(OWN_COVERAGE_START).slice(0, 4)}.
      </p>
      </CoverageDetails>
      {pendingQty === 0 && <CoverageDetails label="Ver notas já conferidas"><InvoiceConfirmationPanel sources={sources} records={confirmations} /></CoverageDetails>}
    </div>
  );
}

function Card({ title, value, danger }: { title: string; value: string; danger?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${danger ? "border-destructive" : ""}`}>
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="num text-xl font-bold">{value}</p>
    </div>
  );
}
