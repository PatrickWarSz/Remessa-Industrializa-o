import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function useInvoiceConfirmations() {
  return useQuery({
    queryKey: ["invoice_confirmations"],
    queryFn: async () => {
      const [current, history] = await Promise.all([
        supabase.from("invoice_confirmations").select("*").order("confirmed_at", { ascending: false }),
        supabase.from("invoice_history_acknowledgments").select("*").order("confirmed_at", { ascending: false }),
      ]);
      if (current.error) throw current.error;
      if (history.error) throw history.error;
      return [...(current.data ?? []).map((r) => ({ ...r, historical: false })), ...(history.data ?? []).map((r) => ({ ...r, issued_on: null, historical: true }))];
    },
  });
}