import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Expenses')
@Controller('trips/:tripId/expenses')
export class ExpensesController {}
