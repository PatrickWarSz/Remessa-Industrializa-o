CREATE OR REPLACE FUNCTION public.close_period_with_invoices(p_period_id uuid, p_attested boolean) RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE period_row public.periods; shipment_row public.shipments;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_internal_app() THEN RAISE EXCEPTION 'Acesso não autorizado.'; END IF;
 IF p_attested IS DISTINCT FROM true THEN RAISE EXCEPTION 'Confirme que as notas foram emitidas e a entrada concluída.'; END IF;
 SELECT * INTO period_row FROM public.periods WHERE id=p_period_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mês não encontrado.'; END IF;
 IF period_row.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Este mês já está fechado.'; END IF;
 PERFORM 1 FROM public.shipments WHERE period_id=p_period_id FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.shipments sh JOIN public.shipment_items i ON i.shipment_id=sh.id WHERE sh.period_id=p_period_id AND i.qty>0) THEN RAISE EXCEPTION 'Gere as remessas com peças antes de fechar o mês.'; END IF;
 FOR shipment_row IN SELECT * FROM public.shipments sh WHERE sh.period_id=p_period_id AND EXISTS (SELECT 1 FROM public.shipment_items i WHERE i.shipment_id=sh.id AND i.qty>0) LOOP
  IF shipment_row.company_id IS NULL THEN RAISE EXCEPTION 'Selecione a empresa de todas as remessas com peças.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='own' AND source_id=shipment_row.id AND company_id=shipment_row.company_id) THEN
   INSERT INTO public.invoice_confirmations(scope,source_id,company_id,reference,issued_on) VALUES ('own',shipment_row.id,shipment_row.company_id,'Emissão das notas de remessa e industrialização e entrada concluída declaradas no fechamento de ' || period_row.label,NULL);
  END IF;
 END LOOP;
 UPDATE public.periods SET closed_at=now() WHERE id=p_period_id;
END $$;