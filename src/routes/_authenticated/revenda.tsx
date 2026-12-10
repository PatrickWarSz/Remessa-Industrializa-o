import { CoverageDetails } from "@/components/CoverageDetails";
import { ResaleCoverage } from "@/components/ResaleCoverage";
import { allocateCoverage, decisionFor } from "@/lib/resaleDecision";
import { confirmationFor, type InvoiceConfirmation, type InvoiceSource } from "@/lib/invoiceStatus";
import { useInvoiceConfirmations } from "@/lib/useInvoiceConfirmations";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { SAFETY_RATIO } from "@/lib/ownCoverage";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Plus, RotateCcw, Trash2, Wand2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { int, shiftLabel, type Company, type Period } from "@/lib/domain";
import {
  ALL_SIZES,
  allocateNote,
  fetchAllocations,
  fetchCodeMap,
  fetchCycles,
  fetchModels,
  fetchNoteItems,
  fetchNotes,
  fetchResaleSales,
  confirmedResaleAllocations,
  guessModel,
  guessSize,
  norm,
  monthOf,
  refKey,
  resaleCoverage,
  resaleReference,
  resaleCushion,
  type CounterNote,
  type CounterNoteItem,
  type CoverageRow,
  type ResaleAllocation,
  type ResaleModel,
} from "@/lib/resale";
import { friendlyError } from "@/lib/dbError";


