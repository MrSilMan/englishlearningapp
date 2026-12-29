-- AlterEnum
ALTER TYPE "ReviewReason" ADD VALUE 'SUBSCRIPTION_ENDED';

-- CreateIndex
CREATE INDEX "Payment_paymentLinkId_idx" ON "Payment"("paymentLinkId");
