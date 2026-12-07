import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileCheck2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { confirmationFor, invoiceInputError, type InvoiceConfirmation, type InvoiceSource } from "@/lib/invoiceStatus";
import { int } from "@/lib/domain";
import { friendlyError } from "@/lib/dbError";

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

export function InvoiceConfirmationPanel({ sources, records }: { sources: InvoiceSource[]; records: InvoiceConfirmation[] }) {
  const qc = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<InvoiceSource | null>(null);
  const [reference, setReference] = useState("");
  const [issuedOn, setIssuedOn] = useState(localToday);
  const [attested, setAttested] = useState(false);
  const pending = sources.filter((s) => !confirmationFor(records, s.scope, s.sourceId, s.companyId));
  const visible = showAll ? sources : pending;
  const refresh = () => qc.invalidateQueries({ queryKey: ["invoice_confirmations"] });
  const save = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Selecione a remessa ou o ciclo.");
      const problem = invoiceInputError(reference, issuedOn, localToday(), attested);
      if (problem) throw new Error(problem);
      const { error } = await supabase.from("invoice_confirmations").insert({ scope: selected.scope, source_id: selected.sourceId, company_id: selected.companyId, reference: reference.trim(), issued_on: issuedOn });
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); setSelected(null); toast.success("Emissão confirmada — cobertura atualizada"); },
    onError: (e: Error) => toast.error(friendlyError(e)),
  });
  const undo = useMutation({
    mutationFn: async (record: InvoiceConfirmation) => {
      const table = record.historical ? "invoice_history_acknowledgments" : "invoice_confirmations";
      const { error } = await supabase.from(table).update({ cancelled_at: new Date().toISOString() }).eq("id", record.id).is("cancelled_at", null);
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); toast.success("Confirmação desfeita; remessa e rateio preservados"); },
    onError: (e: Error) => toast.error(friendlyError(e)),
  });

  return <section className="border-t border-border pt-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="flex items-center gap-2 font-bold"><FileCheck2 className="size-4" />Conferência das notas</h3><p className="mt-1 text-sm text-muted-foreground">{pending.length} registro(s) sem emissão confirmada. Notas antigas reconhecidas conforme sua declaração; novas notas exigem conferência.</p></div>
      <Button variant="outline" size="sm" onClick={() => setShowAll(!showAll)}>{showAll ? "Só sem confirmação" : "Ver todas"}</Button>
    </div>
    <Table><TableHeader><TableRow><TableHead>Remessa / ciclo · Empresa</TableHead><TableHead>Fechamento</TableHead><TableHead className="text-right">Peças</TableHead><TableHead>Emissão da nota</TableHead><TableHead>Conferência</TableHead></TableRow></TableHeader><TableBody>
      {visible.map((s) => {
        const record = confirmationFor(records, s.scope, s.sourceId, s.companyId);
        return <TableRow key={`${s.scope}|${s.sourceId}|${s.companyId}`}><TableCell><strong>{s.companyName}</strong><p className="text-xs text-muted-foreground">{s.label}</p></TableCell><TableCell><Badge variant="outline">{s.closed ? "Fechado" : "Aberto"}</Badge></TableCell><TableCell className="num text-right">{int(s.qty)}</TableCell><TableCell>{record ? <><Badge variant="secondary"><CheckCircle2 className="mr-1 size-3" />{record.historical ? "Histórico declarado" : "Confirmada"}</Badge><p className="mt-1 max-w-80 text-xs">{record.reference}{record.issued_on ? ` · ${record.issued_on.split("-").reverse().join("/")}` : ""}</p></> : <Badge variant="outline">Sem confirmação</Badge>}</TableCell><TableCell>{record ? <Button variant="ghost" size="sm" disabled={undo.isPending} onClick={() => { if (window.confirm("Desfazer esta confirmação? As peças deixarão de contar na cobertura confirmada. Isso não cancela a nota fiscal emitida.")) undo.mutate(record); }}><RotateCcw className="size-4" />Desfazer</Button> : <Button variant="outline" size="sm" onClick={() => { setReference(""); setIssuedOn(localToday()); setAttested(false); setSelected(s); }}><FileCheck2 className="size-4" />Confirmar nota</Button>}</TableCell></TableRow>;
      })}
      {!visible.length && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">Nenhuma emissão pendente de conferência nesta lista.</TableCell></TableRow>}
    </TableBody></Table>
    <Dialog open={!!selected} onOpenChange={(open) => { if (!open && !save.isPending) setSelected(null); }}><DialogContent><DialogHeader><DialogTitle>Confirmar emissão da nota</DialogTitle><DialogDescription>{selected?.companyName} · {selected?.label} · {int(selected?.qty ?? 0)} peças. Confirme apenas se todas as peças deste registro constarem nas notas emitidas para esta empresa. Para emissão parcial, não confirme o total.</DialogDescription></DialogHeader>
      <label className="space-y-2 text-sm font-medium">{selected?.scope === "own" ? "Referência das notas de remessa e industrialização" : "Número / referência da nota do fornecedor"}<Input aria-label="Referência da nota" placeholder={selected?.scope === "own" ? "Remessa 123 / Industrialização 456" : "NF 123 · fornecedor"} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      <label className="space-y-2 text-sm font-medium">Data de emissão<Input aria-label="Data de emissão" type="date" max={localToday()} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} /></label>
      <label className="flex items-start gap-3 text-sm"><Checkbox checked={attested} onCheckedChange={(v) => setAttested(v === true)} aria-label="Conferi as notas e as quantidades" /><span>Conferi {selected?.scope === "own" ? "as notas de remessa e industrialização" : "a nota do fornecedor"}, a empresa e todas as quantidades. A mensagem ou o fechamento, sozinhos, não comprovam emissão.</span></label>
      <p className="text-xs text-muted-foreground">Esta é sua confirmação no programa, não uma consulta à SEFAZ. As quantidades ficarão protegidas contra edição até desfazer a confirmação.</p>
      <DialogFooter><Button variant="outline" disabled={save.isPending} onClick={() => setSelected(null)}>Voltar</Button><Button disabled={save.isPending || !!invoiceInputError(reference, issuedOn, localToday(), attested)} onClick={() => save.mutate()}><FileCheck2 className="size-4" />{save.isPending ? "Confirmando…" : "Confirmar emissão"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>;
}