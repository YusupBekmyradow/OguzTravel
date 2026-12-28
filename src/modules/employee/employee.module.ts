import { forwardRef, Module } from '@nestjs/common';
import { EmployeeService } from './employee.service';
import { EmployeeController } from './employee.controller';
import { Employee } from './entities/employee.entity';
import { OfficeModule } from '../office/office.module';
import { PositionModule } from '../position/position.module';
import { DepartmentModule } from '../department/department.module';
import { SequelizeModule } from '@nestjs/sequelize';
import { Position } from '../position/entities/position.entity';
import { SalaryModule } from '../salary/salary.module';
import { User } from '../user/entities/user.entity';
import { UserDetail } from '../user_datails/entities/user_datail.entity';

@Module({
  imports: [
    SequelizeModule.forFeature([Employee, Position, User, UserDetail]),
    OfficeModule,
    PositionModule,
    DepartmentModule,
    SalaryModule,
  ],
  controllers: [EmployeeController],
  providers: [EmployeeService],
  exports: [EmployeeService]
})
export class EmployeeModule { }
