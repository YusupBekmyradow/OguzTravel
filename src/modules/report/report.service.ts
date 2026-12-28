import { Injectable } from '@nestjs/common';
import { I18nService } from 'nestjs-i18n';
import { InjectModel } from '@nestjs/sequelize';
import { Report } from './entities/report.entity';
import { CreateReportDto } from './dto/create-report.dto';
import { UpdateReportDto } from './dto/update-report.dto';
import { errorResponse, successResponse } from '../../helpers/responseFunctions';
import { HttpStatuses } from '../../helpers/httpStatuses.enum';
import { Op, QueryTypes } from 'sequelize';

@Injectable()
export class ReportService {
  constructor(
    @InjectModel(Report) private readonly reportRepository: typeof Report,
    private readonly i18n: I18nService,
  ) { }

  /**
   * ÝH numbers of batch `alias` taken by letters in tbl_refferal_letter: a referral letter
   * uses one number, an "other" letter (sold/damaged/lost) one number or a range. Only the
   * part of a letter inside the batch is counted. Computed on read, never stored, so adding,
   * editing or deleting a letter is reflected without touching the batch.
   */
  private usedInBatchSql(alias: string) {
    const num = (column: string) => `(CASE WHEN l.${column} ~ '^[0-9]+$' THEN l.${column}::bigint END)`;
    const letterStart = num('travel_document_number');
    const letterEnd = `COALESCE(CASE WHEN l."isRefferal" IS NOT TRUE AND l."isOne" IS NOT TRUE THEN ${num('travel_document_number1')} END, ${letterStart})`;
    const batchStart = `(CASE WHEN ${alias}.start_yh_number ~ '^[0-9]+$' THEN ${alias}.start_yh_number::bigint END)`;
    const batchEnd = `(CASE WHEN ${alias}.end_yh_number ~ '^[0-9]+$' THEN ${alias}.end_yh_number::bigint END)`;
    return `COALESCE((
      SELECT SUM(LEAST(${letterEnd}, ${batchEnd}) - GREATEST(${letterStart}, ${batchStart}) + 1)
      FROM tbl_refferal_letter AS l
      WHERE ${letterStart} <= ${batchEnd} AND ${letterEnd} >= ${batchStart}
    ), 0)::int`;
  }

  /** Letters in all batches, and how many of them are still unused. */
  async getStockTotals(): Promise<{ total_report_count: number; total_remaining_count: number }> {
    const [result]: any[] = await this.reportRepository.sequelize!.query(
      `SELECT
         COALESCE(SUM(r.total_letter), 0)::int AS total,
         COALESCE(SUM(GREATEST(r.total_letter - ${this.usedInBatchSql('r')}, 0)), 0)::int AS remaining
       FROM tbl_reports AS r`,
      { type: QueryTypes.SELECT },
    );
    return {
      total_report_count: Number(result?.total || 0),
      total_remaining_count: Number(result?.remaining || 0),
    };
  }



  private async checkReportRange(
    data: { start_yh_number?: string; end_yh_number?: string },
    lang: string,
    ignoreGuid?: string,
    transaction?: any,
  ) {
    const isDigits = (value?: string) => typeof value === 'string' && /^[0-9]{1,20}$/.test(value);

    if (!isDigits(data.start_yh_number) || !isDigits(data.end_yh_number)) {
      const errorMsg = this.i18n.t('report.invalidRange', { lang });
      return { error: errorResponse(HttpStatuses.BAD_REQUEST, errorMsg) };
    }

    const start = BigInt(data.start_yh_number!);
    const end = BigInt(data.end_yh_number!);

    if (end < start) {
      const errorMsg = this.i18n.t('report.invalidRange', { lang });
      return { error: errorResponse(HttpStatuses.BAD_REQUEST, errorMsg) };
    }

    const conditions: any[] = [
      {
        [Op.and]: [
          { start_yh_number: { [Op.lte]: data.end_yh_number } },
          { end_yh_number: { [Op.gte]: data.start_yh_number } },
        ],
      },
    ];

    if (ignoreGuid) {
      conditions.push({ guid: { [Op.ne]: ignoreGuid } });
    }

    const overlapping = await this.reportRepository.findOne({
      where: { [Op.and]: conditions },
      attributes: ['start_yh_number', 'end_yh_number'],
      transaction,
      lock: transaction ? transaction.LOCK.UPDATE : false,
    });

    if (overlapping) {
      const message = String(this.i18n.t('report.rangeOverlap', { lang }))
        .replace('{start}', overlapping.start_yh_number)
        .replace('{end}', overlapping.end_yh_number);

      return {
        error: errorResponse(HttpStatuses.CONFLICT, message),
      };
    }

    const total_letter = Number(end - start + 1n);
    return { start_yh_number: data.start_yh_number!, end_yh_number: data.end_yh_number!, total_letter };
  }





