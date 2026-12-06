/** Fixed operation names keep shopper text out of timeout logs. */
type BudgetOperation = "readAnswer" | "summarizeIntake" | "empathise" | "explainRecommendations" | "localise";

export function withBudget<T>(work: Promise<T>, ms: number, fallback: T, operation: BudgetOperation): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.info(`llm budget exceeded {${operation}}`);
      resolve(fallback);
    }, ms);
    work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, () => {
      clearTimeout(timer);
      resolve(fallback);
    });
  });
}
