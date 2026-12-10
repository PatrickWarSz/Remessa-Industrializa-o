import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export function CoverageDetails({ children, label = "Ver detalhes dos cálculos" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return <Collapsible open={open} onOpenChange={setOpen} className="border-t border-border pt-4">
    <CollapsibleTrigger asChild><Button variant="outline" className="max-w-full whitespace-normal text-left">{open ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}{open ? "Ocultar detalhes" : label}</Button></CollapsibleTrigger>
    <CollapsibleContent className="mt-5 space-y-6">{children}</CollapsibleContent>
  </Collapsible>;
}