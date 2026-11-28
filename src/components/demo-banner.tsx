/** Faixa fixa de ambiente de demonstração (PRD §12), em fita listrada para não passar despercebida. */
export function DemoBanner() {
  return (
    <div
      role="note"
      className="bg-warning px-4 py-1.5 text-center text-[0.8125rem] font-semibold text-warning-foreground [background-image:repeating-linear-gradient(-45deg,transparent_0_10px,rgb(0_0_0/0.035)_10px_20px)]"
    >
      Ambiente de demonstração: não insira dados reais de pacientes.
    </div>
  );
}
