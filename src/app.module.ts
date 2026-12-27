import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ExpensesModule } from './modules/expenses/expenses.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { ItineraryModule } from './modules/itinerary/itinerary.module.js';
import { MembersModule } from './modules/members/members.module.js';
import { PlacesModule } from './modules/places/places.module.js';
import { TripsModule } from './modules/trips/trips.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    DatabaseModule,
    HealthModule,
    AuthModule,
    UsersModule,
    TripsModule,
    MembersModule,
    ItineraryModule,
    PlacesModule,
    ExpensesModule,
  ],
})
export class AppModule {}
