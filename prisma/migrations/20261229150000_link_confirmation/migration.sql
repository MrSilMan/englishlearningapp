-- AlterEnum
ALTER TYPE "ReviewReason" ADD VALUE 'PRICE_MISSING';
ALTER TYPE "ReviewReason" ADD VALUE 'ALREADY_ENROLLED';

-- AlterTable
ALTER TABLE "PaymentLink" ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "confirmedCountry" CHAR(2),
ADD COLUMN     "confirmedEmail" TEXT,
ADD COLUMN     "confirmedName" TEXT;
