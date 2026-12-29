-- DropForeignKey
ALTER TABLE "TripInvitation" DROP CONSTRAINT "TripInvitation_invitedById_fkey";

-- DropIndex
DROP INDEX "TripInvitation_token_key";

-- AlterTable
ALTER TABLE "ItineraryDay" ALTER COLUMN "date" SET DATA TYPE DATE;

-- AlterTable
ALTER TABLE "Trip" ALTER COLUMN "startDate" SET DATA TYPE DATE,
ALTER COLUMN "endDate" SET DATA TYPE DATE;

-- AlterTable
ALTER TABLE "TripInvitation" RENAME COLUMN "token" TO "tokenHash";
ALTER TABLE "TripInvitation" ALTER COLUMN "invitedById" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "TripInvitation_tokenHash_key" ON "TripInvitation"("tokenHash");

-- AddForeignKey
ALTER TABLE "TripInvitation" ADD CONSTRAINT "TripInvitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
