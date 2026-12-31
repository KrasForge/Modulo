import type { Matrix, Raid } from './sweApi';

/** Typst source of the matrix. Strings, so nothing in a clause is taken for markup. */
export function typst(matrix: Matrix, repo: string): string {
  const text = (value: string) => JSON.stringify(value.replace(/[\r\n]+/g, ' '));
  return [`#set page(flipped: true)`, `#heading(${text(`Requirements of ${repo}`)})`, `#text(${text(`Commit ${matrix.commit}`)})`, `#table(columns: 5, [*Requirement*], [*Clause*], [*Code*], [*Tests*], [*Status*],`,
    ...matrix.rows.map((row) => `  ${[row.key, row.text, row.code.join(', '), row.tests.join(', '), row.status].map((cell) => `text(${text(cell)})`).join(', ')},`), ')', ''].join('\n');
}

/** Open risk at the end of each of the last days. */
export function exposure(raid: readonly Raid[], now: number, days = 14): number[] {
  return Array.from({ length: days }, (_, index) => now - (days - 1 - index) * 86_400_000).map((end) => raid.filter((one) => one.raid_kind === 'risk').reduce((sum, one) => sum + ([...one.history].reverse().find((step) => Date.parse(step.at) <= end)?.exposure ?? 0), 0));
}
