import { Injectable } from '@nestjs/common';
import { errorResponse, successResponse } from '../../helpers/responseFunctions';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { User } from './entities/user.entity';
import { HttpStatuses } from '../../helpers/httpStatuses.enum';
import * as bcrypt from 'bcrypt';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { Op, Sequelize, Transaction } from 'sequelize';
import { Employee } from '../employee/entities/employee.entity';
import { I18nService } from 'nestjs-i18n';
import { UserDetail } from '../user_datails/entities/user_datail.entity';

@Injectable()
export class UserService {
  constructor(
    @InjectModel(User) private userRepository: typeof User,
    @InjectModel(Employee) private employeeRepository: typeof Employee,
    @InjectModel(UserDetail) private userDetailRepository: typeof UserDetail,
    @InjectConnection() private readonly sequelize: Sequelize,
    private readonly i18n: I18nService,
  ) { }

  /**
   * Users sign in with their phone number, so two accounts must not share one,
   * and an employee has a single account. Returns the message key of the clash.
   */
  private async findConflict(
    { phone_number, employee_guid }: { phone_number?: string | null; employee_guid?: string | null },
    exceptGuid?: string,
    transaction?: Transaction,
  ): Promise<string | null> {
    const others = exceptGuid ? { guid: { [Op.ne]: exceptGuid } } : {};
    if (employee_guid && (await this.userRepository.count({ where: { ...others, employee_guid }, transaction }))) {
      return 'user.employeeAlreadyHasUser';
    }
    if (phone_number && (await this.userRepository.count({ where: { ...others, phone_number }, transaction }))) {
      return 'user.phoneAlreadyExists';
    }
    return null;
  }

  /** Two requests at once can both pass findConflict; the database index stops the second. */
  private isEmployeeConflict(error: any): boolean {
    return error?.parent?.constraint === 'unique_employee_guid_not_null';
  }

  async addUser(createUserDto: CreateUserDto, lang: string) {
    const transaction = await this.sequelize.transaction();
    try {
      let finalPhoneNumber = createUserDto.phone_number;
      let employee: Employee | null = null;
      if (createUserDto.isExternalUser === false && createUserDto.employee_guid) {
        employee = await this.employeeRepository.findOne({
          where: { guid: createUserDto.employee_guid },
          transaction,
        });
        if (!employee) {
          await transaction.rollback();
          return errorResponse(
            HttpStatuses.NOT_FOUND,
            this.i18n.t('user.employeeNotFound', { lang }),
          );
        }
        finalPhoneNumber = employee.phone_number;
      }
      const conflict = await this.findConflict(
        { phone_number: finalPhoneNumber, employee_guid: employee?.guid },
        undefined,
        transaction,
      );
      if (conflict) {
        await transaction.rollback();
        return errorResponse(HttpStatuses.CONFLICT, this.i18n.t(conflict, { lang }));
      }
      const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

      const user = await this.userRepository.create(
        { ...createUserDto, password: hashedPassword, phone_number: finalPhoneNumber } as any,
        { transaction },
      );
      const fullName = employee ? employee.fullName : 'External User';
      const email = employee ? employee.gmail : null;
      await this.userDetailRepository.create(
        {
          user_guid: user.guid,
          full_name: fullName,
          role: user.role,
          contact: {
            email: email,
            phone: user.phone_number || null,
          },
        } as any,
        { transaction },
      );
      await transaction.commit();

      const createdUser = await this.userRepository.findOne({
        where: { guid: user.guid },
        include: [Employee, UserDetail],
      });

      if (!createdUser) {
        return errorResponse(
          HttpStatuses.INTERNAL_SERVER_ERROR,
          this.i18n.t('user.createFailed', { lang }),
        );
      }

      const plainUser = createdUser.get({ plain: true });
      const { password, refresh_token, ...userResponse } = plainUser;
      return successResponse(
        HttpStatuses.CREATED,
        userResponse,
        this.i18n.t('user.created', { lang }),
      );
    } catch (error) {
      await transaction.rollback();
      if (this.isEmployeeConflict(error)) {
        return errorResponse(HttpStatuses.CONFLICT, this.i18n.t('user.employeeAlreadyHasUser', { lang }));
      }
      return errorResponse(
        HttpStatuses.INTERNAL_SERVER_ERROR,
        this.i18n.t('user.createFailed', { lang }),
        error,
      );
    }
  }



