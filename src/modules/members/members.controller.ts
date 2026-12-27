import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Members')
@Controller('trips/:tripId/members')
export class MembersController {}
