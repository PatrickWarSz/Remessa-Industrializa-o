<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Cobertura de industrialização: o colchão de segurança é calculado como fração da média de vendas de 3 meses (SAFETY_RATIO em src/lib/ownCoverage.ts); a cobertura é calculada a partir de dados brutos para ficar reconciliável.
- Resale decision summaries use shared pure functions and sum shortages per company/model/size, never net across items; this prevents surplus hiding uncovered sales.
- Resale closing records an allocation, not proof of invoice issuance; label projections separately from recorded balances to avoid false fiscal assurance.
- Coverage screens use the shared pure coverageAction priority (confirm, prepare, review, covered) and lead with per-company next steps calculated from planned quantities; confirmed shortages remain explicit and detailed calculations stay collapsed to reduce decision overload without auto-confirming invoices.
- Monthly closing uses one authenticated database transaction to record explicit invoice attestations and close the period; unknown issue dates remain NULL to avoid invented fiscal evidence.
- Period waiting status is derived chronologically from earlier open periods, not stored; imports remain enabled so next-month sales can be prepared without concluding the previous month.
