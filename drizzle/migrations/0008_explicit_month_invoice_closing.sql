ALTER TABLE public.invoice_confirmations ALTER COLUMN issued_on DROP NOT NULL;
COMMENT ON COLUMN public.invoice_confirmations.issued_on IS 'Actual issue date when supplied; NULL for explicit user declaration at monthly closing without an informed date.';
CREATE OR REPLACE FUNCTION public.close_period_with_invoices(p_period_id uuid, p_attested boolean) RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE p public.periods; s public.shipments;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_internal_app() THEN RAISE EXCEPTION 'Acesso não autorizado.'; END IF;
 IF p_attested IS DISTINCT FROM true THEN RAISE EXCEPTION 'Confirme que as notas foram emitidas e a entrada concluída.'; END IF;
 SELECT * INTO p FROM public.periods WHERE id=p_period_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Mês não encontrado.'; END IF;
 IF p.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Este mês já está fechado.'; END IF;
 PERFORM 1 FROM public.shipments WHERE period_id=p_period_id FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.shipments s JOIN public.shipment_items i ON i.shipment_id=s.id WHERE s.period_id=p_period_id AND i.qty>0) THEN RAISE EXCEPTION 'Gere as remessas com peças antes de fechar o mês.'; END IF;
 FOR s IN SELECT * FROM public.shipments sh WHERE sh.period_id=p_period_id AND EXISTS (SELECT 1 FROM public.shipment_items i WHERE i.shipment_id=sh.id AND i.qty>0) LOOP
  IF s.company_id IS NULL THEN RAISE EXCEPTION 'Selecione a empresa de todas as remessas com peças.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='own' AND source_id=s.id AND company_id=s.company_id) THEN
   INSERT INTO public.invoice_confirmations(scope,source_id,company_id,reference,issued_on) VALUES ('own',s.id,s.company_id,'Emissão das notas de remessa e industrialização e entrada concluída declaradas no fechamento de ' || p.label,NULL);
  END IF;
 END LOOP;
 UPDATE public.periods SET closed_at=now() WHERE id=p_period_id;
END $$;
REVOKE ALL ON FUNCTION public.close_period_with_invoices(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_period_with_invoices(uuid,boolean) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.guard_period_invoice_closing() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL THEN
  IF NOT EXISTS (SELECT 1 FROM public.shipments s JOIN public.shipment_items i ON i.shipment_id=s.id WHERE s.period_id=NEW.id AND i.qty>0) THEN RAISE EXCEPTION 'Gere as remessas com peças antes de fechar o mês.'; END IF;
  IF EXISTS (SELECT 1 FROM public.shipments s WHERE s.period_id=NEW.id AND EXISTS (SELECT 1 FROM public.shipment_items i WHERE i.shipment_id=s.id AND i.qty>0) AND NOT EXISTS (SELECT 1 FROM public.active_invoice_confirmations a WHERE a.scope='own' AND a.source_id=s.id AND a.company_id=s.company_id)) THEN RAISE EXCEPTION 'Confirme a emissão das notas e a entrada antes de fechar o mês.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_period_invoice_closing BEFORE UPDATE OF closed_at ON public.periods FOR EACH ROW EXECUTE FUNCTION public.guard_period_invoice_closing();