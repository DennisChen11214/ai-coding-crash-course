import { Card, CardContent, CardHeader } from "~/components/ui/card";

/** "2026-03" → "Mar 2026" */
function formatMonth(month: string) {
  return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * One horizontal bar per month. Each month and its exact value are real text,
 * so the bars themselves are decorative and hidden from screen readers.
 */
export function MonthlyBarChart({
  title,
  data,
  formatValue = String,
}: {
  title: string;
  /** Months as "YYYY-MM", in display order. */
  data: { month: string; value: number }[];
  formatValue?: (value: number) => string;
}) {
  const max = Math.max(...data.map((d) => d.value));

  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">Last 12 months (UTC)</p>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm" aria-label={title}>
          <thead className="sr-only">
            <tr>
              <th scope="col">Month</th>
              <td aria-hidden="true" />
              <th scope="col">{title}</th>
            </tr>
          </thead>
          <tbody>
            {data.map(({ month, value }) => (
              <tr key={month}>
                <th
                  scope="row"
                  className="py-1 text-left font-normal whitespace-nowrap text-muted-foreground"
                >
                  {formatMonth(month)}
                </th>
                <td aria-hidden="true" className="w-full px-3 py-1">
                  <div className="h-3 rounded-full bg-muted">
                    <div
                      className="h-3 rounded-full bg-primary"
                      style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }}
                    />
                  </div>
                </td>
                <td className="py-1 text-right whitespace-nowrap tabular-nums">
                  {formatValue(value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
