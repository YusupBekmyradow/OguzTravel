import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';

/**
 * List-footer totals: one sum per field and currency, over every row the filters match
 * (not only the current page). TMT and USD are never added together.
 * Shape: { price: { TMT: 1200, USD: 300 }, profit: { USD: 40 } }
 */
export type CurrencyTotals = Record<string, Record<string, number>>;

const currencySql = (column: string, fallback: string) =>
  `UPPER(COALESCE(NULLIF(TRIM(${column}), ''), '${fallback}'))`;

const shapeTotals = (rows: any[], fields: string[]): CurrencyTotals => {
  const totals: CurrencyTotals = {};
  fields.forEach((field) => (totals[field] = {}));
  rows.forEach((row) => {
    fields.forEach((field) => {
      totals[field][row.currency] = (totals[field][row.currency] || 0) + (Number(row[field]) || 0);
    });
  });
  return totals;
};

/**
 * For a list built from raw SQL. `baseSql` is the filtered query without ORDER BY / LIMIT,
 * returning one row per record (it may group payments into that row).
 */
export async function sumSqlByCurrency(
  sequelize: Sequelize,
  baseSql: string,
  replacements: Record<string, unknown>,
  fields: string[],
  fallbackCurrency = 'USD',
): Promise<CurrencyTotals> {
  const sums = fields.map((field) => `COALESCE(SUM(f."${field}"), 0) AS "${field}"`).join(', ');
  const rows: any[] = await sequelize.query(
    `SELECT ${currencySql('f.currency', fallbackCurrency)} AS currency, ${sums} FROM (${baseSql}) AS f GROUP BY 1`,
    { replacements, type: QueryTypes.SELECT },
  );
  return shapeTotals(rows, fields);
}

const withoutAttributes = (includes: any[] = []): any[] =>
  includes.map((inc) => ({
    ...inc,
    attributes: [],
    ...(inc.include ? { include: withoutAttributes(inc.include) } : {}),
  }));

/**
 * For a list built with findAndCountAll: give it the same `where` and `include`.
 * The includes must all be belongs-to, so a joined row is never counted twice.
 */
export async function sumModelByCurrency(
  model: any,
  options: { alias: string; where: any; include?: any[]; fields: string[]; fallbackCurrency?: string },
): Promise<CurrencyTotals> {
  const { alias, where, include = [], fields, fallbackCurrency = 'USD' } = options;
  const currency = currencySql(`"${alias}"."currency"`, fallbackCurrency);
  const rows: any[] = await model.findAll({
    where,
    include: withoutAttributes(include),
    attributes: [
      [Sequelize.literal(currency), 'currency'],
      ...fields.map((field) => [Sequelize.literal(`COALESCE(SUM("${alias}"."${field}"), 0)`), field]),
    ],
    group: [Sequelize.literal(currency) as any],
    raw: true,
  });
  return shapeTotals(rows, fields);
}
