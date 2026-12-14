import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Period } from "@/lib/domain";
import { closingAttestationError } from "@/lib/periodStatus";
import { friendlyError } from "@/lib/dbError";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export function ClosePeriodDialog({ period }: { period: Period }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [attested, setAttested] = useState(false);
  const shipments = useQuery({
    queryKey: ["closing_shipments", period.id],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from("shipments").select("id, company_id, shipment_items(qty)").eq("period_id", period.id);
      if (error) throw error;
      return data;
    },
  });
  const withPieces = (shipments.data ?? []).filter((s) => s.shipment_items.some((i) => i.qty > 0));
  const missingCompany = withPieces.some((s) => !s.company_id);
  const problem = shipments.isError ? "Não foi possível conferir as remessas. Tente novamente." :
    missingCompany ? "Selecione a empresa de todas as remessas com peças." : closingAttestationError(attested, withPieces.length > 0);
  const close = useMutation({
    mutationFn: async () => {
      if (problem) throw new Error(problem);
      const { error } = await supabase.rpc("close_period_with_invoices", { p_period_id: period.id, p_attested: attested });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["period", period.id] }),
        qc.invalidateQueries({ queryKey: ["periods"] }),
        qc.invalidateQueries({ queryKey: ["invoice_confirmations"] }),
      ]);
      setOpen(false);
      toast.success("Mês fechado — notas emitidas e entrada confirmadas");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return <Dialog open={open} onOpenChange={(v) => { if (!close.isPending) { setOpen(v); setAttested(false); } }}>
    <DialogTrigger asChild><Button variant="outline"><Lock className="size-4" />Fechar mês</Button></DialogTrigger>
    <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-lg">
      <DialogHeader><DialogTitle>Concluir {period.label}</DialogTitle><DialogDescription>Feche somente depois da emissão das notas de remessa e industrialização e da entrada das peças. Gerar remessas ou mensagens não emite notas.</DialogDescription></DialogHeader>
      {shipments.isPending ? <p className="text-sm text-muted-foreground">Conferindo remessas…</p> : <p className="text-sm">{withPieces.length} remessa(s) com peças neste mês.</p>}
      <label className="flex items-start gap-3 text-sm"><Checkbox aria-label="Notas emitidas e entrada concluída" checked={attested} onCheckedChange={(v) => setAttested(v === true)} disabled={close.isPending || shipments.isPending || shipments.isError || !withPieces.length || missingCompany} /><span>As notas de remessa e industrialização de todas as peças deste mês já foram emitidas e a entrada foi concluída.</span></label>
      <p className="text-xs text-muted-foreground">Sua declaração confirma as remessas na cobertura fiscal e protege as quantidades. O programa não consulta a SEFAZ nem inventa número ou data das notas.</p>
      {!shipments.isPending && problem && <p role="status" className="text-sm text-muted-foreground">{problem}</p>}
      <DialogFooter><Button variant="outline" disabled={close.isPending} onClick={() => setOpen(false)}>Voltar</Button><Button disabled={close.isPending || shipments.isPending || !!problem} onClick={() => close.mutate()}><Lock className="size-4" />{close.isPending ? "Concluindo…" : "Confirmar e fechar mês"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}