  async getAllUser(page: number = 1, limit: number = 10, search?: string, filters?: { isActive?: boolean; isExternalUser?: boolean }, lang: string = 'tk', order?: string) {
    try {
      // Newest first unless the caller asks for the order of creation.
      const direction = order === 'asc' ? 'ASC' : 'DESC';
      const currentPage = Math.max(1, Number(page));
      const currentLimit = Math.max(1, Number(limit));
      const offset = (currentPage - 1) * currentLimit;
      const whereClause: any = {};
      if (filters?.isActive !== undefined) whereClause.isActive = filters.isActive;
      if (filters?.isExternalUser !== undefined) whereClause.isExternalUser = filters.isExternalUser;
      const term = search?.trim();
      if (term) {
        const like = { [Op.iLike]: `%${term}%` };
        whereClause[Op.or] = [
          { '$employee.fullName$': like },
          // An account without an employee only has the name in its profile.
          { employee_guid: null, '$userDetail.full_name$': like },
          // Phones are stored without spaces: "+99361123456".
          { phone_number: { [Op.iLike]: `%${term.replace(/\s/g, '')}%` } },
        ];
      }
      const { count, rows } = await this.userRepository.findAndCountAll({
        where: whereClause,
        limit: currentLimit,
        offset,
        order: [['createdAt', direction], ['index_number', direction]],
        include: [{ model: Employee }, { model: UserDetail, attributes: ['full_name'] }],
        // The search reads the joined tables, which a limited subquery cannot see.
        subQuery: false,
      });
      const cleanedRows = rows.map(user => { const plainUser = user.get({ plain: true }); const { password, refresh_token, ...rest } = plainUser; return rest; });
      return { status: 200, data: cleanedRows, meta: { totalItems: count, totalPages: Math.ceil(count / limit), currentPage }, message: this.i18n.t('user.listFetched', { lang }) };
    } catch (error) {
      return errorResponse(HttpStatuses.INTERNAL_SERVER_ERROR, this.i18n.t('user.fetchFailed', { lang }), error);
    }
  }

  async updateUser(updateUserDto: UpdateUserDto, lang: string) {
    try {
      const user = await this.userRepository.findByPk(updateUserDto.guid);
      if (!user) return errorResponse(HttpStatuses.NOT_FOUND, this.i18n.t('user.notFound', { lang }));
      if (updateUserDto.isExternalUser === false && updateUserDto.employee_guid) {
        const employee = await this.employeeRepository.findOne({ where: { guid: updateUserDto.employee_guid } });
        if (!employee) return errorResponse(HttpStatuses.NOT_FOUND, this.i18n.t('user.employeeNotFound', { lang }));
        updateUserDto.phone_number = employee.phone_number;
      }
      // Only what changes is checked, so an account that already shares its phone
      // with another one can still be edited, or switched off.
      const conflict = await this.findConflict(
        {
          phone_number: updateUserDto.phone_number === user.phone_number ? null : updateUserDto.phone_number,
          employee_guid: updateUserDto.employee_guid === user.employee_guid ? null : updateUserDto.employee_guid,
        },
        user.guid,
      );
      if (conflict) return errorResponse(HttpStatuses.CONFLICT, this.i18n.t(conflict, { lang }));
      if (updateUserDto.password) updateUserDto.password = await bcrypt.hash(updateUserDto.password, 10);
      await user.update(updateUserDto);
      if (updateUserDto.role) {
        await this.userDetailRepository.update(
          { role: updateUserDto.role } as any,
          { where: { user_guid: user.guid } },
        );
      }
      await user.reload({ include: [{ model: Employee }, { model: UserDetail, attributes: ['full_name'] }] });
      const plainUser = user.get({ plain: true });
      const { password, refresh_token, ...userResponse } = plainUser;
      return successResponse(HttpStatuses.OK, userResponse, this.i18n.t('user.updated', { lang }));
    } catch (error) {
      if (this.isEmployeeConflict(error)) {
        return errorResponse(HttpStatuses.CONFLICT, this.i18n.t('user.employeeAlreadyHasUser', { lang }));
      }
      return errorResponse(HttpStatuses.INTERNAL_SERVER_ERROR, this.i18n.t('user.updateFailed', { lang }), error);
    }
  }

  async deleteUser(guid: string, lang: string) {
    try {
      const user = await this.userRepository.findByPk(guid);
      if (!user) return errorResponse(HttpStatuses.NOT_FOUND, this.i18n.t('user.notFound', { lang }));
      await user.destroy();
      return successResponse(HttpStatuses.OK, null, this.i18n.t('user.deleted', { lang }));
    } catch (error) {
      return errorResponse(HttpStatuses.INTERNAL_SERVER_ERROR, this.i18n.t('user.deleteFailed', { lang }), error);
    }
  }
}