  async addReport(createReportDto: CreateReportDto, lang: string = 'tk') {
    const transaction = await this.reportRepository.sequelize!.transaction();
    try {
      const rangeCheck = await this.checkReportRange(
        {
          start_yh_number: createReportDto.start_yh_number,
          end_yh_number: createReportDto.end_yh_number,
        },
        lang,
        undefined,
        transaction,
      );

      if ('error' in rangeCheck) {
        await transaction.rollback();
        return rangeCheck.error;
      }

      const report = await this.reportRepository.create(
        {
          ...createReportDto,
          total_letter: rangeCheck.total_letter,
        } as any,
        { transaction },
      );
      await transaction.commit();
      const totals = await this.getStockTotals();

      return {
        ...successResponse(
          HttpStatuses.CREATED,
          report,
          this.i18n.t('report.created', { lang }),
        ),
        ...totals,
      };
    } catch (error: any) {
      await transaction.rollback();
      return errorResponse(
        HttpStatuses.INTERNAL_SERVER_ERROR,
        this.i18n.t('report.createFailed', { lang }),
        error,
      );
    }
  }



  async updateReport(updateReportDto: UpdateReportDto, lang: string = 'tk') {
    const transaction = await this.reportRepository.sequelize!.transaction();
    try {
      const { guid, ...updateData } = updateReportDto;
      const report = await this.reportRepository.findOne({
        where: { guid },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!report) {
        await transaction.rollback();
        return errorResponse(HttpStatuses.NOT_FOUND, this.i18n.t('report.notFound', { lang }));
      }

      const targetStart = updateData.start_yh_number ?? report.start_yh_number;
      const targetEnd = updateData.end_yh_number ?? report.end_yh_number;

      const rangeCheck = await this.checkReportRange(
        {
          start_yh_number: targetStart,
          end_yh_number: targetEnd,
        },
        lang,
        guid,
        transaction,
      );

      if ('error' in rangeCheck) {
        await transaction.rollback();
        return rangeCheck.error;
      }

      await report.update(
        {
          ...updateData,
          start_yh_number: rangeCheck.start_yh_number,
          end_yh_number: rangeCheck.end_yh_number,
          total_letter: rangeCheck.total_letter,
        },
        { transaction },
      );
      await transaction.commit();

      const [updatedReport, totals] = await Promise.all([
        this.reportRepository.findOne({ where: { guid } }),
        this.getStockTotals(),
      ]);

      return {
        ...successResponse(
          HttpStatuses.OK,
          updatedReport,
          this.i18n.t('report.updated', { lang }),
        ),
        ...totals,
      };
    } catch (error: any) {
      await transaction.rollback();
      return errorResponse(
        HttpStatuses.INTERNAL_SERVER_ERROR,
        this.i18n.t('report.updateFailed', { lang }),
        error,
      );
    }
  }



  async getAllReports(
    page: number = 1,
    limit: number = 10,
    search?: string,
    lang: string = 'tk',
    dates: { start_date?: string; end_date?: string } = {},
  ) {
    try {
      const day = (value?: string) => {
        const v = value?.trim().slice(0, 10);
        return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
      };
      const pageNum = Math.max(1, Number(page) || 1);
      const limitNum = Math.max(1, Math.min(100, Number(limit) || 10));
      const offset = (pageNum - 1) * limitNum;

      const replacements: any = {
        limit: limitNum,
        offset,
        search: search?.trim() ? `%${search.trim()}%` : null,
        startDate: day(dates.start_date),
        endDate: day(dates.end_date),
      };

      // `filtered` holds every batch matching the filters with its used count (computed
      // once per batch); the window sums give the footer totals of the whole filtered
      // list, not only of this page.
      const sqlQuery = `
        WITH filtered AS (
          SELECT
            guid,
            index_number,
            name,
            start_yh_number,
            end_yh_number,
            total_letter,
            LEAST(${this.usedInBatchSql('r')}, total_letter) AS used_count,
            note,
            "createdAt",
            "updatedAt"
          FROM tbl_reports AS r
          WHERE (:search::text IS NULL OR (
            name ILIKE :search
            OR start_yh_number::text ILIKE :search
            OR end_yh_number::text ILIKE :search
            OR total_letter::text ILIKE :search
            OR note ILIKE :search
            OR "createdAt"::text ILIKE :search
          ))
          AND (:startDate::date IS NULL OR ("createdAt" AT TIME ZONE 'Asia/Ashgabat')::date >= :startDate::date)
          AND (:endDate::date IS NULL OR ("createdAt" AT TIME ZONE 'Asia/Ashgabat')::date <= :endDate::date)
        )
        SELECT
          guid,
          index_number,
          name,
          start_yh_number,
          end_yh_number,
          total_letter,
          used_count,
          GREATEST(total_letter - used_count, 0) AS remaining_count,
          note,
          "createdAt",
          "updatedAt",
          COUNT(*) OVER() AS "totalCount",
          SUM(total_letter) OVER() AS "sumLetters",
          SUM(used_count) OVER() AS "sumUsed"
        FROM filtered
        ORDER BY "createdAt" DESC
        LIMIT :limit OFFSET :offset
      `;

      const [rows, totals]: [any[], { total_report_count: number; total_remaining_count: number }] = await Promise.all([
        this.reportRepository.sequelize!.query(sqlQuery, {
          replacements,
          type: QueryTypes.SELECT,
        }),
        this.getStockTotals(),
      ]);

      const totalItems = rows.length > 0 ? Number(rows[0].totalCount) : 0;
      const sumLetters = rows.length > 0 ? Number(rows[0].sumLetters) || 0 : 0;
      const sumUsed = rows.length > 0 ? Number(rows[0].sumUsed) || 0 : 0;
      const data = rows.map(({ totalCount, sumLetters: _l, sumUsed: _u, ...rest }) => rest);

      return {
        status: 200,
        data,
        meta: {
          totalItems,
          itemCount: data.length,
          itemsPerPage: limitNum,
          totalPages: Math.ceil(totalItems / limitNum),
          currentPage: pageNum,
          // Letters of the filtered batches: all, used and still unused.
          totalLetters: sumLetters,
          usedLetters: sumUsed,
          remainingLetters: Math.max(sumLetters - sumUsed, 0),
        },
        message: this.i18n.t('report.listFetched', { lang }),
        ...totals,
      };
    } catch (error: any) {
      return errorResponse(
        HttpStatuses.INTERNAL_SERVER_ERROR,
        this.i18n.t('report.fetchFailed', { lang }),
        error,
      );
    }
  }


  async deleteReport(guid: string, lang: string = 'tk') {
    try {
      const deletedCount = await this.reportRepository.destroy({
        where: { guid },
      });

      if (deletedCount === 0) {
        return errorResponse(HttpStatuses.NOT_FOUND, this.i18n.t('report.notFound', { lang }));
      }

      const totals = await this.getStockTotals();

      return {
        ...successResponse(
          HttpStatuses.OK,
          null,
          this.i18n.t('report.deleted', { lang }),
        ),
        ...totals,
      };
    } catch (error: any) {
      return errorResponse(
        HttpStatuses.INTERNAL_SERVER_ERROR,
        this.i18n.t('report.deleteFailed', { lang }),
        error,
      );
    }
  }
}