export const Route = createFileRoute("/_authenticated/revenda")({
  head: () => ({
    meta: [
      { title: "Revenda — Central de Remessa" },
      {
        name: "description",
        content:
          "Lance as notas de balcão, distribua as peças entre as empresas usando as vendas como referência e gere a mensagem para o fornecedor.",
      },
      { property: "og:title", content: "Revenda — notas de balcão e rateio" },
      {
        property: "og:description",
        content: "Notas de balcão, rateio por modelo e tamanho e mensagem pronta para o fornecedor.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <AppShell>
      <Revenda />
    </AppShell>
  ),
});

const labelValue = (label: string) => {
  const [m, y] = label.split("/").map((n) => Number(n));
  return (y || 0) * 100 + (m || 0);
};

function Revenda() {
  const qc = useQueryClient();

  const { data: companies = [] } = useQuery({
    queryKey: ["companies"],
    queryFn: async () => {
      const { data, error } = await supabase.from("companies").select("*").order("sort_order");
      if (error) throw error;
      return data as Company[];
    },
  });
  const { data: periods = [] } = useQuery({
    queryKey: ["periods"],
    queryFn: async () => {
      const { data, error } = await supabase.from("periods").select("*");
      if (error) throw error;
      return data as Period[];
    },
  });
  const { data: models = [] } = useQuery({ queryKey: ["resale_models"], queryFn: fetchModels });
  const { data: ownGroups = [] } = useQuery({
    queryKey: ["product_groups"],
    queryFn: async () => {
      const { data, error } = await supabase.from("product_groups").select("*").order("sort_order");
      if (error) throw error;
      return (data ?? []).filter((g) => g.kind === "propria").map((g) => g.name as string);
    },
  });
  const { data: codeMap = [] } = useQuery({ queryKey: ["resale_code_map"], queryFn: fetchCodeMap });
  const { data: sales = [] } = useQuery({ queryKey: ["resale_sales"], queryFn: fetchResaleSales });
  const { data: notes = [] } = useQuery({ queryKey: ["counter_notes"], queryFn: fetchNotes });
  const { data: noteItems = [] } = useQuery({ queryKey: ["counter_note_items"], queryFn: fetchNoteItems });
  const { data: cycles = [] } = useQuery({ queryKey: ["resale_cycles"], queryFn: fetchCycles });
  const { data: allocations = [] } = useQuery({
    queryKey: ["resale_allocations"],
    queryFn: fetchAllocations,
  });
  const confirmations = useInvoiceConfirmations();
  const invoiceRecords = confirmations.data ?? [];

  const refresh = (keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  /**
   * Todas as empresas ficam disponíveis para escolha; as que já venderam revenda
   * (ou já receberam rateio) aparecem primeiro, as demais entram como "sem histórico".
   */
  const resaleCompanies = useMemo(() => {
    const ids = new Set(sales.map((s) => s.company_id));
    for (const a of allocations) if (a.company_id) ids.add(a.company_id);
    return [...companies].sort(
      (a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)),
    );
  }, [companies, sales, allocations]);


  /** Período de referência: mês fechado mais recente com planilha importada. */
  const referencePeriod = useMemo(() => {
    const withSales = periods.filter((p) => sales.some((s) => s.period_id === p.id));
    const period = withSales.sort((a, b) => labelValue(b.label) - labelValue(a.label))[0] ?? null;
    if (!period) return null;
    // As vendas do período foram importadas do mês anterior (mês fechado).
    const label = period.reference_label || shiftLabel(period.label, -1);
    return { ...period, label };
  }, [periods, sales]);

  const reference = useMemo(
    () => resaleReference(sales, codeMap, referencePeriod?.id ?? null, models),
    [sales, codeMap, referencePeriod, models],
  );

  /** Colchão: 40% da média de vendas dos últimos 3 meses importados. */
  const cushion = useMemo(() => {
    const withSales = periods
      .filter((p) => sales.some((s) => s.period_id === p.id))
      .sort((a, b) => labelValue(b.label) - labelValue(a.label));
    return resaleCushion(
      withSales.slice(0, 3).map((p) => resaleReference(sales, codeMap, p.id, models)),
      SAFETY_RATIO,
    );
  }, [periods, sales, codeMap, models]);

  /** Confirmado e previsto usam as mesmas vendas; só muda quais rateios entram na conta. */
  const COVERAGE_START = 202608;
  const coverages = useMemo(() => {
    const periodIds = periods
      .filter((p) => sales.some((s) => s.period_id === p.id))
      .filter((p) => {
        const [m, y] = String(p.reference_label || p.label).split("/");
        return Number(y) * 100 + Number(m) >= COVERAGE_START;
      })
      .map((p) => p.id);
    const input = { sales, codeMap, models, cycles, periodId: null, periodIds, monthLabel: null, companies };
    const confirmedAllocations = confirmedResaleAllocations(allocations, invoiceRecords);
    return {
      planned: resaleCoverage({ ...input, allocations }),
      confirmed: resaleCoverage({ ...input, allocations: confirmedAllocations }),
    };
  }, [sales, codeMap, models, allocations, cycles, periods, companies, invoiceRecords]);

  /** Um registro por ciclo e empresa para conferir a emissão depois do fechamento. */
  const invoiceSources = useMemo<InvoiceSource[]>(() => cycles.flatMap((cycle) => {
    const byCompany = new Map<string, number>();
    for (const a of allocations.filter((x) => x.cycle_id === cycle.id && x.qty > 0)) {
      const companyId = a.company_id ?? companies.find((c) => norm(c.name) === norm(a.company_name))?.id;
      if (companyId) byCompany.set(companyId, (byCompany.get(companyId) ?? 0) + a.qty);
    }
    return [...byCompany].map(([companyId, qty]) => ({
      scope: "resale",
      sourceId: cycle.id,
      companyId,
      companyName: companies.find((c) => c.id === companyId)?.name ?? "—",
      label: cycle.label,
      qty,
      closed: true,
    }));
  }), [cycles, allocations, companies]);
  const awaitingInvoiceQty = invoiceSources
    .filter((s) => !confirmationFor(invoiceRecords, "resale", s.sourceId, s.companyId))
    .reduce((sum, s) => sum + s.qty, 0);

  const coverage = coverages.planned;




  const pendingNotes = notes.filter((n) => n.status === "pendente");
  const pendingItems = noteItems.filter((i) => pendingNotes.some((n) => n.id === i.note_id));
  const unmapped = codeMap.filter((c) => !c.model_id && !c.is_own);
  const historyLabels = [...periods].filter((p) => sales.some((s) => s.period_id === p.id))
    .sort((a, b) => labelValue(b.label) - labelValue(a.label)).slice(0, 3)
    .map((p) => p.reference_label || shiftLabel(p.label, -1));
  const unknownSales = sales.filter((s) => {
    const m = codeMap.find((c) => c.company_id === s.company_id && c.code === s.code);
    return !m || (!m.is_own && !m.model_id);
  }).reduce((sum, s) => sum + s.qty, 0);
  const unknownPending = pendingItems.filter((i) => !i.model_id || !models.some((m) => m.id === i.model_id)).length;
  const keys = ["companies", "periods", "resale_models", "resale_code_map", "resale_sales", "counter_notes", "counter_note_items", "resale_cycles", "resale_allocations", "invoice_confirmations"];
  const queryError = keys.some((k) => qc.getQueryState([k])?.status === "error");
  const queriesReady = keys.every((k) => qc.getQueryState([k])?.status === "success");
  if (queryError || !queriesReady) return <section className="p-6">
    <h1 className="text-xl font-bold">Revenda</h1>
    <p className="mt-3 text-muted-foreground">{queryError ? "Não foi possível carregar todos os dados. Nenhuma sugestão será calculada com dados incompletos." : "Carregando vendas, notas e histórico…"}</p>
    {queryError && <Button className="mt-4" onClick={() => refresh(keys)}>Tentar novamente</Button>}
  </section>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Revenda</h1>
          <p className="text-sm text-muted-foreground">
            Notas de balcão, rateio entre as empresas e mensagem para o fornecedor.
          </p>
        </div>
        <p className="num text-sm text-muted-foreground">
          Referência de rateio:{" "}
          <strong className="text-foreground">
            {referencePeriod ? `vendas de ${referencePeriod.label}` : "sem planilha importada"}
          </strong>
        </p>
      </div>

      {(unknownSales > 0 || unknownPending > 0) && <div role="alert" className="border-l-2 border-destructive bg-secondary/40 p-4 text-sm">
        <strong>Conferência incompleta</strong> · {int(unknownSales)} peças vendidas sem modelo confirmado e {unknownPending} itens do balcão sem modelo válido.
        <p className="mt-1">Confirme os códigos e os itens antes de fechar. A cobertura abaixo não inclui vendas sem identificação.</p>
      </div>}
      <Tabs defaultValue="rateio">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="notas">Notas de balcão ({pendingNotes.length})</TabsTrigger>
          <TabsTrigger value="rateio">Pedido recomendado</TabsTrigger>
          <TabsTrigger value="cobertura">Cobertura fiscal</TabsTrigger>
          <TabsTrigger value="codigos">
            Códigos a confirmar{unmapped.length ? ` (${unmapped.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="modelos">Modelos</TabsTrigger>
          <TabsTrigger value="historico">Histórico ({cycles.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="notas" className="pt-4">
          <Notes
            models={models}
            notes={notes}
            items={noteItems}
            onChange={() => refresh(["counter_notes", "counter_note_items"])}
          />
        </TabsContent>

        <TabsContent value="rateio" className="pt-4">
          <Rateio
            models={models}
            companies={resaleCompanies}
            pendingItems={pendingItems}
            pendingNoteIds={pendingNotes.map((n) => n.id)}
            coverageRows={coverage.rows}
            blocked={unknownSales > 0 || unknownPending > 0}
            reference={reference}
            deficit={coverage.deficit}
            stock={coverage.stock}
            cushion={cushion}
            referenceLabel={referencePeriod?.label ?? null}
            awaitingInvoiceQty={awaitingInvoiceQty}
            onClosed={() =>
              refresh(["counter_notes", "counter_note_items", "resale_cycles", "resale_allocations"])
            }
          />
        </TabsContent>

        <TabsContent value="cobertura" className="pt-4">
          <ResaleCoverage
            confirmedRows={coverages.confirmed.rows}
            projectedRows={coverages.planned.rows}
            cushion={cushion}
            pendingQty={pendingItems.reduce((sum, i) => sum + i.qty, 0)}
            awaitingInvoiceQty={awaitingInvoiceQty}
            sources={invoiceSources}
            records={invoiceRecords}
            referenceLabel={referencePeriod?.label ?? null}
            historyLabels={historyLabels}
          />
        </TabsContent>

        <TabsContent value="codigos" className="pt-4">
          <Codes
            codeMap={codeMap}
            models={models}
            companies={companies}
            sales={sales}
            ownGroups={ownGroups}
            onChange={() => refresh(["resale_code_map"])}
          />
        </TabsContent>

        <TabsContent value="modelos" className="pt-4">
          <Models models={models} onChange={() => refresh(["resale_models"])} />
        </TabsContent>

        <TabsContent value="historico" className="pt-4">
          <History
            cycles={cycles}
            allocations={allocations}
            models={models}
            records={invoiceRecords}
            onChange={() =>
              refresh(["counter_notes", "resale_cycles", "resale_allocations"])
            }
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* --------------------------------- notas --------------------------------- */

function Notes({
  models,
  notes,
  items,
  onChange,
}: {
  models: ResaleModel[];
  notes: CounterNote[];
  items: CounterNoteItem[];
  onChange: () => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [supplier, setSupplier] = useState("");
  const [doc, setDoc] = useState("");
  const [draft, setDraft] = useState<{ modelId: string; size: string; qty: string }[]>([]);
  const [quickModelId, setQuickModelId] = useState("");
  const [quickQty, setQuickQty] = useState<Record<string, string>>({});
  const gradeInputs = useRef<Array<HTMLInputElement | null>>([]);

  const modelName = (id: string | null) => models.find((m) => m.id === id)?.name ?? "—";
  const quickModel = models.find((m) => m.id === quickModelId);
  const quickSizes = quickModel ? (quickModel.sizes.length ? quickModel.sizes : ALL_SIZES) : [];
  const quickTotal = quickSizes.reduce((total, size) => total + (Number(quickQty[size]) || 0), 0);
  const draftTotal = draft.reduce((total, row) => total + (Number(row.qty) || 0), 0);

  /** Adiciona a grade inteira de uma vez e soma tamanhos repetidos do mesmo modelo. */
  const addGrade = () => {
    if (!quickModelId) {
      toast.error("Escolha o modelo");
      return;
    }
    const rows = quickSizes
      .map((size) => ({ modelId: quickModelId, size, qty: quickQty[size] ?? "" }))
      .filter((row) => Number(row.qty) > 0);
    if (!rows.length) {
      toast.error("Digite a quantidade de ao menos um tamanho");
      return;
    }

    setDraft((prev) => {
      const next = [...prev];
      for (const row of rows) {
        const index = next.findIndex((item) => item.modelId === row.modelId && item.size === row.size);
        if (index >= 0) {
          const current = next[index];
          if (current)
            next[index] = {
              ...current,
              qty: String((Number(current.qty) || 0) + Number(row.qty)),
            };
        } else {
          next.push(row);
        }
      }
      return next;
    });
    setQuickQty({});
    gradeInputs.current = [];
    toast.success(`${rows.length} ${rows.length === 1 ? "tamanho adicionado" : "tamanhos adicionados"}`);
  };

  const save = useMutation({
    mutationFn: async () => {
      const rows = draft.filter((d) => d.modelId && Number(d.qty) > 0);
      if (!rows.length) throw new Error("Adicione ao menos um item");
      const { data, error } = await supabase
        .from("counter_notes")
        .insert({ note_date: date, supplier, doc, status: "pendente" })
        .select("id")
        .single();
      if (error) throw error;
      const { error: itemsError } = await supabase.from("counter_note_items").insert(
        rows.map((r, i) => ({
          note_id: data.id,
          model_id: r.modelId,
          size: r.size,
          qty: Number(r.qty),
          sort_order: i,
        })),
      );
      if (itemsError) throw itemsError;
    },
    onSuccess: () => {
      toast.success("Nota lançada");
      setSupplier("");
      setDoc("");
      setDraft([]);
      setQuickModelId("");
      setQuickQty({});
      onChange();
    },
    onError: (e: Error) =>
      toast.error(e.message.includes("duplicate") ? "Modelo já existe" : e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("counter_notes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Nota removida");
      onChange();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const totalOf = (noteId: string) =>
    items.filter((i) => i.note_id === noteId).reduce((a, i) => a + i.qty, 0);

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
        <h2 className="mb-4 text-lg font-bold">Nova nota de balcão</h2>
        <div className="flex flex-wrap gap-4">
          <Field label="Data">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num w-40" />
          </Field>
          <Field label="Fornecedor">
            <Input aria-label="Fornecedor" value={supplier} onChange={(e) => setSupplier(e.target.value)} className="w-56" />
          </Field>
          <Field label="Nº da nota">
            <Input aria-label="Nº da nota" value={doc} onChange={(e) => setDoc(e.target.value)} className="num w-32" />
          </Field>
        </div>

        <div className="mt-5 rounded-lg border border-border bg-secondary/20 p-4">
          <div className="mb-3">
            <h3 className="font-bold">Lançamento rápido por grade</h3>
            <p className="text-sm text-muted-foreground">
              Escolha o modelo uma vez e preencha todos os tamanhos de uma só vez.
            </p>
          </div>
          <Field label="Modelo">
            <Select
              value={quickModelId}
              onValueChange={(value) => {
                setQuickModelId(value);
                setQuickQty({});
                gradeInputs.current = [];
              }}
            >
              <SelectTrigger className="mt-1 w-full sm:w-96">
                <SelectValue placeholder="Escolha o modelo" />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {quickModel && (
            <div className="mt-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {quickSizes.map((size, index) => (
                  <Field key={size} label={size || "Único"}>
                    <Input
                      ref={(element) => {
                        gradeInputs.current[index] = element;
                      }}
                      aria-label={`Quantidade tamanho ${size || "único"}`}
                      value={quickQty[size] ?? ""}
                      inputMode="numeric"
                      placeholder="0"
                      className="num text-center"
                      onChange={(e) =>
                        setQuickQty((prev) => ({
                          ...prev,
                          [size]: e.target.value.replace(/[^\d]/g, ""),
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        if (index < quickSizes.length - 1) gradeInputs.current[index + 1]?.focus();
                        else addGrade();
                      }}
                    />
                  </Field>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={addGrade} disabled={!quickTotal}>
                  <Plus className="size-4" /> Adicionar grade à nota
                </Button>
                <span className="num text-sm text-muted-foreground">
                  {quickTotal ? `${int(quickTotal)} peças nesta grade` : "Digite só os tamanhos que vieram"}
                </span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Dica: Enter passa para o próximo tamanho; no último, adiciona a grade.
              </p>
            </div>
          )}
        </div>

        {draft.length > 0 && (
          <div className="mt-5 overflow-hidden rounded-lg border border-border">
            <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/30 px-4 py-3">
              <h3 className="font-bold">Itens desta nota</h3>
              <span className="num text-sm font-bold">{int(draftTotal)} peças</span>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Modelo</TableHead>
                  <TableHead className="w-24">Tamanho</TableHead>
                  <TableHead className="w-32">Quantidade</TableHead>
                  <TableHead className="w-14" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {draft.map((row, index) => (
                  <TableRow key={`${row.modelId}|${row.size}`}>
                    <TableCell className="font-medium">{modelName(row.modelId)}</TableCell>
                    <TableCell>{row.size || "Único"}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`Quantidade de ${modelName(row.modelId)} ${row.size}`}
                        value={row.qty}
                        inputMode="numeric"
                        className="num h-9 w-24 text-center"
                        onChange={(e) =>
                          setDraft((prev) =>
                            prev.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, qty: e.target.value.replace(/[^\d]/g, "") }
                                : item,
                            ),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remover ${modelName(row.modelId)} ${row.size}`}
                        onClick={() => setDraft((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <div className="mt-5">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !draftTotal}>
            {save.isPending ? "Lançando..." : "Lançar nota"}
          </Button>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
        <h2 className="mb-3 text-lg font-bold">Notas lançadas</h2>
        {!notes.length ? (
          <p className="text-sm text-muted-foreground">Nenhuma nota lançada ainda.</p>
        ) : (
          <div className="space-y-3">
            {notes.map((n) => (
              <div key={n.id} className="rounded border border-border p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="num text-sm font-semibold">
                    {n.note_date.split("-").reverse().join("/")}
                  </span>
                  <span className="text-sm">{n.supplier || "sem fornecedor"}</span>
                  {n.doc && <span className="num text-xs text-muted-foreground">NF {n.doc}</span>}
                  <Badge variant={n.status === "pendente" ? "secondary" : "outline"}>{n.status}</Badge>
                  <span className="num ml-auto text-sm font-bold">{int(totalOf(n.id))} peças</span>
                  {n.status === "pendente" && (
                    <Button variant="ghost" size="icon" onClick={() => remove.mutate(n.id)}>
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  )}
                </div>
                <p className="num mt-1 text-xs text-muted-foreground">
                  {items
                    .filter((i) => i.note_id === n.id)
                    .map((i) => `${modelName(i.model_id)} ${i.size} ${i.qty}`)
                    .join(" · ")}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* --------------------------------- rateio --------------------------------- */

function Rateio({
  models,
  companies,
  coverageRows,
  blocked,
  pendingItems,
  pendingNoteIds,
  reference,
  deficit,
  stock,
  cushion,
  referenceLabel,
  awaitingInvoiceQty,
  onClosed,
}: {
  coverageRows: CoverageRow[];
  blocked: boolean;
  cushion: Map<string, Map<string, number>>;
  models: ResaleModel[];
  companies: Company[];
  pendingItems: CounterNoteItem[];
  pendingNoteIds: string[];
  deficit: Map<string, Map<string, number>>;
  stock: Map<string, Map<string, number>>;
  reference: Map<string, Map<string, number>>;
  referenceLabel: string | null;
  awaitingInvoiceQty: number;
  onClosed: () => void;
}) {
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mode, setMode] = useState("need");

  const rows = useMemo(() => {
    const map = new Map<string, { modelId: string; size: string; qty: number }>();
    for (const i of pendingItems) {
      if (!i.model_id) continue;
      const k = `${i.model_id}|${i.size}`;
      const cur = map.get(k);
      if (cur) cur.qty += i.qty;
      else map.set(k, { modelId: i.model_id, size: i.size, qty: i.qty });
    }
    return [...map.values()].sort((a, b) => {
      const ma = models.find((m) => m.id === a.modelId);
      const mb = models.find((m) => m.id === b.modelId);
      if (ma?.sort_order !== mb?.sort_order) return (ma?.sort_order ?? 0) - (mb?.sort_order ?? 0);
      return (ma?.sizes.indexOf(a.size) ?? 0) - (mb?.sizes.indexOf(b.size) ?? 0);
    });
  }, [pendingItems, models]);

  const key = (modelId: string, size: string, companyId: string) => `${modelId}|${size}|${companyId}`;
  const val = (k: string) => Number(alloc[k] ?? "") || 0;

  /** Referência por modelo (soma de todos os tamanhos) — usada quando o tamanho não tem histórico. */
  const modelReference = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const m of models) {
      const per = new Map<string, number>();
      for (const size of m.sizes.length ? m.sizes : [""]) {
        const r = reference.get(refKey(m.id, size));
        if (!r) continue;
        for (const [cid, q] of r) per.set(cid, (per.get(cid) ?? 0) + q);
      }
      if (per.size) map.set(m.id, per);
    }
    return map;
  }, [models, reference]);

  /** Saldo em aberto (vendido − já entrado em nota no mês) por modelo+tamanho. */
  const openBalance = (modelId: string, size: string) => deficit.get(refKey(modelId, size));

  /**
   * Cobre primeiro quem ainda está com nota atrasada (vendeu mais do que entrou)
   * e só depois distribui o que sobrar pela proporção histórica.
   */
  /**
   * Quanto cada empresa realmente precisa de nota: o que vendeu sem nota (falta)
   * + o que faltar para manter o estoque mínimo. Quem já tem estoque acima do
   * mínimo não recebe nada.
   */
  const targetFor = (modelId: string, size: string) => {
    const need = openBalance(modelId, size);
    const st = stock.get(refKey(modelId, size));
    const per = reference.get(refKey(modelId, size)) ?? modelReference.get(modelId);
    const out = new Map<string, number>();
    for (const c of companies) {
      const falta = need?.get(c.id) ?? 0;
      const active = falta > 0 || (per?.get(c.id) ?? 0) > 0 || (st?.get(c.id) ?? 0) > 0;
      if (!active) continue;
      const t = falta + Math.max(0, (cushion.get(refKey(modelId, size))?.get(c.id) ?? 0) - (st?.get(c.id) ?? 0));
      if (t > 0) out.set(c.id, t);
    }
    return out;
  };

  const buildSuggestion = (mode: "need" | "full" = "need") => {
    const next: Record<string, string> = {};
    for (const r of rows) {
      if (mode === "need") {
        for (const [cid, q] of allocateCoverage(r.qty, openBalance(r.modelId, r.size) ?? new Map(), targetFor(r.modelId, r.size)))
          next[key(r.modelId, r.size, cid)] = String(q);
        continue;
      }
      // Peso da sobra: vendas do tamanho; senão do modelo; senão quem tem histórico.
      const weights = reference.get(refKey(r.modelId, r.size)) ?? modelReference.get(r.modelId) ?? new Map();
      const target = targetFor(r.modelId, r.size);
      let res = allocateCoverage(r.qty, openBalance(r.modelId, r.size) ?? new Map(), target);
      const remaining = r.qty - [...res.values()].reduce((a, b) => a + b, 0);
      for (const [cid, q] of allocateNote(remaining, new Map(), weights)) res.set(cid, (res.get(cid) ?? 0) + q);
      if (!res.size && companies[0]) res = new Map([[companies[0].id, r.qty]]);
      for (const [cid, q] of res) next[key(r.modelId, r.size, cid)] = String(q);
    }
    return next;
  };

  const suggest = (mode: "need" | "full") => {
    setMode(mode);
    setAlloc(buildSuggestion(mode));
    toast.success(
      mode === "need"
        ? "Sugestão preenchida: falta nas vendas primeiro, depois reserva"
        : "Nota cheia distribuída — confira o excedente antes de fechar",
    );
  };

  /** Preenche sozinho assim que houver notas pendentes e referência disponível. */
  const autoFilled = useRef("");
  useEffect(() => {
    const sig =
      rows.map((r) => `${r.modelId}|${r.size}|${r.qty}`).join(";") +
      JSON.stringify([...reference].map(([k, v]) => [k, [...v]])) +
      JSON.stringify([...deficit].map(([k, v]) => [k, [...v]])) +
      JSON.stringify([...stock].map(([k, v]) => [k, [...v]])) +
      JSON.stringify([...cushion].map(([k, v]) => [k, [...v]]));
    if (!rows.length || autoFilled.current === sig) return;
    autoFilled.current = sig;
    setMode("need");
    setAlloc(buildSuggestion());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, reference, deficit, stock, cushion, companies, models]);


  const close = useMutation({
    mutationFn: async () => {
      if (blocked) throw new Error("Confirme os códigos e itens antes de fechar o ciclo.");
      const payload = rows.flatMap((r) =>
        companies
          .map((c) => ({ c, qty: val(key(r.modelId, r.size, c.id)) }))
          .filter((x) => x.qty > 0)
          .map((x) => ({
            model_id: r.modelId,
            model_name: models.find((m) => m.id === r.modelId)?.name ?? "",
            size: r.size,
            company_id: x.c.id,
            company_name: x.c.name,
            qty: x.qty,
          })),
      );
      if (!payload.length) throw new Error("Distribua ao menos uma peça antes de fechar");
      const leftovers = rows
        .map((r) => ({
          r,
          left: r.qty - companies.reduce((a, c) => a + val(key(r.modelId, r.size, c.id)), 0),
        }));
      const over = leftovers.find((x) => x.left < 0);
      if (over)
        throw new Error(
          `${models.find((m) => m.id === over.r.modelId)?.name ?? ""} ${over.r.size}: distribuiu ${-over.left} a mais do que foi pego no balcão`,
        );
      const today = new Date();
      const { data, error } = await supabase
        .from("resale_cycles")
        .insert({
          closed_on: today.toISOString().slice(0, 10),
          label: `Ciclo ${today.toLocaleDateString("pt-BR")}`,
        })
        .select("id")
        .single();
      if (error) throw error;

      // Primeiro "reserva" as notas pendentes: se outra aba já fechou o ciclo,
      // nada é reservado e desfazemos este ciclo em vez de duplicar o rateio.
      const { data: claimed, error: notesError } = await supabase
        .from("counter_notes")
        .update({ status: "faturada", cycle_id: data.id })
        .in("id", pendingNoteIds)
        .eq("status", "pendente")
        .select("id");
      if (notesError) {
        await supabase.from("resale_cycles").delete().eq("id", data.id);
        throw notesError;
      }
      if ((claimed?.length ?? 0) !== pendingNoteIds.length) {
        await supabase
          .from("counter_notes")
          .update({ status: "pendente", cycle_id: null })
          .eq("cycle_id", data.id);
        await supabase.from("resale_cycles").delete().eq("id", data.id);
        throw new Error("Essas notas já foram fechadas em outro ciclo. Atualize a tela.");
      }

      const { error: allocError } = await supabase
        .from("resale_cycle_allocations")
        .insert(payload.map((p) => ({ ...p, cycle_id: data.id })));
      if (allocError) {
        await supabase
          .from("counter_notes")
          .update({ status: "pendente", cycle_id: null })
          .eq("cycle_id", data.id);
        await supabase.from("resale_cycles").delete().eq("id", data.id);
        throw allocError;
      }

      // O que não entrou na nota agora continua no balcão como saldo pendente.
      const rest = leftovers.filter((x) => x.left > 0);
      if (rest.length) {
        const { data: saldo, error: saldoErr } = await supabase
          .from("counter_notes")
          .insert({
            note_date: today.toISOString().slice(0, 10),
            supplier: "SALDO DO BALCÃO",
            doc: `saldo ${today.toLocaleDateString("pt-BR")}`,
            status: "pendente",
          })
          .select("id")
          .single();
        if (saldoErr) throw saldoErr;
        const { error: itemsErr } = await supabase.from("counter_note_items").insert(
          rest.map((x, i) => ({
            note_id: saldo.id,
            model_id: x.r.modelId,
            size: x.r.size,
            qty: x.left,
            sort_order: i,
          })),
        );
        if (itemsErr) {
          await supabase.from("counter_notes").delete().eq("id", saldo.id);
          throw itemsErr;
        }
      }
    },
    onSuccess: () => {
      toast.success("Ciclo fechado — mensagem disponível no histórico");
      setAlloc({});
      onClosed();
    },
    onError: (e: Error) => {
      toast.error(friendlyError(e));
      onClosed();
    },
  });


  if (!rows.length) {
    return (
      <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        Nenhuma nota de balcão pendente. Lance as notas para montar o rateio do ciclo.
      </div>
    );
  }

  const preview = buildMessage(
    rows.flatMap((r) =>
      companies
        .map((c) => ({ c, qty: val(key(r.modelId, r.size, c.id)) }))
        .filter((x) => x.qty > 0)
        .map((x) => ({
          model_name: models.find((m) => m.id === r.modelId)?.name ?? "",
          model_id: r.modelId,
          size: r.size,
          company_name: x.c.name,
          qty: x.qty,
        })),
    ),
    models,
  );

  /** Empresas que, nesta distribuição, receberiam mais nota do que venderam no mês. */
  const excess = companies
    .map((c) => ({
      name: c.name,
      qty: rows.reduce((acc, r) => {
        const falta = targetFor(r.modelId, r.size).get(c.id) ?? 0;
        return acc + Math.max(0, val(key(r.modelId, r.size, c.id)) - falta);
      }, 0),
    }))
    .filter((e) => e.qty > 0);

  const overOrder = rows.reduce((acc, r) => {
    const need = [...targetFor(r.modelId, r.size).values()].reduce((a, b) => a + b, 0);
    return acc + Math.max(0, r.qty - need);
  }, 0);

  const proposed = rows.reduce((sum, r) => sum + companies.reduce((a, c) => a + val(key(r.modelId, r.size, c.id)), 0), 0);
  const pending = rows.reduce((sum, r) => sum + r.qty, 0);
  const remainingShortage = coverageRows.reduce((sum, r) => sum + decisionFor(r.sold, r.entered, 0, val(key(r.modelId, r.size, r.companyId))).uncovered, 0);
  const totalNeed = coverageRows.reduce((sum, r) => sum + decisionFor(r.sold, r.entered, cushion.get(refKey(r.modelId, r.size))?.get(r.companyId) ?? 0).need, 0);
  const invalid = rows.some((r) => companies.some((c) => {
    const q = Number(alloc[key(r.modelId, r.size, c.id)] ?? 0);
    return !Number.isFinite(q) || q < 0 || !Number.isInteger(q);
  }) || companies.reduce((a, c) => a + val(key(r.modelId, r.size, c.id)), 0) > r.qty);
  return (
    <div className="space-y-6">
      <section className="border-b border-border pb-5">
        <p className="text-sm font-semibold text-primary">{mode === "need" ? "Recomendação automática" : "Pedido ajustado"}</p>
        <h2 className="mt-2 text-2xl font-bold">{proposed > 0 ? `Pedir nota de ${int(proposed)} peças` : "Nenhum pedido adicional calculado"}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{mode === "need" ? "Somente o necessário para cobrir as vendas e completar a reserva de 40%." : "Você alterou a recomendação; confira as quantidades antes de enviar."}</p>
        <div className="mt-3 divide-y divide-border">
          {companies.map((c) => ({ name: c.name, qty: rows.reduce((sum, r) => sum + val(key(r.modelId, r.size, c.id)), 0) })).filter((c) => c.qty > 0).map((c) => <p key={c.name} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><strong>{c.name}</strong><span className="num">{int(c.qty)} peças</span></p>)}
        </div>
        {awaitingInvoiceQty > 0 && <p className="mt-3 text-sm"><strong>Conferir emissão de {int(awaitingInvoiceQty)} peças já pedidas.</strong> Não estão sendo pedidas novamente. Confira em Cobertura fiscal.</p>}
        {remainingShortage > 0 && <p role="alert" className="mt-3 text-sm font-semibold text-destructive">O balcão não cobre tudo: ainda faltam {int(remainingShortage)} peças para as vendas. Providencie os itens faltantes.</p>}
        {invalid && <p role="alert" className="mt-3 text-sm text-destructive">Use quantidades inteiras, não negativas e dentro do disponível no balcão.</p>}
        <Button className="mt-4 max-w-full whitespace-normal" onClick={() => setConfirmOpen(true)} disabled={close.isPending || blocked || invalid || proposed === 0}>{close.isPending ? "Registrando pedido…" : "Registrar pedido e gerar mensagem"}</Button>
        <p className="mt-3 text-xs text-muted-foreground">Registrar o pedido não confirma a nota emitida. Compra recebida exige documentação adequada; saldo no balcão não autoriza adiar obrigação fiscal.</p>
      </section>
      <CoverageDetails label="Conferir ou ajustar o pedido">
      <section className="border-b border-border pb-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {[["Disponível no balcão", pending], ["Necessidade + reserva", totalNeed], ["Na mensagem atual", proposed], ["Saldo pendente após ciclo", Math.max(0, pending - proposed)]].map(([label, q]) => <div key={String(label)}><p className="text-xs text-muted-foreground">{label}</p><p className="num mt-1 font-bold">{int(Number(q))} peças</p></div>)}
        </div>
      </section>
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Distribuição das peças pegas no balcão</h2>
            <p className="text-sm text-muted-foreground">
              Referência:{" "}
              {referenceLabel ? `vendas de ${referenceLabel} por empresa` : "nenhuma planilha importada"}.
              Você digita o número real.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => suggest("need")}>
              <Wand2 className="size-4" /> Só o necessário + reserva
            </Button>
            <Button variant="outline" onClick={() => suggest("full")}>
              Fornecedor exige nota cheia
            </Button>
          </div>
        </div>

        <div className="space-y-4">
          {rows.map((r) => {
            const per = reference.get(refKey(r.modelId, r.size));
            const total = per ? [...per.values()].reduce((a, b) => a + b, 0) : 0;
            const distributed = companies.reduce((a, c) => a + val(key(r.modelId, r.size, c.id)), 0);
            const diff = r.qty - distributed;
            const needTotal = [...targetFor(r.modelId, r.size).values()].reduce((a, b) => a + b, 0);
            return (
              <div key={`${r.modelId}|${r.size}`} className="rounded border border-border p-3">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <span className="font-bold">
                    {models.find((m) => m.id === r.modelId)?.name} — {r.size || "único"}
                  </span>
                  <span className="num text-sm text-muted-foreground">
                    pego no balcão: <strong className="text-foreground">{int(r.qty)}</strong>
                  </span>
                  <span className="num text-xs text-muted-foreground">
                    {needTotal
                      ? `precisa de nota: ${int(needTotal)}`
                      : "já coberto em estoque (colchão de 40% da média de 3 meses)"}
                  </span>
                  <Badge
                    className="ml-auto"
                    variant={diff === 0 ? "default" : "secondary"}
                  >
                    {diff === 0
                      ? "distribuído"
                      : diff > 0
                        ? `fica no balcão: ${int(diff)}`
                        : `sobram ${int(-diff)}`}
                  </Badge>
                </div>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {companies.map((c) => {
                    const ref = per?.get(c.id);
                    const falta = openBalance(r.modelId, r.size)?.get(c.id) ?? 0;
                    const k = key(r.modelId, r.size, c.id);
                    return (
                      <div key={c.id} className="flex items-center gap-2">
                        <span className="w-36 truncate text-sm font-medium">{c.name}</span>
                        <Input
                          value={alloc[k] ?? ""}
                          inputMode="numeric"
                          className="num h-9 w-20 text-center"
                          onChange={(e) => { setMode("manual"); setAlloc((prev) => ({ ...prev, [k]: e.target.value })); }}
                        />
                        <span className="num text-xs text-muted-foreground">
                          {ref
                            ? `ref.: ${int(ref)} vendidas (${Math.round((ref / (total || 1)) * 100)}%)`
                            : "sem histórico"}
                          {falta > 0 ? ` · falta ${int(falta)}` : ""}
                          {` · reserva ${int(cushion.get(refKey(r.modelId, r.size))?.get(c.id) ?? 0)} · saldo previsto ${int((stock.get(refKey(r.modelId, r.size))?.get(c.id) ?? 0) - falta + val(k))}`}
                          {(stock.get(refKey(r.modelId, r.size))?.get(c.id) ?? 0) > 0
                            ? ` · estoque ${int(stock.get(refKey(r.modelId, r.size))?.get(c.id) ?? 0)}`
                            : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {overOrder > 0 && (
          <p className="mb-1 mt-4 text-xs text-muted-foreground">
            {int(overOrder)} peças disponíveis excedem a necessidade calculada por item. O que ficar fora da mensagem será registrado como "SALDO DO BALCÃO" pendente, não como estoque fiscal.
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button onClick={() => setConfirmOpen(true)} disabled={close.isPending || blocked || invalid || proposed === 0}>
            Fechar ciclo e gerar mensagem
          </Button>
          {excess.length > 0 && (
            <span className="num text-xs text-muted-foreground">
              acima da necessidade:{" "}
              {excess.map((e) => `${e.name} +${int(e.qty)}`).join(" · ")} (acima do estoque mínimo)
            </span>
          )}
        </div>
      </section>

      </CoverageDetails>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Registrar este pedido?</AlertDialogTitle><AlertDialogDescription>
          A mensagem terá {int(proposed)} peças. O saldo pendente será de {int(Math.max(0, pending - proposed))} peças.
          {remainingShortage > 0 ? ` Ainda faltarão ${int(remainingShortage)} peças para cobrir vendas registradas.` : " A distribuição cobre as vendas identificadas no sistema."}
          {excess.length > 0 ? ` Excedente além da reserva: ${int(excess.reduce((a, e) => a + e.qty, 0))} peças.` : ""}
          Fechar registra o rateio; confirme a emissão e os dados da nota com o fornecedor. Não é validação fiscal.
        </AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Voltar e revisar</AlertDialogCancel><AlertDialogAction onClick={() => close.mutate()}>Registrar pedido</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
      {preview ? <MessageBlock title="Mensagem para o fornecedor" text={preview} /> : <p className="text-sm text-muted-foreground">Nenhuma peça na mensagem. Se as vendas e a reserva estiverem cobertas, não há necessidade calculada neste ciclo.</p>}
    </div>
  );
}

/** Estoque mínimo (peças) que cada empresa mantém por modelo+tamanho. */

/* -------------------------------- mensagem -------------------------------- */

type MsgRow = { model_id: string | null; model_name: string; size: string; company_name: string; qty: number };

function buildMessage(rows: MsgRow[], models: ResaleModel[]) {
  if (!rows.length) return "";
  const byModel = new Map<string, MsgRow[]>();
  for (const r of rows) {
    const list = byModel.get(r.model_name) ?? [];
    list.push(r);
    byModel.set(r.model_name, list);
  }
  const ordered = [...byModel.entries()].sort((a, b) => {
    const ia = models.find((m) => m.name === a[0])?.sort_order ?? 999;
    const ib = models.find((m) => m.name === b[0])?.sort_order ?? 999;
    return ia - ib;
  });

  const blocks: string[] = [];
  for (const [modelName, list] of ordered) {
    const sizes = models.find((m) => m.name === modelName)?.sizes ?? [];
    const byCompany = new Map<string, MsgRow[]>();
    for (const r of list) {
      const arr = byCompany.get(r.company_name) ?? [];
      arr.push(r);
      byCompany.set(r.company_name, arr);
    }
    const lines = [modelName, "Distribuir como:"];
    for (const [company, arr] of byCompany) {
      const parts = arr
        .filter((r) => r.qty > 0)
        .sort((a, b) => sizes.indexOf(a.size) - sizes.indexOf(b.size))
        .map((r) => `${r.size || "un"} ${r.qty}`);
      if (parts.length) lines.push(`▸ ${company}: ${parts.join(" · ")}`);
    }
    if (lines.length > 2) blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

function MessageBlock({ title, text }: { title: string; text: string }) {
  return (
    <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-bold">{title}</h3>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(text);
            toast.success("Mensagem copiada");
          }}
        >
          <Copy className="size-4" /> Copiar
        </Button>
      </div>
      <pre className="num whitespace-pre-wrap rounded border border-border bg-secondary/40 p-4 text-sm leading-6">
        {text}
      </pre>
    </section>
  );
}

/* --------------------------------- códigos -------------------------------- */

function Codes({
  codeMap,
  models,
  companies,
  sales,
  ownGroups,
  onChange,
}: {
  codeMap: ReturnType<typeof useQuery<Awaited<ReturnType<typeof fetchCodeMap>>>>["data"] extends undefined
    ? never
    : Awaited<ReturnType<typeof fetchCodeMap>>;
  models: ResaleModel[];
  companies: Company[];
  sales: Awaited<ReturnType<typeof fetchResaleSales>>;
  ownGroups: string[];
  onChange: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? codeMap : codeMap.filter((c) => !c.model_id && !c.is_own);

  const save = useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: { model_id?: string | null; size?: string; is_own?: boolean; own_group?: string };
    }) => {
      const { error } = await supabase.from("resale_code_map").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: onChange,
    onError: (e: Error) => toast.error(e.message),
  });

  const autoFill = useMutation({
    mutationFn: async () => {
      const pending = codeMap.filter((c) => !c.model_id && !c.is_own);
      for (const c of pending) {
        const model = guessModel(c.last_description, models);
        if (!model) continue;
        const size = guessSize(c.last_description, model.sizes.length ? model.sizes : ALL_SIZES);
        const { error } = await supabase
          .from("resale_code_map")
          .update({ model_id: model.id, size })
          .eq("id", c.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Sugestões aplicadas — confira antes de usar");
      onChange();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const qtyOf = (companyId: string, code: string) =>
    sales.filter((s) => s.company_id === companyId && s.code === code).reduce((a, s) => a + s.qty, 0);

  return (
    <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Códigos de produto</h2>
          <p className="text-sm text-muted-foreground">
            Cada código de cada empresa é ligado uma única vez a um modelo e tamanho. Depois disso a
            importação classifica sozinha.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => autoFill.mutate()} disabled={autoFill.isPending}>
            <Wand2 className="size-4" /> Sugerir pelos nomes
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Ver só pendentes" : "Ver todos"}
          </Button>
        </div>
      </div>

      {!list.length ? (
        <p className="text-sm text-muted-foreground">Nenhum código pendente.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">Código</TableHead>
                <TableHead className="w-40">Empresa</TableHead>
                <TableHead>Descrição na planilha</TableHead>
                <TableHead className="w-24 text-right">Vendidas</TableHead>
                <TableHead className="w-72">Modelo</TableHead>
                <TableHead className="w-28">Tamanho</TableHead>
                <TableHead className="w-52">Fabricação própria</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((c) => {
                const model = models.find((m) => m.id === c.model_id);
                const sizes = model?.sizes.length ? model.sizes : ALL_SIZES;
                return (
                  <TableRow key={c.id}>
                    <TableCell className="num font-semibold">{c.code}</TableCell>
                    <TableCell className="text-sm">
                      {companies.find((x) => x.id === c.company_id)?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-sm">{c.last_description}</TableCell>
                    <TableCell className="num text-right">{int(qtyOf(c.company_id, c.code))}</TableCell>
                    <TableCell>
                      <Select
                        value={c.model_id ?? ""}
                        onValueChange={(v) => save.mutate({ id: c.id, patch: { model_id: v } })}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue
                            placeholder={guessModel(c.last_description, models)?.name ?? "Escolher modelo"}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {models.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Select
                        value={c.size || ""}
                        onValueChange={(v) => save.mutate({ id: c.id, patch: { size: v } })}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue placeholder={guessSize(c.last_description, sizes) || "Tam."} />
                        </SelectTrigger>
                        <SelectContent>
                          {sizes.map((s) => (
                            <SelectItem key={s} value={s}>
                              {s}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      {c.is_own ? (
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary">{c.own_group || "própria"}</Badge>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              save.mutate({ id: c.id, patch: { is_own: false, own_group: "" } })
                            }
                          >
                            <RotateCcw className="size-4" />
                          </Button>
                        </div>
                      ) : (
                        <Select
                          value=""
                          onValueChange={(v) =>
                            save.mutate({
                              id: c.id,
                              patch: { is_own: true, own_group: v, model_id: null, size: "" },
                            })
                          }
                        >
                          <SelectTrigger className="h-9">
                            <SelectValue placeholder="Não é revenda…" />
                          </SelectTrigger>
                          <SelectContent>
                            {ownGroups.map((g) => (
                              <SelectItem key={g} value={g}>
                                {g}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/* --------------------------------- modelos -------------------------------- */

function Models({ models, onChange }: { models: ResaleModel[]; onChange: () => void }) {
  const [name, setName] = useState("");

  const add = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Informe o nome do modelo");
      const { error } = await supabase.from("resale_models").insert({
        name: name.trim(),
        sizes: ["P", "M", "G", "GG"],
        sort_order: models.length + 1,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setName("");
      onChange();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const save = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { name?: string; sizes?: string[] } }) => {
      const { error } = await supabase.from("resale_models").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: onChange,
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("resale_models").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: onChange,
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
      <h2 className="mb-3 text-lg font-bold">Modelos de revenda</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Modelo</TableHead>
            <TableHead className="w-96">Tamanhos (separados por vírgula)</TableHead>
            <TableHead className="w-16" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {models.map((m) => (
            <TableRow key={m.id}>
              <TableCell>
                <Input
                  defaultValue={m.name}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== m.name) save.mutate({ id: m.id, patch: { name: v } });
                  }}
                />
              </TableCell>
              <TableCell>
                <Input
                  defaultValue={m.sizes.join(", ")}
                  className="num"
                  onBlur={(e) => {
                    const sizes = e.target.value
                      .split(",")
                      .map((s) => norm(s))
                      .filter(Boolean);
                    if (sizes.join(",") !== m.sizes.join(","))
                      save.mutate({ id: m.id, patch: { sizes } });
                  }}
                />
              </TableCell>
              <TableCell>
                <Button variant="ghost" size="icon" onClick={() => remove.mutate(m.id)}>
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="mt-4 flex gap-2">
        <Input
          value={name}
          placeholder="Novo modelo"
          className="w-72"
          onChange={(e) => setName(e.target.value)}
        />
        <Button variant="secondary" disabled={!name.trim() || add.isPending} onClick={() => add.mutate()}>
          <Plus className="size-4" /> Adicionar
        </Button>
      </div>
    </section>
  );
}

/* -------------------------------- histórico ------------------------------- */

function History({
  cycles,
  allocations,
  models,
  records,
  onChange,
}: {
  cycles: Awaited<ReturnType<typeof fetchCycles>>;
  allocations: ResaleAllocation[];
  models: ResaleModel[];
  records: InvoiceConfirmation[];
  onChange: () => void;
}) {
  const reopen = useMutation({
    mutationFn: async (cycleId: string) => {
      const { error } = await supabase
        .from("counter_notes")
        .update({ status: "pendente", cycle_id: null })
        .eq("cycle_id", cycleId);
      if (error) throw error;
      const { error: delError } = await supabase.from("resale_cycles").delete().eq("id", cycleId);
      if (delError) throw delError;
    },
    onSuccess: () => {
      toast.success("Ciclo reaberto — as notas voltaram para pendentes");
      onChange();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!cycles.length) {
    return (
      <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        Nenhum ciclo fechado ainda.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {cycles.map((c) => {
        const rows = allocations.filter((a) => a.cycle_id === c.id);
        const total = rows.reduce((a, r) => a + r.qty, 0);
        const text = buildMessage(rows, models);
        const confirmed = rows.some((a) => a.company_id && confirmationFor(records, "resale", c.id, a.company_id));
        return (
          <section key={c.id} className="rounded-lg border border-border bg-card p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="font-bold">{c.label}</h3>
              <span className="num text-sm text-muted-foreground">
                {c.closed_on.split("-").reverse().join("/")} · {int(total)} peças
              </span>
              <div className="ml-auto flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(text);
                    toast.success("Mensagem copiada");
                  }}
                >
                  <Copy className="size-4" /> Copiar
                </Button>
                <Button variant="ghost" size="sm" disabled={confirmed || reopen.isPending} title={confirmed ? "Desfaça as confirmações de nota deste ciclo na Cobertura fiscal antes de reabrir." : undefined} onClick={() => reopen.mutate(c.id)}>
                  <RotateCcw className="size-4" /> {confirmed ? "Nota confirmada" : "Reabrir"}
                </Button>
              </div>
            </div>
            <pre className="num whitespace-pre-wrap rounded border border-border bg-secondary/40 p-4 text-sm leading-6">
              {text}
            </pre>
          </section>
        );
      })}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs font-semibold uppercase text-muted-foreground">{label}</label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

