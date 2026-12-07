CREATE TABLE public.invoice_history_acknowledgments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL CHECK (scope IN ('own','resale')),
 source_id uuid NOT NULL,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 reference text NOT NULL DEFAULT 'Histórico: emissão declarada pelo responsável em 07/12/2026; número e data não informados',
 confirmed_at timestamptz NOT NULL DEFAULT now(),
 cancelled_at timestamptz
);
GRANT SELECT, UPDATE ON public.invoice_history_acknowledgments TO authenticated;
GRANT ALL ON public.invoice_history_acknowledgments TO service_role;
ALTER TABLE public.invoice_history_acknowledgments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "internal historical invoice acknowledgments" ON public.invoice_history_acknowledgments FOR ALL TO authenticated USING (public.is_internal_app()) WITH CHECK (public.is_internal_app());
CREATE UNIQUE INDEX invoice_history_active ON public.invoice_history_acknowledgments(scope,source_id,company_id) WHERE cancelled_at IS NULL;
CREATE TRIGGER immutable_invoice_history BEFORE UPDATE ON public.invoice_history_acknowledgments FOR EACH ROW EXECUTE FUNCTION public.validate_invoice_confirmation();
INSERT INTO public.invoice_history_acknowledgments(scope,source_id,company_id)
 SELECT 'own',s.id,s.company_id FROM public.shipments s WHERE s.company_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.shipment_items i WHERE i.shipment_id=s.id AND i.qty>0)
 UNION ALL
 SELECT DISTINCT 'resale',a.cycle_id,a.company_id FROM public.resale_cycle_allocations a WHERE a.company_id IS NOT NULL AND a.qty>0;
CREATE VIEW public.active_invoice_confirmations WITH (security_invoker=true) AS
 SELECT scope,source_id,company_id FROM public.invoice_confirmations WHERE cancelled_at IS NULL
 UNION ALL SELECT scope,source_id,company_id FROM public.invoice_history_acknowledgments WHERE cancelled_at IS NULL;
GRANT SELECT ON public.active_invoice_confirmations TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.guard_invoiced_source() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE sid uuid; cid uuid;
BEGIN
 IF TG_TABLE_NAME = 'shipment_items' THEN
  sid := CASE WHEN TG_OP='DELETE' THEN OLD.shipment_id ELSE NEW.shipment_id END;
  PERFORM 1 FROM public.shipments WHERE id=sid FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='own' AND source_id=sid) OR (TG_OP='UPDATE' AND EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='own' AND source_id=OLD.shipment_id)) THEN RAISE EXCEPTION 'Remessa com nota confirmada. Desfaça a confirmação na cobertura antes de editar as peças.'; END IF;
 ELSIF TG_TABLE_NAME = 'shipments' THEN
  IF EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='own' AND source_id=OLD.id) AND (TG_OP='DELETE' OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.period_id IS DISTINCT FROM OLD.period_id OR NEW.id IS DISTINCT FROM OLD.id) THEN RAISE EXCEPTION 'Remessa com nota confirmada. Desfaça a confirmação antes de alterar ou excluir.'; END IF;
 ELSIF TG_TABLE_NAME = 'resale_cycle_allocations' THEN
  sid := CASE WHEN TG_OP='DELETE' THEN OLD.cycle_id ELSE NEW.cycle_id END;
  cid := CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  PERFORM 1 FROM public.resale_cycles WHERE id=sid FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='resale' AND source_id=sid AND company_id=cid) OR (TG_OP='UPDATE' AND EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='resale' AND source_id=OLD.cycle_id AND company_id=OLD.company_id)) THEN RAISE EXCEPTION 'Rateio com nota confirmada. Desfaça a confirmação antes de editar as peças.'; END IF;
 ELSE
  IF EXISTS (SELECT 1 FROM public.active_invoice_confirmations WHERE scope='resale' AND source_id=OLD.id) AND (TG_OP='DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.closed_on IS DISTINCT FROM OLD.closed_on) THEN RAISE EXCEPTION 'Ciclo com nota confirmada. Desfaça a confirmação antes de reabrir ou alterar a data.'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
COMMENT ON TABLE public.invoice_history_acknowledgments IS 'One-time acknowledgment of all existing issued invoices by the responsible user in chat on 2026-12-07. No inferred issue dates or invoice numbers. New records are not auto-acknowledged.';