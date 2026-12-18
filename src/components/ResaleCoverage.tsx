import { CoverageDetails } from "@/components/CoverageDetails";
import { CoverageNextSteps } from "@/components/CoverageNextSteps";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Package, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InvoiceConfirmationPanel } from "@/components/InvoiceConfirmationPanel";
import { int } from "@/lib/domain";
import { refKey, type CoverageRow } from "@/lib/resale";
import { decisionFor, summarizeCoverage } from "@/lib/resaleDecision";
import { confirmationFor, type InvoiceConfirmation, type InvoiceSource } from "@/lib/invoiceStatus";

export function ResaleCoverage({
  confirmedRows,
  projectedRows,
  cushion,
  pendingQty,
  awaitingInvoiceQty,
  sources,
  records,
  referenceLabel,
  historyLabels,
}: {
  confirmedRows: CoverageRow[];
  projectedRows: CoverageRow[];
  cushion: Map<string, Map<string, number>>;
  pendingQty: number;
  awaitingInvoiceQty: number;
  sources: InvoiceSource[];
  records: InvoiceConfirmation[];
  referenceLabel: string | null;
  historyLabels: string[];
}) {
  const [view, setView] = useState<"confirmed" | "projected">("confirmed");
  const [filter, setFilter] = useState("all");
  const [company, setCompany] = useState("all");
  const [search, setSearch] = useState("");
  const confirmed = view === "confirmed";
  const rows = confirmed ? confirmedRows : projectedRows;
  const reserveFor = (r: CoverageRow) => cushion.get(refKey(r.modelId, r.size))?.get(r.companyId) ?? 0;
  const totals = summarizeCoverage(rows, reserveFor);
  const companies = [...new Map(rows.map((r) => [r.companyId, r.companyName])).entries()];
  const visible = rows.filter((r) => {
    const d = decisionFor(r.sold, r.entered, reserveFor(r));
    return (company === "all" || company === r.companyId) &&
      `${r.modelName} ${r.size}`.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")) &&
      (filter === "all" || (filter === "shortage" && d.shortage > 0) ||
        (filter === "reserve" && d.shortage === 0 && d.reserveGap > 0) || (filter === "covered" && d.shortage === 0));
  });

  const decisionCompanies = [...new Map([...confirmedRows, ...projectedRows].map((r) => [r.companyId, r.companyName])).entries()].map(([id, name]) => ({
    id, name,
    need: summarizeCoverage(projectedRows.filter((r) => r.companyId === id), reserveFor).need,
    shortage: summarizeCoverage(confirmedRows.filter((r) => r.companyId === id), reserveFor).shortage,
    pending: sources.filter((s) => s.companyId === id && !confirmationFor(records, s.scope, s.sourceId, s.companyId)).reduce((sum, s) => sum + s.qty, 0),
  }));
  return <div className="space-y-6">
    <section>
      <h2 className="text-lg font-bold">O que fazer agora</h2>
      <p className="mt-1 text-sm text-muted-foreground">Recomendação só para a falta nas vendas, descontando os pedidos já preparados. A reserva é apenas referência e não aumenta o pedido.</p>
      <CoverageNextSteps companies={decisionCompanies} includeReserve={false} />
      <p className="mt-2 text-xs text-muted-foreground">O programa não consulta a SEFAZ nem confirma emissão sozinho.</p>
    </section>
    {awaitingInvoiceQty > 0 && <InvoiceConfirmationPanel sources={sources} records={records} />}
    <CoverageDetails>
    <section className="border-b border-border pb-6">
      <h2 className="text-lg font-bold">Revenda · notas e previsão separadas</h2>
      <p className="mt-1 text-sm text-muted-foreground">Vendas desde 08/2026 até {referenceLabel ?? "a última importação"}. Fechar o ciclo guarda o rateio; a cobertura confirmada só muda quando você confere a nota emitida.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant={confirmed ? "secondary" : "outline"} onClick={() => setView("confirmed")}>Notas confirmadas</Button>
        <Button variant={!confirmed ? "secondary" : "outline"} onClick={() => setView("projected")}>Previsão com ciclos fechados</Button>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{confirmed ? "Entram somente rateios com nota confirmada, incluindo o histórico que você declarou emitido." : "Inclui também ciclos fechados ainda sem nota confirmada. É previsão, não estoque fiscal confirmado."}</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Falta para vendas", qty: totals.shortage, Icon: AlertTriangle },
          { label: "Saldo positivo nos itens", qty: totals.stock, Icon: Package },
          { label: "Reserva não atingida (referência)", qty: totals.reserveGap, Icon: Shield },
          { label: "Falta nas vendas (pedido)", qty: totals.need, Icon: CheckCircle2 },
        ].map(({ label, qty, Icon }) => <div key={label} className="border-l-2 border-border pl-4">
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="size-4" />{label}</p>
          <p className={`num mt-2 text-2xl font-bold ${label === "Falta para vendas" && qty > 0 ? "text-destructive" : "text-foreground"}`}>{int(qty)} <span className="text-xs font-normal">peças</span></p>
        </div>)}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Sobras de outro tamanho, modelo ou empresa não cobrem uma falta. Reserva = 40% da média de {historyLabels.length} mês(es): {historyLabels.join(", ") || "sem histórico"}.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="border-l-2 border-border bg-secondary/40 p-3 text-sm"><strong>{int(pendingQty)} peças no balcão pendente</strong><p className="mt-1 text-muted-foreground">Ainda não foram distribuídas em um ciclo e não entram em nenhuma das duas coberturas.</p></div>
        <div className="border-l-2 border-accent bg-secondary/40 p-3 text-sm"><strong>{int(awaitingInvoiceQty)} peças aguardando confirmação da nota</strong><p className="mt-1 text-muted-foreground">Já foram rateadas em ciclos fechados. Entram só na previsão e são descontadas da próxima sugestão para evitar pedido duplicado.</p></div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Saldo calculado não é inventário físico nem validação na SEFAZ. A confirmação registra sua conferência da nota, sem consultar sistemas externos.</p>
    </section>
    <section>
      <h3 className="font-bold">Situação por empresa · {confirmed ? "confirmada" : "prevista"}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {companies.map(([id, name]) => {
          const total = summarizeCoverage(rows.filter((r) => r.companyId === id), reserveFor);
          return <div key={id} className="rounded border border-border p-4">
            <h4 className="font-bold">{name}</h4>
            <p className={`num mt-2 text-sm ${total.shortage ? "text-destructive" : "text-foreground"}`}>Falta nas vendas: {int(total.shortage)}</p>
            <p className="num mt-1 text-xs text-muted-foreground">Saldo positivo: {int(total.stock)} · reserva não atingida (referência): {int(total.reserveGap)}</p>
            <p className="num mt-2 text-sm font-semibold">Necessidade: {int(total.need)} peças</p>
          </div>;
        })}
      </div>
    </section>
    <section>
      <div className="mb-4 flex flex-wrap gap-3">
        <Input aria-label="Buscar modelo ou tamanho" placeholder="Buscar modelo ou tamanho" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full sm:w-64" />
        <Select value={company} onValueChange={setCompany}><SelectTrigger aria-label="Filtrar empresa" className="w-full sm:w-52"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas as empresas</SelectItem>{companies.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent></Select>
        <Select value={filter} onValueChange={setFilter}><SelectTrigger aria-label="Filtrar situação" className="w-full sm:w-52"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas as situações</SelectItem><SelectItem value="shortage">Falta para vendas</SelectItem><SelectItem value="reserve">Reserva abaixo da referência</SelectItem><SelectItem value="covered">Vendas cobertas</SelectItem></SelectContent></Select>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{visible.length} de {rows.length} linhas · Saldo = {confirmed ? "nota confirmada" : "rateio previsto"} − vendido · Necessidade = apenas falta nas vendas. Reserva não acrescenta peças ao pedido.</p>
      <Table><TableHeader><TableRow><TableHead>Modelo / tamanho</TableHead><TableHead>Empresa</TableHead><TableHead className="text-right">Vendeu</TableHead><TableHead className="text-right">{confirmed ? "Nota confirmada" : "Rateio previsto"}</TableHead><TableHead className="text-right">Saldo</TableHead><TableHead className="text-right">Reserva (referência)</TableHead><TableHead className="text-right">Necessidade</TableHead><TableHead>Situação</TableHead></TableRow></TableHeader>
        <TableBody>{visible.map((r) => {
          const d = decisionFor(r.sold, r.entered, reserveFor(r));
          return <TableRow key={`${r.modelId}|${r.size}|${r.companyId}`}><TableCell className="font-medium">{r.modelName} · {r.size || "Único"}</TableCell><TableCell>{r.companyName}</TableCell><TableCell className="num text-right">{int(r.sold)}</TableCell><TableCell className="num text-right">{int(r.entered)}</TableCell><TableCell className={`num text-right ${d.shortage ? "text-destructive" : ""}`}>{int(d.balance)}</TableCell><TableCell className="num text-right">{int(d.reserve)}</TableCell><TableCell className="num text-right font-bold">{int(d.need)}</TableCell><TableCell className={d.shortage ? "text-destructive" : "text-muted-foreground"}>{d.shortage ? `Falta ${int(d.shortage)} nas vendas` : d.reserveGap ? "Vendas cobertas · reserva informativa" : "Vendas cobertas"}</TableCell></TableRow>;
        })}{!visible.length && <TableRow><TableCell colSpan={8} className="py-8 text-center text-muted-foreground">Nenhum item nesta seleção.</TableCell></TableRow>}</TableBody>
      </Table>
    </section>
    </CoverageDetails>
    {awaitingInvoiceQty === 0 && <CoverageDetails label="Ver notas já conferidas"><InvoiceConfirmationPanel sources={sources} records={records} /></CoverageDetails>}
  </div>;
}
